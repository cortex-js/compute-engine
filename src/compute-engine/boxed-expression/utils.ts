import { assertKindHeadWritable } from './value-kinds.js';
import { assertWritableImport } from './prepared-import-binding.js';
import {
  hiddenVariableNames,
  keepsZeroProducts,
  valueIsHidden,
  withHiddenValues,
  type ShieldMode,
} from './hidden-values.js';
import {
  isInertTagConstructor,
  isOperatorDef,
  isValueDef,
  protocolDispatcherMarks,
} from './definition-guards.js';
import { noteTagConstructorReplaced } from './tag-constructor-epoch.js';
import {
  formulaParameters,
  formulaVariableNames,
  hasMeaning,
  isComputedNameCall,
  isFormulaHead,
} from './quotation.js';
import { implicitVariableCandidates } from './implicit-variable-rule.js';
import { runWithEvaluationEffects } from '../effects-registry.js';
import type {
  Expression,
  OperatorDefinition,
  ValueDefinition,
  IComputeEngine as ComputeEngine,
  BoxedDefinition,
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  DictionaryInterface,
  EvaluateHandlerOptions,
  EvaluateOptions,
  FunctionInterface,
  Scope,
} from '../global-types.js';

import { MACHINE_PRECISION, SMALL_INTEGER } from '../numerics/numeric.js';
import { BigDecimal } from '../../big-decimal/index.js';
import {
  noteScratchBinding,
  scratchRootOf,
  scratchRootOfBinding,
} from '../scratch-scopes.js';
import {
  effectsContractStateOf,
  recordEffectsTransition,
} from './effects-provenance.js';
import { withSeedFrame } from '../numerics/random.js';
import { withErrorFrames } from './error-value.js';
import { containsSignatureArm } from '../../common/type/utils.js';
import { DICTIONARY_SHAPE_TYPE } from '../../common/type/primitive.js';
import { NumericValue } from '../numeric-value/types.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import {
  _BoxedOperatorDefinition,
  deferredLibraryEntry,
} from './boxed-operator-definition.js';
import { _BoxedValueDefinition } from './boxed-value-definition.js';
import { _BoxedExpression } from './abstract-boxed-expression.js';
import {
  isFreeName,
  isNumber,
  isFunction,
  isString,
  isSymbol,
  isDictionary as isDictionaryNode,
  numericValue,
  readBinding,
} from './type-guards.js';
import { isIterationLimitCancellation } from '../../common/interruptible.js';
import { parse as parseLatex } from '../latex-syntax/latex-syntax.js';
import { isTransitivelyPure } from './transitive-purity.js';
import { hasDefinedEffect } from './effects-of.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  isShadowedSymbol,
} from '../library-shadowing.js';
import {
  decidedInFormula,
  isUndecidedJuxtaposition,
  mayHoldUndecidedJuxtaposition,
} from './undecided-juxtaposition.js';
import { isImaginaryUnitValue, isRealPartZero } from './imaginary-part.js';
import {
  functionLiteralArity,
  functionLiteralParameterName,
  isFunctionLiteralParameter,
  localFunctionSource,
  isRestParameter,
  literalBroadcastElements,
  literalMappedParameters,
} from './function-literal.js';
import { heldConstantDefinition } from './held-constants.js';
import {
  hasProvisionalDependents,
  registerProvisionalDependents,
  repairProvisionalDependents,
  scopeOfBinding,
  unregisterProvisionalDependent,
} from './provisional-application.js';
import { outsideDefinitions } from './declared-parameter-result.js';
import {
  boundVariableNames,
  boundVariableNamesInOperand,
  binderBindingOf,
  callableBindingInContext,
  isBinderVariable,
  isBorrowedBindingScope,
  pointDefinition,
  readsActivation,
  rewriteWithBinders,
  withCallableBinding,
  calledParameterValue,
} from './binders.js';
import {
  functionValueTemplateOf,
  isActivatedDefinition,
  isCallVariablesScope,
  savedVariable,
  scopeActivationTemplate,
} from './ambient-chain.js';
import {
  declaredBinders,
  mapOperandParts,
  outsidePartsAt,
  pointVariableNames,
  scopeForRebuild,
} from './binding-sites.js';
import { sameSyntactic } from './compare.js';
import { subsIfCaptureFree } from './subs-capture-mode.js';
import { beforeDefinitionWrite } from './definition-restore-point.js';

/**
 * Check if an expression contains symbolic transcendental functions of constants
 * (like ln(2), sin(1), etc.) that should not be evaluated numerically.
 *
 * This excludes transcendentals that simplify to exact values, such as:
 * - ln(e) -> 1
 * - sin(0) -> 0
 * - cos(0) -> 1
 */
export function hasSymbolicTranscendental(expr: Expression): boolean {
  const op = expr.operator;
  // Transcendental functions applied to numeric constants
  const transcendentals = [
    'Ln',
    'Log',
    'Log2',
    'Log10',
    'Sin',
    'Cos',
    'Tan',
    'Exp',
  ];
  if (
    transcendentals.includes(op) &&
    isFunction(expr) &&
    expr.op1?.isConstant
  ) {
    // Check if this transcendental simplifies to an exact rational value
    // (e.g., ln(e) = 1, sin(0) = 0). If so, it's not truly a
    // "symbolic transcendental" that needs to be preserved.
    const simplified = expr.simplify();
    // If the simplified result is exact (integer or rational),
    // it doesn't need symbolic preservation
    if (simplified.isRational) {
      return false;
    }
    return true;
  }
  // Recursively check sub-expressions
  if (isFunction(expr)) {
    for (const child of expr.ops) {
      if (hasSymbolicTranscendental(child)) return true;
    }
  }
  return false;
}

export function isDictionary(expr: unknown): expr is DictionaryInterface {
  // A CAPABILITY guard, so it asks against the absence-admitting family top
  // `dictionary<any>`, which states the whole family: an attributes bag whose
  // entry value types carry an absence arm (a `value` entry typed
  // `range | nothing`, say) is still a dictionary. (Before 0.160.0 the bare
  // `dictionary` excluded absence markers, and testing it made `Declare`
  // fail to recognize exactly such a bag and go inert; the bare name admits
  // them now, and this spelling is kept as it is.)
  if (!(expr instanceof _BoxedExpression)) return false;
  // A dictionary node is typed `dictionary<T>` or a closed `record{…}` by
  // construction, and both match `dictionary<any>` for every cell type (an
  // `error` or `missing` cell included), so the node answers without its
  // type. That type is derived from the types of the cells, and it is
  // derived again after each declaration (the type cache keys on the
  // engine generation): in a function body, `let m = n * 2` is
  // `Declare(m, {value: n * 2})`, and each call of the function tests its
  // last operand here.
  if (expr._kind === 'dictionary') return true;
  return expr.type.matches(DICTIONARY_SHAPE_TYPE);
}

export function isExpression(x: unknown): x is Expression {
  return x instanceof _BoxedExpression;
}

function isRecord(x: unknown): x is Record<PropertyKey, unknown> {
  return x !== null && typeof x === 'object';
}

function isIterable(x: unknown): x is Iterable<unknown> {
  return (
    x !== null &&
    x !== undefined &&
    typeof (x as { [Symbol.iterator]?: unknown })[Symbol.iterator] ===
      'function'
  );
}

/**
 * For any numeric result, if `bignumPreferred()` is true, calculate using
 * bignums. If `bignumPreferred()` is false, calculate using machine numbers
 */
export function bignumPreferred(ce: ComputeEngine): boolean {
  return ce.precision > MACHINE_PRECISION;
}

/**
 * Box a number that a numeric computation produced.
 *
 * `ce.number()` reads a big decimal as a value given by the host, and makes
 * an integer-valued big decimal exact at any magnitude. The result of a
 * numeric computation is inexact even when it is integer-valued, so it must
 * not take that route. This function keeps it a float, except that a small
 * integer (at most `SMALL_INTEGER` in absolute value) is boxed as an exact
 * integer, as `boxMachineNumber()` in `apply.ts` does for a machine result.
 * Any other value (a JavaScript number, for example) goes to `ce.number()`
 * unchanged.
 */
export function boxBignumResult(
  ce: ComputeEngine,
  value: BigDecimal | number
): Expression {
  // A kernel can return a value of another kind than its declared type (the
  // trigonometric kernels return the boxed `ComplexInfinity` at a pole):
  // `ce.number()` handles it as before.
  if (!(value instanceof BigDecimal)) return ce.number(value);
  if (value.isInteger()) {
    const n = value.toNumber();
    if (Math.abs(n) <= SMALL_INTEGER) return ce.number(n);
  }
  return ce.number(ce._numericValue(value));
}

// export function getMeta(expr: Expression): Partial<Metadata> {
//   const result: Partial<Metadata> = {};
//   if (expr.verbatimLatex !== undefined) result.latex = expr.verbatimLatex;
//   if (expr.wikidata !== undefined) result.latex = expr.wikidata;
//   return result;
// }

export function hashCode(s: string): number {
  let hash = 0;
  for (let i = 0; i < s.length; i++)
    hash = (Math.imul(31, hash) + s.charCodeAt(i)) | 0; // | 0 to convert to 32-bit int

  return Math.abs(hash);
}

/**
 * A 128-bit digest of `s`, as 32 lowercase hexadecimal characters: the
 * cyrb128 string hash — four 32-bit lanes mixed per character and finalized
 * against each other. It is a key where `hashCode` is a bucket: on the
 * inputs this engine feeds it (its own serializations, never adversarial
 * text) a collision between distinct inputs is not expected in practice,
 * though no cryptographic bound is claimed. It backs `Expression.digest`;
 * see that contract for what may be assumed of it. Not stable across
 * releases.
 */
export function digest128(s: string): string {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    (h3 >>> 0).toString(16).padStart(8, '0') +
    (h4 >>> 0).toString(16).padStart(8, '0')
  );
}

/**
 * The expressions whose digest must be read fresh on every access because
 * it depends on a MUTABLE object somewhere below them: an object's digest
 * is that of its record snapshot, and a parent that memoized a digest over
 * it would answer the snapshot of the first read after every later store.
 * An object registers itself; a function node or dictionary registers
 * itself when any operand or value is registered. Membership is decided
 * the first time a digest is computed, and a node's operands never change
 * after construction, so it never has to be revisited.
 */
const VOLATILE_DIGEST = new WeakSet<object>();

export function markVolatileDigest(expr: object): void {
  VOLATILE_DIGEST.add(expr);
}

export function hasVolatileDigest(expr: object): boolean {
  return VOLATILE_DIGEST.has(expr);
}

/**
 * The default unknown/variable for an operator whose variable argument was
 * omitted (`Solve(eq)`, `D(expr)`, `PolynomialDegree(poly)`, …): the single
 * free variable of the expression(s), or `x` when there are several free
 * variables and one of them is `x`. `undefined` when no default can be
 * inferred (no free variable, or several free variables without `x`).
 *
 * Works on lazily-held (non-canonical) operands: `unknowns` resolves symbol
 * definitions by name, not through binding.
 */
export function defaultUnknown(
  ...exprs: ReadonlyArray<Expression>
): string | undefined {
  const names = new Set<string>();
  // The pipe topic placeholder `_` is never a valid unknown: in a deferred
  // pipeline stage (`\rhd Solve` → `Function(Solve(_), _)`) the operand IS
  // the placeholder at canonicalization time. Inferring it would bake `_`
  // into the unknown slot, so applying the stage computes
  // `Solve(expr, expr)` instead of `Solve(expr, x)`. Skipping it defers
  // inference until the topic value has been substituted.
  for (const e of exprs)
    for (const n of e.unknowns) if (n !== '_') names.add(n);
  if (names.size === 1) return names.values().next().value;
  if (names.size > 1 && names.has('x')) return 'x';
  return undefined;
}

// The rule lives in a leaf module so that `binding-sites.ts`, which cannot
// import this file, reads the same candidates.
export { implicitVariableCandidates };

/**
 * Operator heads whose evaluation is a pure expression-transformation step:
 * the result is an expression in the same free variables — no symbol-value
 * substitution, no relational collapse.
 *
 * A structural algorithm that *holds* its expression operand (`Solve`,
 * `Integrate`, `Limit`, …) should reduce such a head before running:
 * `Solve(Simplify(eq), x)` means "simplify, then solve", not "solve an
 * expression whose operator is `Simplify`" (which finds no roots). This is
 * how a multi-stage pipeline (`expr |> Simplify |> Solve`) reaches the
 * algorithm.
 *
 * Deliberately NOT included:
 * - `Evaluate` / `N`: they substitute assigned symbol values, which would
 *   replace the very unknown being solved for;
 * - relational/boolean heads: evaluating an `Equal` collapses it to a
 *   boolean before the solver sees it;
 * - `CanonicalForm`: taking `.canonical` already handles it.
 *
 * The polynomial algebra operators (`PolynomialQuotient`, `Cancel`, …) are
 * included: each one is lazy and resolves its operands the way `Expand` does,
 * so `Expand(PolynomialQuotient(p, q, x) * q)` means "divide, then expand".
 * `Resultant` and `Discriminant` eliminate the named variable; the others
 * answer in the same free variables as their operands.
 */
const TRANSFORMER_HEADS = new Set([
  'Simplify',
  'Expand',
  'ExpandAll',
  'Factor',
  'Together',
  'Distribute',
  'TrigExpand',
  'TrigReduce',
  'TrigToExp',
  'PolynomialQuotient',
  'PolynomialRemainder',
  'PolynomialGCD',
  'Resultant',
  'Cancel',
  'PartialFraction',
  'Apart',
  'Discriminant',
]);

/**
 * Library operators that compute a scalar from the elements of their
 * operands: with a matrix, a list or numbers written out, the evaluation
 * gives a closed form in the symbols of the elements
 * (`Determinant([[2 - x, 1], [1, 2 - x]])` is `x² - 4x + 3`).
 *
 * A structural algorithm that holds its operand (`D`, `Expand`, `Solve`,
 * `Integrate`, `Limit`) has no rule for these operators, so it reduces such a
 * call to its closed form first (`reduceClosedFormCall()`). `Sum` is a
 * member only in the form over a collection (one operand); the form with
 * `Limits` has rules of its own in these algorithms. A `Product` over a
 * collection is a `Reduce` call in canonical form, so `Reduce` is a member.
 * `CharacteristicPolynomial`, `Polynomial` and `Normal` (of a `Series`)
 * give a polynomial. `Max` and `Min` are not members: `PiecewiseExpand`
 * rewrites them, and `D` has rules for them.
 */
const CLOSED_FORM_HEADS = new Set([
  'Determinant',
  'Trace',
  'Dot',
  'Norm',
  'Mean',
  'Sum',
  'Reduce',
  'CharacteristicPolynomial',
  'Polynomial',
  'Normal',
]);

/**
 * Whether `expr` is a call that `reduceClosedFormCall()` evaluates: a call of
 * a library operator of `CLOSED_FORM_HEADS`, with one operand for `Sum`, and
 * with no call of an operator declared with an effect (`pure: false`) in its
 * operands: the preparation of an operand does not run a declared effect, as
 * in `reduceHostCall()`. The test does not evaluate anything.
 */
export function isClosedFormCandidate(expr: Expression): boolean {
  if (!CLOSED_FORM_HEADS.has(expr.operator) || !isFunction(expr)) return false;
  if (expr.operator === 'Sum' && expr.nops > 1) return false;
  return isLibraryOperator(expr) && expr.isPure;
}

/**
 * The closed form of `expr` when it is a call of a library operator of
 * `CLOSED_FORM_HEADS` whose evaluation gives a number expression with another
 * operator; `undefined` otherwise. An evaluation that keeps the operator
 * (`Mean` of symbols, `Sum` of a symbol) gives `undefined`, so the call stays
 * as it is. So does an evaluation whose type is not a number type, unless it
 * is made only of scalar arithmetic (`isScalarArithmetic()`):
 * `Dot([x, 1], [x, 1])` with `x` of type `unknown` is
 * `MatrixMultiply([x, 1], [x, 1])`, because `x` can be a vector.
 *
 * The evaluation substitutes the values of the symbols, as the evaluation of
 * a `TRANSFORMER_HEADS` member does: a caller that must keep a variable
 * symbolic shields it (`withValueShield()`).
 *
 * A call that reads a variable of an enclosing binder (`binderNames`) is not
 * evaluated: the variable has no value here. In
 * `Sum([Product([(x - j) for j in 1..3 if j != i]) for i in 1..3])`, the
 * product evaluated alone filtered out every `j`, as the test `j != i`
 * with `i` unknown is not decided, and the product became `1`.
 */
export function reduceClosedFormCall(
  expr: Expression,
  binderNames: ReadonlySet<string> = EMPTY_NAME_SET
): Expression | undefined {
  return isClosedFormCandidate(expr)
    ? closedFormValue(expr, binderNames)
    : undefined;
}

/** The value of the call `expr` as `reduceClosedFormCall()` describes it. */
function closedFormValue(
  expr: Expression,
  binderNames: ReadonlySet<string>
): Expression | undefined {
  if (capturedUnder(expr, binderNames)) return undefined;
  const value = expr.evaluate();
  if (value.operator === expr.operator) return undefined;
  return value.type.matches('number') || isScalarArithmetic(value)
    ? value
    : undefined;
}

const ORTHOGONAL_POLYNOMIALS = new Set([
  'ChebyshevT',
  'ChebyshevU',
  'HermiteH',
  'LegendreP',
  'LaguerreL',
]);

/** Whether `expr` is a call of a library orthogonal polynomial
 * (`HermiteH(n, x)`, `LaguerreL(n, a, x)`), of any degree. */
export function isOrthogonalPolynomialCall(
  expr: Expression
): expr is Expression & FunctionInterface {
  return (
    ORTHOGONAL_POLYNOMIALS.has(expr.operator) &&
    isFunction(expr) &&
    (expr.nops === 2 || expr.nops === 3) &&
    isLibraryOperator(expr)
  );
}

/** The largest degree of an orthogonal polynomial that `Solve` and `NSolve`
 * read as its polynomial. The numeric roots are computed from the
 * coefficients, and lose digits as the degree grows: for `ChebyshevT(n, x)`,
 * the largest error is about 4e-12 at n = 20 and 1e-8 at n = 30. */
const MAX_SOLVED_ORTHOGONAL_DEGREE = 20;

/**
 * The polynomial of `expr` when it is a call of an orthogonal polynomial of
 * a literal degree (`HermiteH(2, x)` is `4x² − 2`); `undefined` otherwise,
 * and when the evaluation keeps the call (`HermiteH(-1, x)`). The conditions
 * on the operands and on the value are those of `reduceClosedFormCall()`.
 *
 * These operators are not members of `CLOSED_FORM_HEADS`, because `D` and
 * `Integrate` have rules that read the call itself, and expand it only when
 * no such rule applies (`symbolic/orthogonal-expansion.ts`). A degree above
 * `maxDegree` in magnitude gives `undefined`.
 */
function reduceOrthogonalPolynomialCall(
  expr: Expression,
  binderNames: ReadonlySet<string>,
  maxDegree = Infinity
): Expression | undefined {
  if (!isOrthogonalPolynomialCall(expr) || !isNumber(expr.op1))
    return undefined;
  if (Math.abs(expr.op1.re) > maxDegree) return undefined;
  return expr.isPure ? closedFormValue(expr, binderNames) : undefined;
}

/** The operators of `isScalarArithmetic()`. */
const SCALAR_ARITHMETIC_HEADS = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
]);

/**
 * Whether `expr` is made only of numbers, symbols whose type is `unknown` or
 * a number type, and the scalar arithmetic operators
 * (`SCALAR_ARITHMETIC_HEADS`), with no list.
 *
 * The evaluation of a closed-form call gives such an expression when it
 * reads each element as a scalar, also when the static type of a symbol in it
 * does not exclude a list. That type then makes the type of the arithmetic a
 * union with lists: with `t` of type `unknown`, the body of
 * `lagrange(xs, ys, t)` evaluates to `3t(2 - t) + …`, whose type is
 * `list<…> | number | tuple`. The evaluation of `Dot([x, 1], [x, 1])` reads
 * `x` as a possible vector and gives `MatrixMultiply(…)`, which is not such
 * an expression.
 */
function isScalarArithmetic(expr: Expression): boolean {
  if (isNumber(expr)) return true;
  // A symbol declared as a list or a matrix (`A + B`) is not a scalar.
  if (isSymbol(expr)) return expr.type.isUnknown || expr.type.matches('number');
  return (
    isFunction(expr) &&
    SCALAR_ARITHMETIC_HEADS.has(expr.operator) &&
    isLibraryOperator(expr) &&
    expr.ops.every(isScalarArithmetic)
  );
}

/**
 * The value of `expr` when it is a call that the algorithms of `Solve`,
 * `Integrate`, `Limit`, `Series` and the transformers (`Expand`, `Factor`,
 * the polynomial operators) cannot read and that stands for an expression: a
 * call of an operator declared with a JavaScript `evaluate` handler outside
 * the standard library (`ce.declare('Out', { evaluate })`, an operator of a
 * library that the host loads, a member of a protocol), with no symbol in
 * its operands. `undefined` for every other expression.
 *
 * The expression that such a call stands for is known only to its handler:
 * with `Out(2)` the polynomial `3x² − 2x − 4` of a notebook cell,
 * `Solve(Out(2), x)` solves the polynomial. The value of the call is read as
 * the value of a symbol is (`p := 3x^2 - 2x - 4`, then `Solve(p, x)`).
 *
 * These calls stay as they are:
 * - a call of a library operator: the algorithms have rules for these, and
 *   the evaluation of an `Equal` gives a boolean;
 * - a call of a user function defined by a function literal:
 *   `inlineLambdaApplications()` inlines its body;
 * - a call with a symbol in its operands (`Twice(x)`, `Twice(k)` under a
 *   `Sum` over `k`, `Twice(a)` for a local `a` of a `Block`): a handler
 *   written for numbers can give `NaN` or throw for a symbol, and a symbol
 *   that a node of the operand binds has no value here. A constant (`Pi`)
 *   and a name bound inside the operand (the index of a `Sum`) count as
 *   symbols;
 * - a call of an operator declared with an effect (`pure: false`): the
 *   preparation of an operand does not run a declared effect. An operator
 *   that states nothing counts as pure, and its handler runs here;
 * - a call whose value, in canonical form, is a call of the same operator,
 *   is `NaN` or holds an error.
 *
 * The handler can evaluate the expression that it returns, which
 * substitutes the values of its symbols, as the evaluation of a
 * `TRANSFORMER_HEADS` member does: a caller that must keep a variable
 * symbolic shields it (`withValueShield()`).
 */
function reduceHostCall(
  expr: Expression,
  onHostError?: () => void
): Expression | undefined {
  if (!canReduceHostCall(expr)) return undefined;
  const value = expr.evaluate().canonical;
  if (!value.isValid) {
    onHostError?.();
    return undefined;
  }
  if (value.operator === expr.operator || value.isNaN) return undefined;
  return value;
}

function canReduceHostCall(expr: Expression): boolean {
  if (!isFunction(expr) || !expr.isCanonical) return false;
  const def = expr.operatorDefinition as
    (BoxedOperatorDefinition & { _isLambda?: boolean }) | undefined;
  if (def?.evaluate === undefined || def._isLambda) return false;
  if (isLibraryOperator(expr)) return false;
  if (expr.symbols.length > 0 || !expr.isPure) return false;
  return true;
}

/**
 * Whether `def` is the definition of an operator with a JavaScript
 * `evaluate` handler that is not pure (`ce.declare('Out', { pure: false,
 * evaluate })`). A user function defined by a function literal is not one:
 * its body is read from the literal, and its handler is not run to find it.
 */
export function isImpureHostDefinition(
  def: BoxedOperatorDefinition | undefined
): boolean {
  if (!def?.evaluate && !def?.evaluateAsync) return false;
  const marks = def as { _isLambda?: boolean; _standardLibrary?: boolean };
  if (marks._isLambda || marks._standardLibrary) return false;
  return !def.pure;
}

/**
 * Whether `expr` holds a call of an operator outside the standard library
 * whose handler is not pure (`isImpureHostDefinition()`), directly, in the
 * body of a user function that it calls or names, or in the value of a
 * symbol that holds a formula (`G := x·Out(2)`), at any depth. A bare name
 * of such an operator (`Limit(F, 0)`) counts too. `D`, `Integrate`,
 * `Solve` and `Limit` stay unevaluated for such an operand. They evaluate
 * their operand, or its calls, at wildcards or at sample points, which would
 * run the effect, and the value of the call is not the expression that it
 * stands for: the preparation of an operand does not run a declared effect
 * (`reduceHostCall()`), and `Expand(x·Out(2))` keeps `Out(2)` as it is.
 *
 * The value of a symbol named in `variables` is not read: the operator
 * binds these names (the unknowns of `Solve`, the variable of `D`), and
 * their assigned values do not apply.
 *
 * A call of a library operator with an effect (`Random()`) is not tested:
 * the algorithms have rules for these. The walk visits each node of a
 * shared graph, and each body of a user function, once. A node that a lazy
 * operator holds (`Simplify(x + Out(2))` in a `Solve`) is not canonical and
 * is bound to no definition yet: its canonical form is read.
 */
export function callsImpureHostOperator(
  expr: Expression,
  variables: ReadonlySet<string> = EMPTY_NAME_SET
): boolean {
  return formulaReaches(
    expr,
    variables,
    (node, binding) =>
      binding !== undefined &&
      'operator' in binding &&
      (isSymbol(node) || !isLibraryOperator(node)) &&
      isImpureHostDefinition(binding.operator),
    { unknown: true, skipProviders: false }
  );
}

/**
 * Whether `expr` holds a `Symbol` call that computes its name
 * (`isComputedNameCall()`), directly, in the body of a user function that it
 * calls or names, or in the value of a symbol that holds a formula, at any
 * depth, as `callsImpureHostOperator()` reads them. A formula operator (`D`,
 * `Integrate`, `Limit`, `Series`, `Solve`, `Residue`) stays unevaluated for
 * such an operand: its rules find a variable by its name, and the name of the
 * call is not known until the call runs, so they would read the call as a
 * constant (`D(v(1)^2, x1)` with `v(k) := Symbol("x", k)` would be `0`). The
 * call that is written in the formula and reads only values of the caller is
 * computed before the operator binds its variables
 * (`requestComputedNames()`), and is no longer in the formula here.
 *
 * The value of a constant that a host value provider computes is not read:
 * after a precision change, the read would run the provider. The rules of a
 * formula operator keep such a constant as a symbol (`D(sin(k)·x, x)` is
 * `sin(k)`), so its value does not enter the result. The value of a function
 * that a call names is read: the rules read its body too.
 */
export function holdsComputedName(
  expr: Expression,
  variables: ReadonlySet<string> = EMPTY_NAME_SET
): boolean {
  return formulaReaches(expr, variables, (node) => isComputedNameCall(node), {
    unknown: true,
    skipProviders: true,
  });
}

/** Whether the value of the constant `def`, which the symbol `sym` reads, is
 * searched for the names of a formula: a constant of a program or of a host. The
 * value of a constant of the library, of one with a value provider (the search
 * would call the host), and of one that `evaluate()` keeps as a symbol
 * (`holdUntil: 'N'`) is not. */
function isFormulaConstant(
  sym: Expression & { symbol: string },
  def: BoxedValueDefinition
): boolean {
  return (
    !def._hasValueProvider &&
    def.holdUntil !== 'N' &&
    !isSystemConstant(sym, def)
  );
}

/** Whether the constant `def`, which the symbol `sym` reads, is a constant of
 * the library. */
function isSystemConstant(
  sym: Expression & { symbol: string },
  def: BoxedValueDefinition
): boolean {
  const library = sym.engine.contextStack[0]?.lexicalScope;
  const constant = library?.bindings.get(sym.symbol);
  return isValueDef(constant) && constant.value === def;
}

/** Whether `def` is a constant whose value a host value provider computes. */
function isProvidedConstant(def: BoxedValueDefinition | undefined): boolean {
  return def !== undefined && def.isConstant === true && def._hasValueProvider;
}

/**
 * Whether `found` is true of a node that `expr` holds, directly, in the body
 * of a user function that it calls or names, or in the value of a symbol that
 * holds a formula, at any depth (`callsImpureHostOperator()`). `found` gets
 * each symbol and each call, with the definition that it reads. A node that
 * is not canonical and whose canonical form is not canonical either is not
 * walked: it gives `unknown`. With `skipProviders`, the value of a symbol
 * that is a constant with a host value provider is not read
 * (`holdsComputedName()`).
 */
function formulaReaches(
  expr: Expression,
  variables: ReadonlySet<string>,
  found: (node: Expression, binding: ReturnType<typeof readBinding>) => boolean,
  options: { unknown: boolean; skipProviders: boolean },
  seen: Set<Expression> = new Set()
): boolean {
  if (seen.has(expr)) return false;
  seen.add(expr);
  const { unknown, skipProviders } = options;
  const reaches = (x: Expression) =>
    formulaReaches(x, variables, found, options, seen);
  if (!expr.isCanonical && !expr.isStructural) {
    // A canonical form that is not canonical either (a call whose
    // `canonical` handler declines) is a new object at each read, so the
    // walk would not end: its evaluation is not known.
    const canonical = expr.canonical;
    if (!canonical.isCanonical && !canonical.isStructural) return unknown;
    return reaches(canonical);
  }
  // A dictionary holds its values outside its operands.
  if (isDictionaryNode(expr)) return expr.values.some(reaches);
  if (isSymbol(expr)) {
    if (variables.has(expr.symbol)) return false;
    // A symbol held by a lazy operator can be structural: it is bound to
    // no definition yet.
    // A name boxed before its definition was made reads the definition
    // that its name resolves to (`readBinding()`).
    const bound = expr.isCanonical ? expr : expr.canonical;
    const binding = readBinding(bound);
    // The literal of a user function is walked below.
    if (found(bound, binding)) return true;
    const occurrence = valueDefinitionOfOccurrence(expr);
    const named =
      binding !== undefined && 'value' in binding ? binding.value : undefined;
    if (
      skipProviders &&
      (isProvidedConstant(occurrence) || isProvidedConstant(named))
    )
      return false;
    // `functionLiteralOfSymbol()` follows an alias (`a := k`) and reads the
    // value at its end. With `skipProviders`, an alias is walked as a
    // symbol, so that each name it passes gets the test above.
    const value = skipProviders
      ? (occurrence?.value ?? named?.value)
      : undefined;
    const body = isSymbol(value)
      ? value
      : (functionLiteralOfSymbol(expr) ?? occurrence?.value ?? named?.value);
    // A number or string literal holds no call. A list is walked: its
    // static type does not show an unevaluated call among its elements.
    if (body === undefined || isNumber(body) || isString(body)) return false;
    return reaches(body);
  }
  if (!isFunction(expr)) return false;
  // A call boxed before its function was declared reads the definition
  // that its head resolves to (`readBinding()`).
  const binding = readBinding(expr);
  if (found(expr, binding)) return true;
  // The body of a called user function, or the value of the name of the
  // call when it holds another function (`g := F`, then `g(x)`).
  const callee =
    userFunctionLiteral(expr) ??
    (binding !== undefined && 'value' in binding
      ? binding.value.value
      : undefined);
  if (callee !== undefined && reaches(callee)) return true;
  return expr.ops.some(reaches);
}

/**
 * The value of the host call `expr` (`reduceHostCall()`), when no free
 * symbol of the value has the name of a variable of an enclosing binder
 * (`binderNames`); `undefined` otherwise. The value would be made canonical
 * again in the scope of that binder (`rebuildCall()`), and the symbol would
 * become the variable: with `Out(2)` whose handler gives `x²`,
 * `Expand(Sum(Out(2), Limits(x, 1, 3)))` would be `14`, not `3x²`.
 * `resolveBoundSymbols()` makes the same test.
 */
function hostCallValueUnder(
  expr: Expression,
  binderNames: ReadonlySet<string>,
  onHostError?: () => void
): Expression | undefined {
  const value = reduceHostCall(expr, onHostError);
  if (value === undefined || capturedUnder(value, binderNames))
    return undefined;
  return value;
}

/**
 * Whether `value`, put in the place of `expr` under the binders whose
 * variables are `binderNames`, can have a free symbol that one of these
 * variables would capture: a free name of `value` that is the name of such
 * a variable. The value is made canonical again in the scope of the binder
 * (`rebuildCall()`), which binds every symbol with that name to the
 * variable, also a symbol that the value read from a value of the host or
 * of a symbol. The test reads names, not bindings, so it is true also when
 * the symbol is the variable itself (`Expand((x + 1)^2)` in a sum over
 * `x`): the caller then keeps `expr`, which has the same value.
 */
function capturedUnder(
  value: Expression,
  binderNames: ReadonlySet<string>
): boolean {
  if (binderNames.size === 0) return false;
  for (const free of freeSymbolNames(value))
    if (binderNames.has(free)) return true;
  return false;
}

/**
 * `expr` with each call of a host operator replaced by its value
 * (`hostCallValueUnder()`). Every other node is left as it is. `Series`
 * reads its operand this way: with `Out(2)` whose handler gives
 * `3x² − 2x − 4`, `Series(Out(2), x)` expands the polynomial.
 */
export function reduceHostCalls(
  expr: Expression,
  /** The variables of the binders of the original `expr` that enclose
   * `expr`, as in `resolveBoundSymbols()`. */
  binderNames: ReadonlySet<string> = EMPTY_NAME_SET
): Expression {
  const value = hostCallValueUnder(expr, binderNames);
  if (value !== undefined) return value;
  if (!isFunction(expr)) return expr;
  const ops = expr.ops;
  const reduced = mapOperandsUnderBinders(expr, binderNames, reduceHostCalls);
  if (reduced.every((op, i) => op === ops[i])) return expr;
  return rebuildCall(expr, reduced);
}

/**
 * Whether `expr` is a call of a library operator of `TRANSFORMER_HEADS`
 * (`Expand((x + 1)^2)`, `Simplify(…)`). The test does not evaluate anything.
 */
export function isTransformerCall(expr: Expression): boolean {
  return (
    TRANSFORMER_HEADS.has(expr.operator) &&
    isFunction(expr) &&
    isLibraryOperator(expr)
  );
}

/**
 * Reduce a held (already canonical) operand whose head is an
 * expression-transformer (see `TRANSFORMER_HEADS`) so that a structural
 * algorithm sees the transformed expression rather than the transformer
 * call. Any other expression is returned unchanged.
 *
 * With `forSolve`, a call of the library `D` and an orthogonal polynomial of a
 * literal degree are reduced too (`reduceSolveEquation()`).
 */
export function reduceTransformerHead(
  expr: Expression,
  variables?: Iterable<string>,
  onHostError?: () => void,
  forSolve = false
): Expression {
  const budget: InlineBudget = {
    n: MAX_LAMBDA_INLINE,
    avoid: variables === undefined ? undefined : new Set(variables),
  };
  return reduceTransformerHeads(
    reduceStructuralIndex(
      inlineLambdaApplications(reduceParseHeads(expr), budget)
    ),
    EMPTY_NAME_SET,
    onHostError,
    forSolve
  );
}

/**
 * A host error leaves its call in place for symbolic transformations, but
 * makes a root search undecidable. Rejecting candidates at such a call
 * would report that the equation has no solution.
 *
 * A derivative is reduced to its closed form: the solver has no rule for a
 * `D` call, so `Solve(D(x^4 - 3x^3 + 2, x) = 0, x)` stayed unevaluated,
 * while the same equation with the derivative computed first gave
 * `[0, 9/4]`. `D` is not a member of `TRANSFORMER_HEADS`: the other
 * structural algorithms (`D`, `Integrate`, `Limit`) have rules of their own
 * for it. An orthogonal polynomial of a literal degree is reduced to its
 * polynomial for the same reason (`reduceOrthogonalPolynomialCall()`).
 */
export function reduceSolveEquation(
  expr: Expression,
  names?: Iterable<string>
): Expression | undefined {
  let failed = false;
  const reduced = reduceTransformerHead(
    expr,
    names,
    () => {
      failed = true;
    },
    true
  );
  return failed ? undefined : reduced;
}

/**
 * The node `expr` over the rewritten operands `ops`. A call keeps the
 * function it was written with (`withCallableBinding()`): a rebuild by name
 * alone reads the function that the name has in the current scope, which can
 * declare another function with that name. When the two are the same, the
 * rebuild is a plain `ce.function()`.
 *
 * A node that has a local scope (a `Block`, a `Function`, a `Sum`) is rebuilt
 * on that scope (`scopeForRebuild()`): the operands that were not rewritten
 * keep their bindings to it, and a fresh scope would hold other definitions
 * of the same names. With a fresh scope, the `Assign` of a `Block` wrote to
 * another `a` than the one that its last statement read
 * (`docs/SCOPING-MODEL.md`, "Rebuilding a scoped node").
 */
export function rebuildCall(
  expr: Expression,
  ops: ReadonlyArray<Expression>
): Expression {
  const ce = expr.engine;
  return withCallableBinding(expr, () =>
    ce.function(expr.operator, ops, {
      scope: scopeForRebuild(expr.localScope, ce, expr.operator, ops),
    })
  );
}

/**
 * Reduce transformer heads anywhere in `expr`, not only at its root: in
 * `Solve(Simplify(u) = 2, w)` the transformer sits inside the `Equal`, so a
 * root-only check left it opaque and the solve returned `[]`.
 *
 * Recursing is safe for exactly this set — every member rewrites its operand
 * as an expression (it resolves a symbol bound to a value through
 * `reduceTransformerOperand`, but it never folds the whole operand to a
 * number the way `Evaluate`/`N` do, and it protects the variable it is given).
 * A caller that must keep a symbol unresolved shields it, as the next
 * paragraph says; that is why `Evaluate`/`N`/`ReplaceAll` are not members.
 *
 * A value-bound `Solve` unknown is shielded upstream (`evaluateSolve` shadow-
 * declares it valueless for the duration of the reduction), so the transformer
 * resolves other bound symbols but leaves the unknown symbolic.
 *
 * A call of a host operator with no symbol in its operands is replaced by
 * its value too (`reduceHostCall()`), under the same shield.
 *
 * The operands of a node that has a local scope are reduced in that scope:
 * a transformer evaluated outside it boxes its result there, and a local of
 * a `Block` in the result becomes a free name. With the local `a` of
 * `Block(Declare(a, integer), Assign(a, 3), Expand(2a))`, the block gave
 * `2a`, not `6`. A `Declare` is left as it is: its initial value reads the
 * declared name in the enclosing scope (`withOuterNames()`, `core.ts`), not
 * in the scope of the block, and the block evaluates the value when it runs.
 */
function reduceTransformerHeads(
  expr: Expression,
  binderNames: ReadonlySet<string>,
  onHostError?: () => void,
  forSolve = false
): Expression {
  if (expr.operator === 'Declare') return expr;
  if (
    TRANSFORMER_HEADS.has(expr.operator) ||
    (forSolve && expr.operator === 'D' && isLibraryOperator(expr))
  ) {
    const value = expr.evaluate();
    return capturedUnder(value, binderNames) ? expr : value;
  }
  const closedForm =
    reduceClosedFormCall(expr, binderNames) ??
    (forSolve
      ? reduceOrthogonalPolynomialCall(
          expr,
          binderNames,
          MAX_SOLVED_ORTHOGONAL_DEGREE
        )
      : undefined);
  if (closedForm !== undefined)
    return capturedUnder(closedForm, binderNames) ? expr : closedForm;
  const hostValue = hostCallValueUnder(expr, binderNames, onHostError);
  if (hostValue !== undefined) return hostValue;
  if (!isFunction(expr)) return expr;

  const ops = expr.ops;
  const scope = expr.localScope;
  const reduce = () =>
    mapOperandsUnderBinders(expr, binderNames, (op, names) =>
      reduceTransformerHeads(op, names, onHostError, forSolve)
    );
  const reduced =
    scope === undefined ? reduce() : expr.engine._inScope(scope, reduce);
  if (reduced.every((op, i) => op === ops[i])) return expr;
  return rebuildCall(expr, reduced);
}

/**
 * Beta-reduce one application of a user-defined function, or `undefined` if
 * `call` is not such an application.
 *
 * Substitution is **structural** (`.subs` on the lambda body), never
 * `.evaluate()`. Evaluating the call would resolve assigned symbol values —
 * with `x` assigned `5`, `g(x).evaluate()` is `21`, which would turn
 * `Solve(g(x) = 0, x)` into `Solve(21 = 0, x)`. Beta-reduction substitutes the
 * function *body*, so it never touches the unknown.
 *
 * The application of a function literal, `Apply(z ↦ z + 5, x)`, is reduced as
 * the call of a function with that literal. A call of a local function has
 * this form when the call is held after the function that declares the local
 * has ended (in a branch of an `If` whose condition is not decided). Such a
 * literal keeps the names of `variables`, the variables of the operators that
 * hold the call.
 */
function betaReduceLambda(
  call: Expression,
  enclosing: ReadonlySet<string> = EMPTY_NAME_SET,
  avoid: ReadonlySet<string> = EMPTY_NAME_SET,
  integrandParameter?: BoxedValueDefinition,
  variables: ReadonlySet<string> = avoid
): Expression | undefined {
  if (!isFunction(call)) return undefined;

  const applied = appliedLiteral(call);
  const written = applied ?? userFunctionLiteral(call);
  // The body can read a variable of a function that has ended, which is another
  // variable, or none, where the body is written.
  const literal =
    written &&
    _functionWithReachableNames(
      written,
      applied === undefined
        ? undefined
        : new Set([...variables, ...enclosingVariableNames(call.engine)])
    );
  if (!literal || !isFunction(literal, 'Function')) return undefined;
  const args = applied === undefined ? call.ops : call.ops.slice(1);

  // A free symbol of the body denotes the binding that the body was written
  // against, and a binder that encloses the call in `expr` (the index of a
  // `Sum`, the parameter of a `Function` literal, the local of a `Block`)
  // does not capture it (`docs/SCOPING-MODEL.md`, the lexical reading of a
  // binder). The inlined body is made canonical again under that binder,
  // which would bind the symbol to the binder: with `g := a ↦ a·k·x` and
  // `k := 2`, `Σ_{k=1}^{3} g(k)` would be `Σ k²·x`. Such a binder is renamed
  // before the walk reaches the call (`renameBinderCapturingCalls()`); when
  // it is not, the call stays opaque. The body of an applied literal is
  // written under that binder: its free symbol is the variable of the binder.
  if (applied === undefined && enclosing.size > 0) {
    for (const name of freeSymbolNames(literal))
      if (enclosing.has(name)) return undefined;
  }

  // A recursive definition (`r(x) := r(x − 1) + 1`) is not inlined: each
  // inlined body holds a new call, and the inlined expression grows until
  // the budget of `inlineLambdaApplications()` is spent (an integral of
  // `r(3)` ran for 11 s and ended with a stack overflow). The call stays
  // opaque, and the algorithm that holds it evaluates it, which stops at the
  // recursion limit with an error. An applied literal has no name to call.
  if (applied === undefined && callsFunction(literal.op1, call.operator))
    return undefined;

  // `Function(body, param₁, …)`. Decline on an arity mismatch: that is the
  // broadcast/partial-application path, which has its own semantics. A
  // function with no parameter called with no argument (`f := () ↦ 3x²`,
  // `f()`) is inlined as its body.
  const params = literal.ops.slice(1);
  const { fixed, variadic } = functionLiteralArity(literal);
  if (variadic ? args.length < fixed : args.length !== params.length)
    return undefined;
  // The arguments that a spread `...xs` stands for are not known here, so the
  // parameters cannot be matched to their arguments.
  if (args.some((arg) => isFunction(arg, 'Spread'))) return undefined;
  // The error of an argument is the value of the call, also when the body does
  // not read the parameter.
  if (args.some((arg) => !arg.isValid)) return undefined;
  // A call maps a parameter declared `broadcastable<T>` over a list: with
  // `g := (z: broadcastable<real>) ↦ 7`, `g([1, 2])` is `[7, 7]`. The call is
  // inlined only for an argument that is read as a scalar: a call of type
  // `number | list<number>` can give a list, and so can the parameter of an
  // enclosing function.
  const maps = literalMappedParameters(literal.type.type);
  if (
    maps !== undefined &&
    args.some(
      (arg, i) =>
        maps(i) &&
        !arg.type.matches('scalar') &&
        !isScalarFormulaVariable(arg, avoid, enclosing, integrandParameter) &&
        (!isScalarArithmetic(arg) || capturedUnder(arg, enclosing))
    )
  )
    return undefined;

  const substitution: Record<string, Expression> = {};
  for (let i = 0; i < params.length; i++) {
    // `functionLiteralParameterName` unwraps a `Typed(x, type)` parameter, so
    // a typed function literal (`(x: real) ↦ …`) inlines like a bare one.
    const name = functionLiteralParameterName(params[i]);
    if (!name) return undefined;
    // A rest parameter holds the list of the remaining arguments: with
    // `g := (...r) ↦ r`, `g(3)` is `[3]`. The call evaluates each of them, and
    // the body can read only one (`r[1]`): decline when one has an effect.
    if (isRestParameter(params[i])) {
      const rest = args.slice(i);
      if (rest.some((arg) => hasDefinedEffect(arg))) return undefined;
      substitution[name] = call.engine.function('List', rest);
    } else substitution[name] = args[i];
  }

  // Canonicalization wraps a lambda body in a `Block`. A single-statement
  // block is just its statement; a multi-statement body is declined — inlining
  // it would need the block's sequencing and local-scope semantics.
  let body = literal.op1;
  if (isFunction(body, 'Block')) {
    if (body.nops !== 1) return undefined;
    body = body.op1;
  }
  // A declared result type (`g: (real) -> real`) wraps the value of the body
  // in `Typed(value, type)`. The algorithms that inline the body have no rule
  // for `Typed`: the value is used, as `D` does (`partialFromFunctionLiteral()`
  // in `symbolic/derivative.ts`).
  if (isFunction(body, 'Typed')) body = body.op1;

  // A call evaluates each argument once. An argument with an effect is
  // inlined only when the body also evaluates it once: with
  // `g := z ↦ z·(z + 1)`, the body inlined for `g(Random())` would take two
  // random numbers.
  // Even a single read can move a draw past another argument or a draw
  // in the body, as in ((a, b) => b / a)(random(), random()).
  let hasEffectfulArgument = false;
  for (const [name, arg] of Object.entries(substitution)) {
    if (!hasDefinedEffect(arg)) continue;
    if (
      hasEffectfulArgument ||
      hasDefinedEffect(body) ||
      !readsOnce(body, name)
    )
      return undefined;
    hasEffectfulArgument = true;
  }

  // The value of a call is the error that the evaluation of an argument gives
  // (`F(RuntimeError("bad"))`), and a body that does not evaluate the argument
  // loses it: the body does not read it, or reads it in a branch of an `If`.
  // The body can read a part of a rest parameter (`r[1]`).
  for (const [i, param] of params.entries()) {
    const isRest = isRestParameter(param);
    if (!isRest && alwaysReads(body, functionLiteralParameterName(param)))
      continue;
    const skipped = isRest ? args.slice(i) : [args[i]];
    if (skipped.some((arg) => canGiveError(arg))) return undefined;
  }

  // A parameter name that a binder inside the body binds again: decline
  // (leave the application opaque), except where `subs` is known to skip the
  // inner variable (`bindsAgainAsIndex()`).
  // A returned literal keeps the outer parameters in its block scope.
  const { renamable, points } = bodyBinderNames(body);
  const binders = isFunction(body, 'Function')
    ? new Set([...renamable, ...points])
    : collectBinderNames(body);
  if (
    Object.keys(substitution).some(
      (name) =>
        binders.has(name) &&
        (points.has(name) || !bindsAgainAsIndex(body, name))
    )
  )
    return undefined;

  // The name of a variable that the body binds (the index of a `Sum` of the
  // body, a `Block` local, the parameter of an inner function literal) is
  // arbitrary. It is renamed to a fresh name when it is a free name of an
  // argument, which the binder would capture (with `T := n ↦ Σ_{k=1}^{n} k`,
  // `T(k)` is `Σ_{k_1=1}^{k} k_1`), and when it is a variable of the formula
  // operator that inlines the body (`avoid`): the operator rebinds the
  // inlined body by name, and `Solve(T(3) + k = 10, k)` solves
  // `k + Σ_{k_1=1}^{3} k_1 = 10`. When a rename cannot be decided, decline.
  //
  // The variable of a `D`, a `Series` or an indefinite `Integrate` of the
  // body is not such a name (`pointVariableNames()`): the value of the node
  // is a function of it, and the formula operator reads it by name. It is
  // not renamed, and an argument with a free symbol of that name declines:
  // with `dd := a ↦ D(a·x³, x)`, `dd(x)` written in place is `D(x·x³, x)`,
  // and the substitution gives the derivative at `a = x`.
  if (binders.size > 0) {
    const clash = new Set<string>();
    for (const name of avoid) if (renamable.has(name)) clash.add(name);
    for (const arg of Object.values(substitution))
      for (const name of _freeNames(arg)) {
        if (points.has(name)) return undefined;
        if (renamable.has(name)) clash.add(name);
      }
    if (clash.size > 0) {
      const ce = call.engine;
      const renamed = renameBodyBinders(body, clash, [
        ...Object.values(substitution),
        ...[...avoid].map((name) => ce.symbol(name, { canonical: false })),
      ]);
      if (renamed === undefined) return undefined;
      body = renamed;
    }
  }

  // `subs` replaces a symbol operand, never the operator name of a call. A
  // parameter that the body calls (`h := (p, a) ↦ p(a)`) is not replaced:
  // `h(g, x)` inlined to `p(x)`, so `lim_{x→2} h(g, x)` was `p(2)`, not
  // `g(2)`. Decline: the call stays opaque, and the algorithm that holds it
  // evaluates it.
  if (callsAnyOf(body, new Set(Object.keys(substitution)))) return undefined;

  return subsIfCaptureFree(body, substitution);
}

/** A scalar formula variable can infer a broadcastable type from its use
 * as an argument. A numerical integral still supplies a single number at
 * each sample. Keeping the call opaque there can repeat a nested quadrature
 * at every sample. An ordinary function parameter can receive a list. */
function isScalarFormulaVariable(
  arg: Expression,
  variables: ReadonlySet<string>,
  enclosing: ReadonlySet<string>,
  integrandParameter?: BoxedValueDefinition
): boolean {
  if (!isSymbol(arg) || literalBroadcastElements(arg.type.type) === undefined)
    return false;
  const def = arg.valueDefinition;
  return (
    def !== undefined &&
    (def === integrandParameter ||
      (isBinderVariable(def) &&
        variables.has(arg.symbol) &&
        !enclosing.has(arg.symbol)))
  );
}

/** Whether the call `e` can evaluate an operand several times, or never. */
function repeatsOrSkipsOperands(e: Expression): boolean {
  const def = e.operatorDefinition;
  return (
    boundVariableNames(e).length > 0 ||
    def?.collection?.isLazy !== undefined ||
    (def?.lazy === true && !SCALAR_ARITHMETIC_HEADS.has(e.operator))
  );
}

/** Whether each evaluation of `body` evaluates the name `name`. */
function alwaysReads(body: Expression, name: string): boolean {
  if (isSymbol(body, name)) return true;
  if (!isFunction(body) || body._numericStore !== undefined) return false;
  if (repeatsOrSkipsOperands(body)) return false;
  return body.ops.some((op) => alwaysReads(op, name));
}

/** These operations can be discarded for scalar numeric arguments. Root
 * is absent because even Root(2, 0) is an error. */
const NUMERIC_HEADS: ReadonlySet<string> = new Set([
  ...['Add', 'Subtract', 'Negate', 'Multiply', 'Divide', 'Power', 'Sqrt'],
  ...['Sin', 'Cos', 'Tan', 'Cot', 'Sec', 'Csc', 'Arcsin', 'Arccos', 'Arctan'],
  ...['Sinh', 'Cosh', 'Tanh', 'Arsinh', 'Arcosh', 'Artanh'],
  ...[
    'Ln',
    'Log',
    'Abs',
    'Sign',
    'Floor',
    'Ceil',
    'Round',
    'Max',
    'Min',
    'Mod',
  ],
  ...['Gamma', 'GammaLn', 'Factorial', 'Erf'],
  ...['Less', 'LessEqual', 'Greater', 'GreaterEqual', 'Equal', 'NotEqual'],
]);

const ERROR_FREE_HEADS = new Set(['Block', 'Function', 'If', 'List', 'Tuple']);

/** Two valid arrays can have incompatible dimensions. A product of two
 * numeric matrices is safe to discard when their inner dimensions match. */
function compatibleArithmetic(expr: Expression & FunctionInterface): boolean {
  if (!NUMERIC_HEADS.has(expr.operator)) return false;
  if (expr.nops === 1 || expr.ops.every((op) => op.type.matches('number')))
    return true;
  if (expr.operator !== 'Multiply' || expr.nops !== 2) return false;
  const [left, right] = expr.ops;
  return (
    left.shape[1] > 0 &&
    left.shape[1] === right.shape[0] &&
    expr.ops.every(
      (op) => op.shape.length === 2 && op.type.matches('matrix<number>')
    )
  );
}

/**
 * Whether the evaluation of `expr`, now or with other values of its symbols,
 * can give an error. The static type does not tell: `NumberFrom(s)` has the
 * type `number`. So the answer is `false` only for symbols, literals, the
 * operators of `ERROR_FREE_HEADS`, compatible arithmetic, the access `xs[i]`
 * with one index, and the calls of user functions with such a body.
 *
 * Nothing is evaluated: `expr` can be in a branch that is never taken, and it
 * can depend on a parameter that has no value yet.
 */
function canGiveError(
  expr: Expression,
  known: Map<Expression, boolean> = new Map()
): boolean {
  if (!expr.isValid) return true;
  if (!isFunction(expr)) return isDictionaryNode(expr);
  if (expr._numericStore !== undefined) return false;
  const seen = known.get(expr);
  if (seen !== undefined) return seen;
  // A recursive function can reach the recursion limit, which is an error.
  known.set(expr, true);
  const literal = userFunctionLiteral(expr);
  const isErrorFree =
    literal !== undefined
      ? !canGiveError(literal, known)
      : isLibraryOperator(expr) &&
        (ERROR_FREE_HEADS.has(expr.operator) ||
          compatibleArithmetic(expr) ||
          // A second index of a list of numbers is an error.
          (expr.operator === 'At' && expr.nops === 2));
  const result = !isErrorFree || expr.ops.some((op) => canGiveError(op, known));
  known.set(expr, result);
  return result;
}

/** Whether `body` reads the name `name` at one place, outside an operator that
 * can evaluate its operand several times: one that binds names (a `Sum`, a
 * function literal), a lazy collection (`Repeat`), or a lazy operator that is
 * not arithmetic. A lazy operator can also never evaluate it (`If`). */
function readsOnce(body: Expression, name: string): boolean {
  let count = 0;
  const visit = (e: Expression): void => {
    if (count > 1) return;
    if (isSymbol(e, name)) count += 1;
    else if (isFunction(e) && e._numericStore === undefined) {
      if (repeatsOrSkipsOperands(e) && e.has(name)) count = 2;
      else e.ops.forEach(visit);
    } else if (isDictionaryNode(e) && e.has(name)) count = 2;
  };
  visit(body);
  return count === 1;
}

/** The function literal that `call` applies when `call` is the library
 * `Apply` of a literal (`Apply(z ↦ z + 5, x)`), or `undefined`. */
function appliedLiteral(call: Expression): Expression | undefined {
  return isFunction(call, 'Apply') &&
    isFunction(call.op1, 'Function') &&
    isLibraryOperator(call)
    ? call.op1
    : undefined;
}

/**
 * Whether `body` is a formula in which `name`, a parameter of the function, is
 * bound again only as the index of a clause (`Sum`, a definite `Integrate`, a
 * comprehension) or as the parameter of a function literal. `subs` skips such a
 * variable.
 *
 * `false` for a body with statements or a `match`: a local can read the parameter
 * in its initializer (`let x = x + 1`), and a statement can write it. `false` too
 * when the inner variable is bound once more inside its own scope, for a name
 * that starts with `_`, which `subs` replaces as a wildcard, and for a body with a
 * condition on the elements of a collection: with a formula in place of the
 * parameter, an element whose condition is not decided is left out (CE-5331).
 */
function bindsAgainAsIndex(body: Expression, name: string): boolean {
  if (name.startsWith('_') || !body.isPure) return false;
  // A node reached through several operands is walked once in each position.
  const inside = new Set<Expression>();
  const outside = new Set<Expression>();
  const visit = (e: Expression, isInside: boolean): boolean => {
    if (!isFunction(e) || e._numericStore !== undefined) return true;
    const seen = isInside ? inside : outside;
    if (seen.has(e)) return true;
    seen.add(e);
    if (
      e.operator === 'MatchCase' ||
      e.operator === 'Condition' ||
      (e.operator === 'Element' && e.nops > 2) ||
      (e.operator === 'Block' && e.nops !== 1)
    )
      return false;
    const binds = ownBoundNames(e).includes(name);
    if (binds && isInside) return false;
    // The scope holds the binding of the parameter itself, which the node reads
    // when it runs: a nested integral at each sample.
    if (!binds && !isInside && boundVariableNames(e).includes(name))
      return false;
    return e.ops.every((op, i) =>
      // The integrand of an `Integrate` is a literal whose parameter is the
      // index of the clause.
      binds &&
      i === 0 &&
      e.operator !== 'Function' &&
      isFunction(op, 'Function')
        ? op.ops.every((x) => visit(x, true))
        : visit(op, isInside || binds)
    );
  };
  return visit(body, false);
}

/**
 * The names that the binders of `body` bind themselves, split
 * into the variables of a `D`, a `Series` or an indefinite `Integrate`
 * (`points`, `pointVariableNames()`) and the others (`renamable`).
 */
function bodyBinderNames(body: Expression): {
  renamable: Set<string>;
  points: Set<string>;
} {
  const renamable = new Set<string>();
  const points = new Set<string>();
  const seen = new Set<Expression>();
  const visit = (e: Expression, isFormula = false): void => {
    if (!isFunction(e) || seen.has(e)) return;
    seen.add(e);
    const point = pointVariableNames(e);
    for (const name of ownBoundNames(e))
      (isFormula || point?.has(name) ? points : renamable).add(name);
    if (e._numericStore !== undefined) return;
    // The variable of `D(f)` or `Integrate(f)` is the parameter of `f`
    const isOfFunction =
      e.nops === 1 && (e.operator === 'D' || e.operator === 'Integrate');
    for (const op of e.ops) visit(op, isOfFunction);
  };
  visit(body);
  return { renamable, points };
}

/** Thrown by the walk of `renameBodyBinders()` to end it. */
const RENAME_REFUSED = { renameRefused: true };

/**
 * `body` with each binder that binds one of the `names` renamed to a fresh
 * name that does not occur in it or in `values` (`renameCapturingBinder()`,
 * `function-utils.ts`), or `undefined` when a rename cannot be decided.
 */
function renameBodyBinders(
  body: Expression,
  names: ReadonlySet<string>,
  values: ReadonlyArray<Expression>
): Expression | undefined {
  try {
    return rewriteWithBinders(
      body,
      (sym) => sym,
      undefined,
      false,
      undefined,
      undefined,
      (node) => {
        const point = pointVariableNames(node);
        const bound = ownBoundNames(node).filter(
          (n) => names.has(n) && !point?.has(n)
        );
        if (bound.length === 0) return undefined;
        const renamed = _renameBinder(node, bound, values);
        if (renamed === undefined) throw RENAME_REFUSED;
        return renamed;
      }
    );
  } catch (e) {
    if (e === RENAME_REFUSED) return undefined;
    throw e;
  }
}

/**
 * `expr` with each binder that binds one of the `unknowns` renamed to a
 * fresh name that is not an unknown (`renameBodyBinders()`), or `expr` when
 * it has no such binder or a rename cannot be decided.
 *
 * The index of a binder is a bound name: its name does not change the value
 * of the binder. The solver reads the unknowns by name, so it takes the
 * index of `Σ_{k=1}^{3} k` for the unknown `k`. Renamed, `k + Σ_{k=1}^{3} k
 * = 10` is `k + Σ_{k_1=1}^{3} k_1 = 10`, whose root is `4`. The variable of
 * a `D`, a `Series` or an indefinite `Integrate` is free
 * (`pointVariableNames()`), and is not renamed.
 */
export function renameBindersOfUnknowns(
  expr: Expression,
  unknowns: ReadonlyArray<string>
): Expression {
  if (unknowns.length === 0) return expr;
  const { renamable } = bodyBinderNames(expr);
  const clash = new Set(unknowns.filter((name) => renamable.has(name)));
  if (clash.size === 0) return expr;
  const ce = expr.engine;
  return (
    renameBodyBinders(
      expr,
      clash,
      unknowns.map((name) => ce.symbol(name, { canonical: false }))
    ) ?? expr
  );
}

/**
 * Whether `expr`, at any depth, holds a call whose operator is one of
 * `names`. A node that occurs more than once in the tree is walked once.
 */
function callsAnyOf(expr: Expression, names: ReadonlySet<string>): boolean {
  const seen = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (!isFunction(e) || seen.has(e)) continue;
    seen.add(e);
    if (names.has(e.operator)) return true;
    // A store-backed list holds numbers only, and reading its `ops` would box
    // every element.
    if (e._numericStore === undefined) pending.push(...e.ops);
  }
  return false;
}

/**
 * The equation `eq` of a solver with the body of each function that is called by
 * its name, and that reads one of the `unknowns`, in place of its call. The name
 * in such a body is the unknown, so an unknown can get another name only after
 * this. A call of a function that a parameter of the running call holds stays: its
 * names are those of the caller.
 *
 * `isComplete` is false when such a body is still read by a call, or through the
 * value of a variable: an unknown then cannot get another name.
 */
export function withBodiesReadingUnknowns(
  eq: Expression,
  unknowns: ReadonlySet<string>
): { eq: Expression; isComplete: boolean } {
  const readsUnknown = (call: Expression): boolean => {
    if (calledParameterValue(eq.engine, call) !== undefined) return false;
    const literal = userFunctionLiteral(call);
    if (literal === undefined) return false;
    const read = namesReadThroughValues(literal);
    return [...unknowns].some((name) => read.has(name));
  };
  const written = eq.canonical;
  if (!someCall(written, readsUnknown)) return { eq, isComplete: true };
  const inlined = inlineLambdaApplications(written, {
    n: MAX_LAMBDA_INLINE,
    avoid: unknowns,
    only: readsUnknown,
  });
  // A variable that holds a formula in the unknown is a coefficient where the
  // equation writes its name, and that formula in a body.
  const holdsUnknown = [...freeSymbolNames(inlined)].some((name) => {
    const def = eq.engine.lookupDefinition(name);
    const value = isValueDef(def) ? def.value.value : undefined;
    if (value === undefined) return false;
    const read = namesReadThroughValues(value);
    return [...unknowns].some((x) => read.has(x));
  });
  return {
    eq: inlined,
    isComplete: !holdsUnknown && !someCall(inlined, readsUnknown),
  };
}

/**
 * The formula `expr` of a calculus operator with the variables `names`, where
 * each application of a function value that reads a variable is replaced by the
 * body of the function. The variable is one of `names`, or the variable of an
 * operator inside `expr` that holds the application.
 *
 * A call of a local function has this form when it is held after the function
 * that declares the local has ended (`betaReduceLambda()`). The name in the body
 * is the variable of the operator, but the evaluation of the application would
 * read the variable of the function that has ended: with `x = 7` there,
 * `Apply(z ↦ z + x, 1)` is 8, and the formula of `∫₀¹ f(1) dx` is `x + 1`. Only
 * a function of `asLocalFunction()` is replaced: another one can be an argument,
 * which reads its own `x`.
 *
 * `undefined` when such a body cannot be written in the formula (it has several
 * statements, or it calls itself).
 *
 * With `nestedOnly`, the only applications replaced are the ones inside a calculus
 * operator of `expr` whose function reads one of `names`. That operator reads its
 * own variables in the function, and not the ones of the operator around it.
 */
export function withAppliedBodiesReadingVariables(
  expr: Expression,
  names: ReadonlyArray<string>,
  nestedOnly = false
): Expression | undefined {
  let found = 0;
  const outer: ReadonlySet<string> = new Set(names);
  const budget: InlineBudget = {
    n: MAX_LAMBDA_INLINE,
    avoid: outer,
    only: (call, variables, nested) => {
      if (nestedOnly) {
        if (!nested) return false;
        variables = outer;
      }
      const literal = appliedLiteral(call);
      if (literal === undefined) return false;
      if (localFunctionSource(literal) === undefined) return false;
      if (!readsInOwnCode(literal, variables)) return false;
      found += 1;
      return true;
    },
  };
  // An application in the body of another one can be replaced first, and the
  // outer one only after it.
  for (let current = expr; budget.n > 0;) {
    found = 0;
    const next = inlineLambdaApplications(current, budget);
    if (found === 0) return next;
    if (next === current) return undefined;
    current = next;
  }
  return undefined;
}

/** True when the local function `literal` reads one of `names` outside the
 * functions of other calls that it holds: in `z => h(z)`, the names of the
 * argument `h` are names of the caller. */
function readsInOwnCode(
  literal: Expression,
  names: ReadonlySet<string>
): boolean {
  const visit = (e: Expression): boolean => {
    if (![..._freeNames(e)].some((name) => names.has(name))) return false;
    if (!isFunction(e)) return true;
    if (names.has(e.operator)) return true;
    if (e !== literal && isFunction(e, 'Function')) {
      const body = e.op1.localScope;
      if (
        body &&
        functionValueTemplateOf(body) !== undefined &&
        localFunctionSource(e) === undefined
      )
        return false;
    }
    return e.ops.some(visit);
  };
  return visit(literal);
}

/** Whether `test` is true for a function expression in `expr`. A node that occurs
 * more than once is tested once. */
function someCall(
  expr: Expression,
  test: (call: Expression) => boolean
): boolean {
  const seen = new Set<Expression>();
  const pending: Expression[] = [expr];
  for (let e = pending.pop(); e; e = pending.pop()) {
    if (!isFunction(e) || seen.has(e)) continue;
    seen.add(e);
    if (test(e)) return true;
    // A store-backed list holds numbers only.
    if (e._numericStore === undefined) pending.push(...e.ops);
  }
  return false;
}

/**
 * The `Function` literal that `call` applies when `call` is a call of a user
 * function defined by a function literal, or `undefined` otherwise.
 *
 * Two definition shapes hold such a literal, and a call evaluates the same
 * way for both. A name assigned a function literal with no declaration
 * before (`g := a ↦ a·x`) has an operator definition that keeps the literal
 * (`_lambdaLiteral`). A name declared with a function type and then
 * assigned (`g: (real) -> real`, then `g := a ↦ a·x`) has a value
 * definition whose value is the literal. The value is read as the
 * evaluation of the call reads it (`calleeValue()` in `boxed-function.ts`):
 * the stored value of a constant, the current value of a variable.
 */
export function userFunctionLiteral(call: Expression): Expression | undefined {
  if (!isFunction(call)) return undefined;
  const def = call.operatorDefinition as
    | (BoxedOperatorDefinition & {
        _isLambda?: boolean;
        _lambdaLiteral?: Expression;
      })
    | undefined;
  if (def !== undefined) return def._isLambda ? def._lambdaLiteral : undefined;
  const valueDef = call.valueDefinition;
  if (valueDef === undefined) return undefined;
  // The value of a variable is read from the binding the call was made with
  // (`callableBindingInContext()`), as `calleeValue()` does: a declaration
  // of the same name in a scope pushed later does not redirect the call
  // (`docs/SCOPING-MODEL.md`, "Callable resolution"). Reading the value by
  // name gave the function of that declaration: with `g := t ↦ t`, the
  // integral `∫₀¹ g(x) dx` evaluated in a scope that assigns `g := t ↦ 100`
  // was 100, not 1/2.
  let value: Expression | undefined;
  if (valueDef.isConstant) value = valueDef.value;
  else {
    const binding = callableBindingInContext(call.engine, call.operator, {
      value: valueDef,
    });
    // A call parsed before its function was defined with `g(t) := …` is
    // bound to a value placeholder, and resolves to an operator definition.
    if (binding !== undefined && !('value' in binding)) {
      const op = binding.operator as BoxedOperatorDefinition & {
        _isLambda?: boolean;
        _lambdaLiteral?: Expression;
      };
      return op._isLambda ? op._lambdaLiteral : undefined;
    }
    value = binding?.value.value;
  }
  return isFunction(value, 'Function') ? value : functionLiteralOfSymbol(value);
}

/**
 * The function literal that the definition `def` holds: the literal of a
 * user function, or the value of a variable that holds a literal, following
 * an alias (`let f = g`, whose value is the symbol `g`) through the binding
 * of the symbol of the value (`functionLiteralOfSymbol()`). `undefined` for
 * a library function and for a definition that holds no function.
 */
function functionLiteralOfDefinition(
  def: BoxedDefinition | undefined,
  depth: number
): Expression | undefined {
  if (isOperatorDef(def)) {
    const op = def.operator as BoxedOperatorDefinition & {
      _isLambda?: boolean;
      _lambdaLiteral?: Expression;
    };
    return op._isLambda ? op._lambdaLiteral : undefined;
  }
  const value = isValueDef(def) ? def.value.value : undefined;
  if (isFunction(value, 'Function')) return value;
  return functionLiteralOfSymbol(value, depth + 1);
}

/**
 * The function literal that the symbol `s` denotes
 * (`functionLiteralOfDefinition()`), read through the binding of the
 * occurrence: the definition that it was boxed with (`_readDefinition()`),
 * or its own definition for a parameter, a local or the variable of a
 * binder, whatever the scope it is read in. With `f := g`, the alias reads
 * the `g` of the scope where it was assigned, also in a function whose
 * parameter is named `g`; and the index `g` of `Σ_{g=1}^{3} g·x` is not the
 * user function `g`. A symbol that is not canonical is read by its name in
 * the current scope.
 */
export function functionLiteralOfSymbol(
  s: Expression | undefined,
  depth = 0
): Expression | undefined {
  if (s === undefined || !isSymbol(s) || depth > 8) return undefined;
  if (!s.isCanonical)
    return functionLiteralOfDefinition(
      s.engine.lookupDefinition(s.symbol),
      depth
    );
  const occurrence = s as unknown as {
    _readDefinition?(): BoxedDefinition | undefined;
    _resolvedDefinition?(): BoxedDefinition | undefined;
  };
  return functionLiteralOfDefinition(
    occurrence._readDefinition?.() ?? occurrence._resolvedDefinition?.(),
    depth
  );
}

/**
 * The function literal that the name `name` denotes in the current scope
 * (`functionLiteralOfDefinition()`).
 */
function functionLiteralOfName(
  ce: ComputeEngine,
  name: string
): Expression | undefined {
  return functionLiteralOfDefinition(ce.lookupDefinition(name), 0);
}

/**
 * The function literal that a call that is not canonical runs when it is
 * released in the current scope, read by the name of its operator: the
 * literal of a user function (`userFunctionLiteral()`), or `undefined`.
 */
function heldCallLiteral(call: Expression): Expression | undefined {
  if (!isFunction(call)) return undefined;
  return functionLiteralOfName(call.engine, call.operator);
}

/**
 * Whether `expr` can call the function `name`: it has a call of `name` or
 * the symbol `name` (a function passed as an argument), or it calls a user
 * function whose body can call `name`, at any depth (`f` calls `g`, which
 * calls `f`). The body of each user function is walked once.
 */
function callsFunction(expr: Expression, name: string): boolean {
  const seen = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isSymbol(e)) {
      if (e.symbol === name) return true;
      continue;
    }
    if (!isFunction(e) || seen.has(e)) continue;
    seen.add(e);
    if (e.operator === name) return true;
    // A store-backed list holds numbers only, and reading its `ops` would box
    // every element.
    if (e._numericStore === undefined) pending.push(...e.ops);
    const literal = userFunctionLiteral(e);
    if (literal !== undefined && isFunction(literal)) pending.push(literal.op1);
  }
  return false;
}

// Lazy reference to break a circular dependency: `namesReadIn()` is in
// `function-utils.ts`, which imports this module
// (`utils.ts → boxed-operator-definition.ts → function-utils.ts`).
type FreeNamesFn = (
  expr: Expression,
  onFree?: (sym: Expression & { symbol: string }) => void
) => ReadonlySet<string>;
let _freeNames: FreeNamesFn;
/** @internal */
export function _setFreeNames(fn: FreeNamesFn): void {
  _freeNames = fn;
}
// The same cycle: `functionWithReachableNames()` is in `function-utils.ts`.
type ReachableNamesFn = (
  fn: Expression,
  variables?: ReadonlySet<string>
) => Expression | undefined;
let _functionWithReachableNames: ReachableNamesFn;
/** @internal */
export function _setFunctionWithReachableNames(fn: ReachableNamesFn): void {
  _functionWithReachableNames = fn;
}
// The same cycle: `renameCapturingBinder()` is in `function-utils.ts`.
type RenameBinderFn = (
  node: Expression,
  names: ReadonlyArray<string>,
  values?: ReadonlyArray<Expression>
) => Expression | undefined;
let _renameBinder: RenameBinderFn;
/** @internal */
export function _setRenameBinder(fn: RenameBinderFn): void {
  _renameBinder = fn;
}

// The same cycle: `memberImplementationLiterals()` is in
// `engine-protocols.ts`.
type MemberLiteralsFn = (ce: ComputeEngine, name: string) => Expression[];
let _memberLiterals: MemberLiteralsFn;
/** @internal */
export function _setMemberLiterals(fn: MemberLiteralsFn): void {
  _memberLiterals = fn;
}

/** The function literals that a call of the dispatcher of a protocol member
 * can run (`memberImplementationLiterals()`), or none for another call. A
 * call that is not canonical (in the stored implementation of a member,
 * `cost(self) = 2·area(self)`) is read by its name. */
function protocolMemberLiterals(call: Expression): Expression[] {
  if (!isFunction(call)) return [];
  const named = call.isCanonical
    ? undefined
    : call.engine.lookupDefinition(call.operator);
  const def = call.isCanonical
    ? call.operatorDefinition
    : isOperatorDef(named)
      ? named.operator
      : undefined;
  if (def === undefined) return [];
  const { member } = protocolDispatcherMarks(def);
  return member === undefined ? [] : _memberLiterals(call.engine, member);
}

/**
 * The names that the bodies of the user functions called in `expr` read as
 * free symbols, with the names read by the user functions that these bodies
 * call, at any depth. These are the user functions that
 * `reduceTransformerHead()` inlines (`userFunctionLiteral()`).
 *
 * A name that the body binds where it reads it (a parameter, a local of a
 * `Block`, the index of a `Sum` in its summand, the parameter of a nested
 * function literal) is not read. A parameter of an enclosing function literal
 * is read (`namesReadIn()`, `function-utils.ts`). The variable of a `D` or of an indefinite
 * `Integrate` in the body is read: the value of the node is a function of
 * it. With `binders` set, the names that the bodies bind are in the set
 * too. With `indirect`, count only names reached through a stored value
 * or, for a derivative, a protocol implementation or a point variable.
 * The derivative rules follow ordinary calls themselves. A point variable
 * of the body that also occurs in an argument needs the capture test of
 * `betaReduceLambda()`, as in dd(x) with dd(a) := D(a·x³, x).
 */
export function namesReadByCalledFunctions(
  expr: Expression,
  binders = false,
  indirect?: 'values' | 'derivative'
): Set<string> {
  const names = new Set<string>();
  const seen = new Map<Expression, ReadonlySet<string>>();
  // A subtree reached through several operands (a shared node) is walked
  // once: without this, the walk is exponential in the depth of such
  // sharing, and it runs on every evaluation of `Integrate`, `Limit` and
  // `Solve`.
  const visited = new Set<Expression>();
  // A free symbol can hold a formula in the variable (P := x² in the
  // body a·P). Follow its binding, since a parameter of the caller can
  // have the same name. Read each body or stored formula once, even when
  // the formulas refer to one another.
  const values = new Set<Expression>();
  let direct = indirect === undefined;
  const readValue = (sym: Expression & { symbol: string }): void => {
    const def = valueDefinitionOfOccurrence(sym);
    if (!def || (def.isConstant && !isFormulaConstant(sym, def))) return;
    const value = def.value;
    if (value && !isFunction(value, 'Function')) values.add(value);
  };
  const read = (literal: Expression): ReadonlySet<string> => {
    // The key is the literal of the function, because the closed one is a new
    // object at each call: a function that calls itself would have no end.
    const known = seen.get(literal);
    if (known) return known;
    const points = indirect === 'derivative' ? new Set<string>() : undefined;
    seen.set(literal, points ?? EMPTY_NAME_SET);
    const body = _functionWithReachableNames(literal) ?? literal;
    const free = _freeNames(body, readValue);
    if (direct) for (const name of free) names.add(name);
    if (isFunction(body)) {
      if (binders) collectBinderNames(body.op1, names);
      // A subtree shared by two bodies contributes to both sets of
      // point variables. Within one body visit it only once.
      visit(body.op1, false, points, points ? new Set() : visited);
    }
    return points ?? EMPTY_NAME_SET;
  };
  const visit = (
    node: Expression,
    inCanonical: boolean,
    enclosingPoints?: Set<string>,
    walked = visited
  ): void => {
    // A symbol operand that denotes a user function (`Map(g, xs)`,
    // `2 |> g`, `ap(g, 2)`) can be called: its body is read. The symbol is
    // read through its binding: a parameter, a local or an index named `g`
    // is not the function `g`. A symbol that a canonical node keeps not
    // canonical is a name that it declares or assigns (`Declare(g, …)`,
    // `Assign(g, 3)` in a block), not a read.
    if (isSymbol(node)) {
      if (!node.isCanonical && inCanonical) return;
      const literal = functionLiteralOfSymbol(node);
      if (literal !== undefined) read(literal);
      return;
    }
    if (!isFunction(node) || walked.has(node)) return;
    walked.add(node);
    if (enclosingPoints)
      for (const name of pointVariableNames(node) ?? [])
        enclosingPoints.add(name);
    const literal = node.isCanonical
      ? userFunctionLiteral(node)
      : heldCallLiteral(node);
    if (literal !== undefined) {
      const points = read(literal);
      if (points.size > 0) {
        // An enclosing call can supply the clashing argument too:
        // h(x) with h(a) := dd(a). A constant argument is safe.
        if (enclosingPoints)
          for (const name of points) enclosingPoints.add(name);
        for (const arg of node.ops)
          for (const name of _freeNames(arg))
            if (points.has(name)) names.add(name);
      }
    } else {
      for (const body of protocolMemberLiterals(node)) {
        if (indirect === 'derivative') values.add(body);
        else read(body);
      }
    }
    // A block stores the initializer of `let f = g` in the attributes
    // of Declare. The local f has no value yet, so follow g here.
    if (node.operator === 'Declare' && isDictionaryNode(node.op2)) {
      const initial = node.op2.get('value');
      if (initial) visit(initial, false, enclosingPoints, walked);
    }
    // A store-backed list holds numbers only, so it calls no function.
    if (node._numericStore === undefined)
      for (const op of node.ops)
        visit(op, node.isCanonical, enclosingPoints, walked);
  };
  visit(expr, false);
  if (indirect) {
    direct = true;
    seen.clear();
    visited.clear();
  }
  // A Set iterator visits formulas added while reading a formula.
  for (const value of values) {
    for (const name of _freeNames(value, readValue)) names.add(name);
    if (binders) collectBinderNames(value, names);
    visit(value, false);
  }
  return names;
}

/** The names that `expr` reads (`namesReadIn()`, `function-utils.ts`), with those
 * of the functions that it calls and those of the values of these names, at any
 * depth: with `q` a parameter of value `j`, `z => z*q` reads `q` and `j`. */
export function namesReadThroughValues(expr: Expression): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const pending = [expr];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    // A function made in a call that is no longer reached from here holds its
    // variables by name: their values are put in it.
    const reachable = _functionWithReachableNames(node) ?? node;
    const free = _freeNames(reachable, (symbol) => {
      const def = valueDefinitionOfOccurrence(symbol);
      if (def && !def.isConstant && def.value) pending.push(def.value);
    });
    for (const name of free) names.add(name);
    for (const name of namesReadByCalledFunctions(reachable)) names.add(name);
  }
  return names;
}

/**
 * `expr` with the calls of user functions inlined, when the body of a called
 * function reads a free symbol with one of the `names`, the variables of a
 * formula operator (`Integrate`, `Limit`). `undefined` when no called
 * function reads such a symbol, and `null` when a call that is not inlined
 * (a body of several statements, a recursive function, an arity mismatch,
 * …) can read one.
 *
 * These operators read the body of a called function by name: a free symbol
 * of the body with the name of the variable is the variable
 * (`docs/SCOPING-MODEL.md`, "The variable of a formula"). The inlined body
 * keeps the bindings of the function, and the caller builds its operator
 * again on it, which binds these symbols to the variable, as it does for
 * the value of a symbol. A call that is not inlined is opaque, and the
 * algorithms take it for a constant in the variable: with
 * `h := a ↦ {b := a + 1; b·x − 2}`, `∫ h(1) dx` would be `h(1)·x`, not
 * `x² − 2x`. The caller stays unevaluated for `null`.
 *
 * The test reads the names of the called bodies (`namesReadByCalledFunctions()`)
 * in the reduction of `expr` that the algorithms read
 * (`reduceTransformerHead()`, made with the `names` shielded, as `Solve`
 * does): a call in the held operand of a transformer (`Expand(h(1))`) is
 * seen there, and a call of a host function or of a protocol member with no
 * symbol in its operands is replaced by its value. With a call that the
 * reduction leaves and that reads a name, the result is `null`.
 */
export function inlineCallsReadingNames(
  expr: Expression,
  names: ReadonlyArray<string>,
  solveMethod = false
): Expression | null | undefined {
  if (names.length === 0) return undefined;
  const parsed = reduceParseHeads(expr);
  // A body that binds one of the names is inlined too: the algorithms do
  // not see through the call, and the integral of `S(3)` over `k`, with
  // `S := n ↦ Σ_{k=1}^{n} k·x`, is the integral of the sum written in
  // place. Inlining a body brings no new call into the expression: the
  // calls of the body are already in the set of the call that it replaces.
  //
  // The test reads the expression that the algorithms read: the reduction
  // of `reduceTransformerHead()`, made with the `names` shielded, as
  // `Solve` does. It inlines the calls, reduces the transformers
  // (`Expand(h(1))`) and replaces a call of a host function or of a
  // protocol member with no symbol in its operands by its value
  // (`area(Circle(2))`).
  const mentioned = namesReadByCalledFunctions(parsed, true);
  const mentions = names.some((name) => mentioned.has(name));
  if (!mentions && !needsReduction(parsed, solveMethod)) return undefined;
  const reduced = withValueShield(parsed.engine, names, () =>
    solveMethod
      ? reduceSolveEquation(parsed, names)
      : reduceTransformerHead(parsed, names)
  );
  if (reduced === undefined) return null;
  const left = namesReadByCalledFunctions(reduced);
  if (names.some((name) => left.has(name))) return null;
  return mentions && reduced !== parsed ? reduced : undefined;
}

/** The number of rounds of `readValuesAndCalls()`. */
const MAX_VALUE_READS = 8;

/**
 * `expr` with the values of its symbols read (`resolveBoundSymbols()`, with
 * the `names` protected) and the calls of user functions inlined, again
 * until `expr` does not change: a value can call a function
 * (`G := g(2)`), and an inlined body can read a symbol whose value reads a
 * name (`g := a ↦ a·P`, `P := x²`).
 *
 * `expr` is the reduction of `reduceTransformerHead()` (the `Solve`
 * operator): when a value is read, the result is reduced again in the same
 * way, which inlines each call that can be inlined, with the `names`
 * shielded (`withValueShield()`). `null` when a call that is not inlined
 * can read a name (`namesReadByCalledFunctions()`), as the test of the
 * first reduction.
 *
 * For the `solve()` method and calculus operators, a symbol is read only
 * when its value reads one of the `names`
 * (`resolveBoundSymbols()`), and a call only when its body reads one
 * (`inlineCallsReadingNames()`, `null` when such a call is not inlined).
 *
 * `null` also when `expr` still changes after `MAX_VALUE_READS` rounds: a
 * value that reaches its own symbol through a called body (`P := h(1)`,
 * `h := a ↦ a + P + x`) is read again in each round.
 */
export function readValuesAndCalls(
  expr: Expression,
  names: ReadonlyArray<string>,
  mode: 'equation' | 'method' | 'calculus' = 'equation'
): Expression | null {
  const onlyReadingNames = mode !== 'equation';
  const protect = new Set(names);
  let current = expr;
  for (let round = 0; round < MAX_VALUE_READS; round++) {
    const resolved = resolveBoundSymbols(
      current,
      protect,
      new Set(),
      EMPTY_NAME_SET,
      onlyReadingNames
    );
    let next: Expression;
    if (onlyReadingNames) {
      const inlined = inlineCallsReadingNames(
        resolved,
        names,
        mode === 'method'
      );
      if (inlined === null) return null;
      next = inlined ?? resolved;
    } else {
      if (resolved === current) return current;
      const reduced = withValueShield(resolved.engine, names, () =>
        reduceSolveEquation(resolved, names)
      );
      if (reduced === undefined) return null;
      next = reduced;
      const read = namesReadByCalledFunctions(next);
      if (names.some((name) => read.has(name))) return null;
    }
    if (next === current || next.isSame(current)) return current;
    current = next;
  }
  return null;
}

/**
 * Whether `expr` holds a function literal whose body reads one of the
 * `names` both as a free symbol of its own and through a call of a function
 * whose body reads it: `q ↦ q·x·g(1)`, with `g := a ↦ a·x²`. The symbol of
 * the literal keeps the binding of the operand, and the symbol of the
 * inlined body is a free name: the operator built again on the inlined
 * operand binds only the second to its variable, so the two symbols of one
 * name would denote two variables (`∫₀¹ Σ Map(q ↦ q·x·g(1), [1, 2]) dx`).
 * `Integrate` and `Limit` decline such an operand; `Solve` gives the value
 * of the operand written in place, and does not make this test.
 */
export function holdsLiteralReadingTwice(
  expr: Expression,
  names: ReadonlyArray<string>
): boolean {
  if (!isFunction(expr) || expr._numericStore !== undefined) return false;
  // A literal that is not canonical (in the held operand of `Pipe`) has
  // symbols with no binding: they are bound by name when it is made
  // canonical, in the operator built again.
  if (expr.operator === 'Function' && expr.isCanonical) {
    const free = freeSymbolNames(expr);
    const read = namesReadByCalledFunctions(expr.op1);
    if (names.some((name) => free.has(name) && read.has(name))) return true;
  }
  return expr.ops.some((op) => holdsLiteralReadingTwice(op, names));
}

/** The solve() method, unlike Solve, receives the original equation.
 * Check host coefficients for errors even without a transformer. */
function needsReduction(expr: Expression, solveMethod: boolean): boolean {
  if (!isFunction(expr)) return false;
  if (TRANSFORMER_HEADS.has(expr.operator)) return true;
  // A store-backed list holds numbers only.
  if (expr._numericStore !== undefined) return false;
  if (solveMethod && canReduceHostCall(expr)) return true;
  return expr.ops.some((op) => needsReduction(op, solveMethod));
}

/**
 * The names that occur FREE in `expr`: every symbol occurrence that no
 * `Function` literal on the path from `expr` down to that occurrence binds.
 *
 * `expr.symbols` is the wrong tool for a capture test, because it lists a
 * name bound INSIDE `expr` as well — the `p` of a `Map(p ↦ …, list)` in the
 * body — and a check against an enclosing binder then refuses a body whose
 * only use of the colliding name is under its own lambda, where the lambda's
 * parameter shadows the outer binding and nothing is captured. This walk
 * drops a lambda's parameter names at the literal that binds them, so only
 * the occurrences the enclosing scope can reach are reported. A name that is
 * bound in one branch and free in another is still reported, from the free
 * branch. The parameter operands of a `Function` literal are declarations,
 * not occurrences, and are not walked. The values of a dictionary are
 * walked: a symbol of `{"k" -> n + 1}` is free in the dictionary.
 *
 * Only a `Function` literal shadows. Every other binder — a `Block` local, a
 * `Sum` index, a comprehension variable — keeps its bound name REPORTED, as
 * if free. A lambda's parameter is visible in exactly its body, but a scoped
 * node's bindings are not visible in all of its operands: a comprehension
 * clause reads the OUTER binding of a name a later clause binds, and a
 * `Sum` bound may read the outer binding of its own index. Treating such a
 * name as shadowed would hide the outer reference from a capture test. The
 * conservative answer refuses a substitution that might have been safe; it
 * never admits one that captures.
 */
export function freeSymbolNames(
  expr: Expression,
  acc: Set<string> = new Set()
): Set<string> {
  if (isSymbol(expr)) {
    acc.add(expr.symbol);
    return acc;
  }
  if (isDictionaryNode(expr)) {
    for (const value of expr.values) freeSymbolNames(value, acc);
    return acc;
  }
  if (!isFunction(expr)) return acc;
  if (expr.operator !== 'Function') {
    for (const op of expr.ops) freeSymbolNames(op, acc);
    return acc;
  }
  const inner = new Set<string>();
  freeSymbolNames(expr.ops[0], inner);
  for (const n of boundVariableNames(expr)) inner.delete(n);
  for (const n of inner) acc.add(n);
  return acc;
}

/** Every name bound by a binder anywhere within `expr` (its own bound names
 * plus those of every descendant), used to keep lambda inlining capture-safe.
 * `bindsNames` gives the names that a node binds from those of its scope, as the
 * hook of `rewriteWithBinders()` does. */
export function collectBinderNames(
  expr: Expression,
  acc: Set<string> = new Set(),
  seen: Set<Expression> = new Set(),
  bindsNames?: (
    node: Expression,
    names: readonly string[]
  ) => readonly string[]
): Set<string> {
  // A node reached through several operands is walked once, and a numeric store
  // holds only numbers.
  if (!isFunction(expr) || seen.has(expr)) return acc;
  if (expr._numericStore !== undefined) return acc;
  seen.add(expr);
  const names = boundVariableNames(expr);
  for (const n of bindsNames?.(expr, names) ?? names) acc.add(n);
  for (const op of expr.ops) collectBinderNames(op, acc, seen, bindsNames);
  return acc;
}

/** The names that a parameter which leaves its function literal in one of
 * `exprs` must not get (`formulaLiteralApart()`): the names that the binders of
 * `exprs` bind, and those that `exprs` read, also through a called function or the
 * value of a name. */
export function namesInUse(exprs: ReadonlyArray<Expression>): Set<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  for (const expr of exprs) {
    collectBinderNames(expr, names, seen);
    for (const name of namesReadThroughValues(expr)) names.add(name);
  }
  return names;
}

/**
 * Inline applications of user-defined functions throughout `expr`.
 *
 * A lazy operator holds its expression operand and takes only `.canonical`,
 * which binds structure without substituting values. A call to a user-defined
 * function therefore arrived as an opaque node that the algorithm could not
 * see into: `Simplify(g(a))` returned `g(a)`, `Integrate(g(t), t)` stayed
 * inert, and — worst — `Solve(g(x) = 0, x)` returned `[]`, which by contract
 * means "proven no solutions".
 *
 * `budget` bounds the TOTAL number of beta-reductions so a self-recursive
 * definition (`fact(n) = … fact(n - 1) …`) cannot loop forever, while a finite
 * self-composition (`g(g(x))` for a non-recursive `g`) still fully expands — an
 * on-path name guard would wrongly stop the inner `g(x)`, leaving `Solve` an
 * opaque `g(x)` it reads as "no solutions". `budget` is a single object shared
 * by reference across every branch of the traversal, so it is one global cap on
 * the TOTAL number of beta-reductions in the whole tree — sibling calls
 * (`g(a) + g(b)`) draw down the same counter rather than each getting a fresh
 * budget. That shared cap is what bounds a self-recursive definition.
 */
// Generous enough that no realistic expression (a wide system of many function
// calls) is capped, low enough that a self-recursive definition terminates
// quickly. Only genuine runaway recursion reaches it.
const MAX_LAMBDA_INLINE = 1000;

/** The budget of `inlineLambdaApplications()`, and the variables of the
 * formula operator that asks for the inlining, which no binder of an
 * inlined body keeps as its name (`betaReduceLambda()`). With `only`, the
 * other calls are kept. `indexes` are the names that the operator of the
 * whole expression binds (the index of a `Sum`). `variables` are the variables
 * of all the formula operators around the expression, by default `avoid`: an
 * applied literal keeps their names. */
type InlineBudget = {
  n: number;
  integrandParameter?: BoxedValueDefinition;
  avoid?: ReadonlySet<string>;
  variables?: ReadonlySet<string>;
  only?: (
    call: Expression,
    variables: ReadonlySet<string>,
    nested: boolean
  ) => boolean;
  /** Whether the traversal is inside a calculus operator, `EvaluateAt` included. */
  nested?: boolean;
  indexes?: ReadonlySet<string>;
  /** The whole expression whose calls are inlined. */
  root?: Expression;
};

/** Whether `expr` holds an undecided juxtaposition, or calls a user function
 * whose body does, at any depth. */
function reachesUndecidedJuxtaposition(
  expr: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (!isFunction(expr) || seen.has(expr)) return false;
  // A numeric store holds only numbers, and `ops` would box each of them.
  if (expr._numericStore !== undefined) return false;
  seen.add(expr);
  if (isUndecidedJuxtaposition(expr)) return true;
  const literal = userFunctionLiteral(expr);
  return (
    (literal !== undefined && reachesUndecidedJuxtaposition(literal, seen)) ||
    expr.ops.some((op) => reachesUndecidedJuxtaposition(op, seen))
  );
}

/**
 * `expr` with each undecided juxtaposition replaced by the call or the product
 * that it stands for now, and with each call of a user function whose body has
 * one replaced by that body. An operator that holds a formula (`D`,
 * `Integrate`, `Solve`, `Sum`) reads this form: its rules read the bodies, and
 * they know the calls and the products.
 *
 * A variable that only a body reads has its value there, as in the call: with
 * `a = 5`, `D(h(x), x)` for `h(x) = a(x)` is 5. The names of `expr` and of
 * `formula`, the other operands of the operator, stay names. `indexes` are the
 * names that the operator gives a value for each evaluation of `expr`.
 */
export function withDecidedJuxtapositions(
  expr: Expression,
  formula: readonly Expression[] = [],
  indexes?: ReadonlySet<string>
): Expression {
  if (!mayHoldUndecidedJuxtaposition()) return expr;
  // The calls of an operand held as written have no definition yet.
  const written = expr.canonical;
  if (!reachesUndecidedJuxtaposition(written)) return expr;
  const decided = inlineLambdaApplications(written, {
    n: MAX_LAMBDA_INLINE,
    only: (call) => reachesUndecidedJuxtaposition(call),
    indexes,
  });
  const names = freeSymbolNames(written);
  for (const x of formula) freeSymbolNames(x, names);
  const values: Record<string, Expression> = {};
  for (const name of freeSymbolNames(decided)) {
    if (names.has(name)) continue;
    const def = expr.engine.lookupDefinition(name);
    if (!isValueDef(def) || def.value.isConstant) continue;
    const { value } = def.value;
    if (isNumber(value)) values[name] = value;
  }
  return Object.keys(values).length === 0
    ? decided
    : decided.subs(values, { canonical: true });
}

/** `expr` with each application of a user function replaced by the body of the
 * function, and with each undecided juxtaposition decided
 * (`decidedInFormula()`). */
export function inlineLambdaApplications(
  expr: Expression,
  budget: InlineBudget = { n: MAX_LAMBDA_INLINE },
  enclosing: ReadonlySet<string> = EMPTY_NAME_SET
): Expression {
  if (!isFunction(expr)) return expr;
  budget.root ??= expr;
  const { root } = budget;

  // The value of a head that an enclosing binder binds is not known here.
  if (
    isUndecidedJuxtaposition(expr) &&
    !(isSymbol(expr.op1) && enclosing.has(expr.op1.symbol))
  ) {
    const readsIndex =
      !isSymbol(expr.op1) &&
      [...freeSymbolNames(expr.op1)].some(
        (name) => enclosing.has(name) || budget.indexes?.has(name) === true
      );
    const decided = decidedInFormula(expr.engine, expr.ops, readsIndex);
    if (decided !== undefined)
      return inlineLambdaApplications(decided, budget, enclosing);
  }

  const keptNames = budget.variables ?? budget.avoid ?? EMPTY_NAME_SET;
  if (
    budget.n > 0 &&
    budget.only?.(expr, keptNames, budget.nested === true) !== false
  ) {
    const reduced = betaReduceLambda(
      expr,
      enclosing,
      budget.avoid,
      budget.integrandParameter,
      budget.variables
    );
    if (reduced !== undefined) {
      budget.n -= 1;
      return inlineLambdaApplications(reduced, budget, enclosing);
    }
  }

  // The variable of a `D`, an `Integrate` or a `Limit` does not enclose the
  // call: these operators read the body of a called function by name
  // (`docs/SCOPING-MODEL.md`, "The variable of a formula"), and so does the
  // canonical form of the operator that the caller builds on the inlined
  // expression. The parameter of the function literal that holds the
  // operand of a `Limit` or of an `Integrate` with an implicit variable is
  // that variable. The other binders (the index of a `Sum`, the parameter of
  // a `Function` literal, the local of a `Block`) enclose the call in the
  // operands where their names are in scope.
  if (!FORMULA_VARIABLE_OPERATORS.has(expr.operator))
    expr = renameBinderCapturingCalls(expr);
  else if (isLibraryOperator(expr)) {
    // A parameter of the literal that is not a variable of the operator does
    // enclose the call. The calls stay opaque when it cannot be renamed.
    const literal = formulaLiteralApart(
      expr.operator,
      expr.ops,
      undefined,
      () => [
        ...enclosing,
        ...(budget.avoid ?? []),
        ...(budget.variables ?? []),
        ...namesInUse([root]),
      ]
    );
    if (literal === null) return expr;
    if (literal) expr = rebuildCall(expr, [literal, ...expr.ops.slice(1)]);
  }
  if (!isFunction(expr)) return expr;
  const ops = expr.ops;
  const variables = formulaVariablesOf(expr);
  let inner = budget;
  if (variables.length > 0)
    inner = {
      ...budget,
      variables: new Set([...keptNames, ...variables]),
      nested: true,
    };
  else if (expr.operator === 'EvaluateAt') inner = { ...budget, nested: true };
  const inlined = FORMULA_VARIABLE_OPERATORS.has(expr.operator)
    ? ops.map((op, i) =>
        i === 0 && isFunction(op, 'Function')
          ? inlineInFunctionBody(
              op,
              inner,
              enclosing,
              isFunction(expr, 'Integrate') && isLibraryOperator(expr)
            )
          : inlineLambdaApplications(op, inner, enclosing)
      )
    : mapOperandsUnderBinders(expr, enclosing, (op, names) =>
        inlineLambdaApplications(op, inner, names)
      );
  budget.n = inner.n;
  if (inlined.every((op, i) => op === ops[i])) return expr;
  const rebuilt = rebuildCall(expr, inlined);
  // The function that the call applies was itself a call, now replaced by a
  // literal: with `pick := () ↦ (z ↦ z²)`, `pick()(x)` is `Apply(z ↦ z², x)`.
  return inlined[0] !== ops[0] && appliedLiteral(rebuilt) !== undefined
    ? inlineLambdaApplications(rebuilt, budget, enclosing)
    : rebuilt;
}

/**
 * The integrand `expr` of a definite integral over `variables`, with each call
 * of a user function at one of these variables replaced by the body of the
 * function. The check for a pole reads the divisors of the integrand, and a call
 * hides those of the body: with `g(t) = 1/t^2`, the integral of `g(x)` over
 * `[-1, 1]` is the one of `1/x^2`, `+oo`. A call that cannot be written in place
 * (a recursive function) is kept.
 */
export function inlineCallsAtVariables(
  expr: Expression,
  variables: readonly string[]
): Expression {
  const avoid = new Set(variables);
  return inlineLambdaApplications(expr, {
    n: MAX_LAMBDA_INLINE,
    avoid,
    only: (call) =>
      isFunction(call) &&
      (appliedLiteral(call) ?? userFunctionLiteral(call)) !== undefined &&
      call.ops.some((arg) =>
        [...freeSymbolNames(arg)].some((name) => avoid.has(name))
      ),
  });
}

/**
 * The binder `expr` with each name that it binds and that the body of a
 * function called below it reads renamed to a fresh name
 * (`renameCapturingBinder()`, `function-utils.ts`), or `expr` when it binds
 * no such name or the rename cannot be decided. The free symbol of the body
 * denotes the binding that the body was written against, not the binder
 * (`docs/SCOPING-MODEL.md`, the lexical reading of a binder): with
 * `g := a ↦ a·k·x`, `Σ_{k=1}^{3} g(k)` is `Σ_{k_1=1}^{3} g(k_1)`, whose
 * calls inline to `k_1·k·x`. A binder that is not renamed keeps its calls
 * opaque (`betaReduceLambda()`).
 */
export function renameBinderCapturingCalls(expr: Expression): Expression {
  const bound = ownBoundNames(expr);
  if (bound.length === 0) return expr;
  const read = namesReadByCalledFunctions(expr);
  const captured = bound.filter((name) => read.has(name));
  if (captured.length === 0) return expr;
  // The fresh name avoids the names that the bodies read too: with
  // `k_1 := 7` and `g := a ↦ a·k·k_1·x`, the index of `Σ_k g(k)` is `k_2`.
  const ce = expr.engine;
  return (
    _renameBinder(
      expr,
      captured,
      [...read].map((name) => ce.symbol(name, { canonical: false }))
    ) ?? expr
  );
}

/**
 * The parameters of the function literal written as the formula of the calculus
 * operator `operator`, the first of its operands `ops`, that are not variables of
 * the operator, and its variables. The value of the operator holds these
 * parameters with no literal around them: the value of `D(t => t*j, j)` is `t`.
 * `undefined` when there is no such parameter.
 */
export function leavingParameters(
  operator: string,
  ops: ReadonlyArray<Expression>
): { parameters: Set<string>; variables: Set<string> } | undefined {
  // The parameter is always the variable of a numerical operator.
  if (!isFunction(ops[0], 'Function') || !isFormulaHead(operator))
    return undefined;
  const parameters = new Set(formulaParameters(operator, ops));
  const variables = formulaVariableNames(operator, ops);
  if (variables.delete('Nothing')) {
    // The limits of an integral that name no variable take the first parameters
    // that no other limit names (`implicitIntegrationVariable()`,
    // `integration-variables.ts`).
    const unnamed = ops
      .slice(1)
      .filter((l) => isFunction(l) && isSymbol(l.op1, 'Nothing')).length;
    for (const name of [...parameters].slice(0, unnamed)) {
      parameters.delete(name);
      variables.add(name);
    }
  }
  return parameters.size === 0 ? undefined : { parameters, variables };
}

/**
 * The function literal written as the formula of the calculus operator
 * `operator`, the first of its operands `ops`, with another name for each
 * parameter that is not a variable of the operator and that has the name of a
 * symbol that a function called in the literal, the value of a name in it, or an
 * operand after it reads. That symbol is not the parameter: with `h(x) = x^2*t`,
 * `D(t => h(j)*t, j)` is `D(t_1 => h(j)*t_1, j)`, whose value is `2j*t*t_1`, and
 * `integrate(t => t*j, (j, 0, t))` is `1/2*t_1*t^2`.
 * `moreNames`, when given, gives other names that the parameters must not have.
 * `around`, when given, gives the names bound or read around the operator: a new
 * name is not one of them, because the value of the operator holds the new name.
 *
 * `undefined` when no parameter needs another name, and `null` when one cannot
 * get another name (`renameCapturingBinder()`, `function-utils.ts`).
 */
export function formulaLiteralApart(
  operator: string,
  ops: ReadonlyArray<Expression>,
  moreNames?: (literal: Expression) => Iterable<string>,
  around?: () => Iterable<string>
): Expression | null | undefined {
  const literal = ops[0];
  const leaving = leavingParameters(operator, ops);
  if (!leaving || !isFunction(literal)) return undefined;
  const { parameters, variables } = leaving;

  const read = namesReadByCalledFunctions(literal);
  _freeNames(literal, (sym) => {
    if (variables.has(sym.symbol)) return;
    const def = valueDefinitionOfOccurrence(sym);
    if (!def || (def.isConstant && !isFormulaConstant(sym, def))) return;
    if (def.value)
      for (const name of namesReadThroughValues(def.value)) read.add(name);
  });
  for (const name of moreNames?.(literal) ?? []) read.add(name);
  for (const op of ops.slice(1))
    for (const name of namesReadThroughValues(op)) read.add(name);
  const captured = [...parameters].filter((name) => read.has(name));
  if (captured.length === 0) return undefined;

  // The value of the operator holds the parameter with no literal around it, so
  // the new name must not have a meaning in the current scope.
  const ce = literal.engine;
  const avoid = new Set([...read, ...(around?.() ?? [])]);
  for (;;) {
    const renamed = _renameBinder(literal, captured, [
      ...ops.slice(1),
      ...[...avoid].map((name) => ce.symbol(name, { canonical: false })),
    ]);
    if (renamed === undefined) return null;
    const inUse = boundVariableNames(renamed).filter(
      (name) =>
        !avoid.has(name) &&
        !parameters.has(name) &&
        !variables.has(name) &&
        hasMeaning(ce, name)
    );
    if (inUse.length === 0) return renamed;
    for (const name of inUse) avoid.add(name);
  }
}

/** The variables of the symbolic operator `expr` that holds a formula (`D`,
 * `Integrate`, `Solve`), or none for another expression. */
function formulaVariablesOf(expr: Expression): readonly string[] {
  if (
    !isFunction(expr) ||
    !isFormulaHead(expr.operator) ||
    !isLibraryOperator(expr)
  )
    return [];
  return [
    ...formulaVariableNames(expr.operator, expr.ops),
    ...boundVariableNames(expr),
    ...(isFunction(expr.op1, 'Function') ? boundVariableNames(expr.op1) : []),
  ];
}

/** The operators whose variables a called body reads by name
 * (`inlineLambdaApplications()`). */
const FORMULA_VARIABLE_OPERATORS: ReadonlySet<string> = new Set([
  'D',
  'Integrate',
  'Limit',
]);

/** The function literal `literal` with the calls in its body inlined, its
 * parameters not enclosing the calls (`inlineLambdaApplications()`). The
 * scope of the `Block` that canonicalization wraps the body in holds the
 * bindings of the parameters: they do not enclose the calls either. */
function inlineInFunctionBody(
  literal: Expression,
  budget: InlineBudget,
  enclosing: ReadonlySet<string>,
  integral: boolean
): Expression {
  if (!isFunction(literal)) return literal;
  const body = literal.ops[0];
  let inlined: Expression;
  if (isFunction(body, 'Block')) {
    const params = new Set(boundVariableNames(literal));
    const locals = boundVariableNames(body).filter((n) => !params.has(n));
    const inner =
      locals.length === 0 ? enclosing : new Set([...enclosing, ...locals]);
    const ops = body.ops;
    const parameter =
      integral && params.size === 1
        ? body.localScope?.bindings.get([...params][0])
        : undefined;
    // Only this body reads the parameter as the integration variable.
    // Every inlined call still counts against the same budget.
    const nested = isValueDef(parameter)
      ? { ...budget, integrandParameter: parameter.value }
      : budget;
    const next = ops.map((op) => inlineLambdaApplications(op, nested, inner));
    budget.n = nested.n;
    inlined = next.every((op, i) => op === ops[i])
      ? body
      : rebuildCall(body, next);
  } else inlined = inlineLambdaApplications(body, budget, enclosing);
  if (inlined === body) return literal;
  return rebuildCall(literal, [inlined, ...literal.ops.slice(1)]);
}

/**
 * The value definition that the symbol occurrence `sym` reads its stored
 * value from, or `undefined` when it reads none (a free name with no
 * definition, a name bound to an operator).
 *
 * An occurrence reads the binding it was boxed with, whatever the scope it
 * is read in (`docs/SCOPING-MODEL.md`, "Free names"): the definition that
 * its home chain gives, or, for a free name, the definition that its name
 * resolves to from its home scope (`_readDefinition()`). A parameter, the
 * variable of a binder and a local of a block read their own definition,
 * whose value is the value of the activation of the evaluation in progress.
 * `homeResolution()` (`effects-of.ts`) reads a symbol the same way.
 *
 * A symbol that is not canonical has no binding: it reads the constant that
 * its operand holds (`heldConstantDefinition()`), or its name in the current
 * scope.
 */
export function valueDefinitionOfOccurrence(
  sym: Expression & { symbol: string }
): BoxedValueDefinition | undefined {
  if (!sym.isCanonical) {
    const constant = heldConstantDefinition(sym);
    if (constant !== undefined) return constant;
    const named = sym.engine.lookupDefinition(sym.symbol);
    return isValueDef(named) ? named.value : undefined;
  }
  const read = (
    sym as unknown as { _readDefinition?(): BoxedDefinition | undefined }
  )._readDefinition?.();
  if (read !== undefined) return isValueDef(read) ? read.value : undefined;
  return sym.valueDefinition;
}

/**
 * True when the symbol occurrence `sym` is a free name, or is bound to a
 * definition that is not a parameter, the variable of a binder or a local. A
 * search by name in a running call could find a parameter or a local with its
 * spelling: `valueDefinitionOfOccurrence()` gives the definition that it reads.
 */
export function isBoundOutsideActivations(
  sym: Expression & { symbol: string }
): boolean {
  if (isFreeName(sym)) return true;
  const def = sym.valueDefinition;
  return def !== undefined && !readsActivation({ value: def });
}

/**
 * Replace symbols bound to a value by that value, except for the names in
 * `protect`.
 *
 * The `solve()` method can receive an equation in which a value hides
 * the unknown. The `Solve` operator first prepares the written equation
 * and shields literal coefficients, including names inside systems.
 *
 * Reads the *stored* value (`.value`), never `.evaluate()`: evaluating would
 * resolve the unknown inside that value too (with `w := 7`, `s.evaluate()`
 * would fold `w` away). `protect` holds the unknowns, so the variable being
 * solved for is never substituted, and `seen` stops a self-referential or
 * mutually-referential binding from looping.
 *
 * Each symbol is read through the binding of its occurrence
 * (`valueDefinitionOfOccurrence()`), not by its name in the scope of the
 * caller: with `y := Sin(x)`, the `x` of the value of `y` is the `x` of the
 * scope where `y` was assigned, also when the caller is evaluated in a
 * function, a block or a sum that has a parameter, a local or an index `x`.
 *
 * A symbol under a binder of `expr` (a `Sum`, a `Function`, a `Block`) is
 * not replaced when its resolved value has a free symbol (`freeSymbolNames()`)
 * with the name of a variable of an enclosing binder: the value would be made
 * canonical again in the scope of that binder (`rebuildCall()`), and the
 * symbol would become the variable. With `a := n + 1`,
 * `Expand(Sum(a·n, Limits(n, 1, 3)))` keeps `a`, and the sum is `6n + 6`.
 * `betaReduceLambda()` makes the same test before it inlines a body.
 */
export function resolveBoundSymbols(
  expr: Expression,
  protect: ReadonlySet<string>,
  seen: Set<string> = new Set(),
  /** The variables of the binders of the original `expr` that enclose
   * `expr`. They are not replaced, as the names of `protect`, and a symbol
   * whose resolved value reads one of them is not replaced either. */
  binderNames: ReadonlySet<string> = EMPTY_NAME_SET,
  /** When `true`, a symbol is replaced only when its resolved value reads a
   * name of `protect`, as a symbol or through the body of a called user
   * function (`namesReadByCalledFunctions()`). Another symbol keeps its
   * name. */
  onlyReadingProtected = false,
  /** The variables of the calculus operator whose formula is `expr`, when
   * `expr` is the function literal of the formula or the block in it. */
  formulaVariables: ReadonlySet<string> = EMPTY_NAME_SET
): Expression {
  if (isSymbol(expr)) {
    const name = expr.symbol;
    if (protect.has(name) || binderNames.has(name) || seen.has(name))
      return expr;
    const def = valueDefinitionOfOccurrence(expr);
    if (def === undefined) return expr;
    // A constant held until a numeric approximation (`Pi`, `ExponentialE`)
    // stays symbolic, as `evaluate()` keeps it: its value is a float, and
    // replacing it turns an exact root such as `ln(3)` into a float and
    // hides the shape `e^(bx)` from the solver.
    if (def.holdUntil === 'N') return expr;
    const value = def.value;
    if (value === undefined || value === null) return expr;
    seen.add(name);
    const resolved = resolveBoundSymbols(
      value,
      protect,
      seen,
      binderNames,
      onlyReadingProtected
    );
    seen.delete(name);
    if (binderNames.size > 0) {
      for (const free of freeSymbolNames(resolved))
        if (binderNames.has(free)) return expr;
    }
    if (onlyReadingProtected) {
      const called = namesReadByCalledFunctions(resolved);
      if (![...protect].some((n) => resolved.has(n) || called.has(n)))
        return expr;
    }
    return resolved;
  }

  if (!isFunction(expr)) return expr;

  // Binder-awareness: a `Function` literal, `Block`, `Sum`, etc. binds its own
  // variables. Those must NOT be resolved to a same-named GLOBAL value —
  // `Simplify(x ↦ x + 1)` with `x := 5` must stay `x ↦ x + 1`, not corrupt the
  // body's bound `x` into `5`. Extend the set of binder names with the
  // locally-bound names before descending. (`localScope` covers
  // `Block`/`Sum`/`Product`/…; a `Function`'s parameters live in its operand
  // slots, not its scope.)
  // A bound name is a binder name in the operands it is IN SCOPE in
  // (`boundVariableNamesInOperand`): an iterator clause's index does not
  // protect an earlier clause's collection or guard, where the name denotes
  // the enclosing binding.
  const ops = expr.ops;
  // The variables of a derivative, an integral or a limit keep their names,
  // also when they do not occur in the written formula and the operator binds
  // nothing: a symbol of the formula can have a value that reads them. With
  // `f(p, x) := Expand(D(p, x))`, `f(t³, 2)` is `D(t³, x)`, not `D(t³, 2)`.
  // They are not binder names: a symbol whose value reads them is replaced.
  const kept = withCalculusVariables(expr, protect);
  let keptInFormula = kept;
  if (onlyReadingProtected) {
    const variables = calculusVariables(expr);
    if (variables.size > 0) {
      formulaVariables = variables;
      // The point of a limit is outside the scope of its parameter.
      keptInFormula = new Set([...kept, ...variables]);
    }
  }
  const resolved = mapOperandsUnderBinders(expr, binderNames, (op, names) => {
    const isFormula =
      op === ops[0] && (isFunction(op, 'Function') || isFunction(op, 'Block'));
    return resolveBoundSymbols(
      op,
      op === ops[0] ? keptInFormula : kept,
      seen,
      // A name that a binder around `expr` binds too stays bound.
      withoutNames(names, formulaVariables, binderNames),
      onlyReadingProtected,
      isFormula ? formulaVariables : EMPTY_NAME_SET
    );
  });
  if (resolved.every((op, i) => op === ops[i])) return expr;
  return rebuildCall(expr, resolved);
}

/** `names` without the names of `removed` that are not in `kept`. */
function withoutNames(
  names: ReadonlySet<string>,
  removed: ReadonlySet<string>,
  kept: ReadonlySet<string>
): ReadonlySet<string> {
  if (removed.size === 0 || names === kept) return names;
  return new Set([...names].filter((n) => !removed.has(n) || kept.has(n)));
}

/** The variables of the call `expr` of the library `D`, `Integrate` or `Limit`
 * (`withCalculusVariables()`). The variable of a `Limit` of a function literal is
 * the parameter of the literal. */
function calculusVariables(
  expr: Expression & FunctionInterface
): ReadonlySet<string> {
  if (
    expr.operator === 'Limit' &&
    isLibraryOperator(expr) &&
    isFunction(expr.op1, 'Function')
  )
    return new Set(boundVariableNames(expr.op1));
  return withCalculusVariables(expr, EMPTY_NAME_SET);
}

/**
 * `names`, with the variables of `expr` when it is a call of the library `D`,
 * `Integrate` or `Limit`: the symbols after the formula, and the symbol of an
 * order pair (`[x, 2]`) or of a clause with bounds (`(x, 0, 1)`). A `Limit`
 * names its variable only in the form `Limit(p, x, a)`, where `p` is not a
 * function literal: otherwise the second operand is the point. In the form
 * `Limit(p, a)`, the variable is one of the symbols of the value of `p`, so all
 * of them keep their names.
 */
function withCalculusVariables(
  expr: Expression & FunctionInterface,
  names: ReadonlySet<string>
): ReadonlySet<string> {
  const isLimit = expr.operator === 'Limit';
  if (!isLimit && expr.operator !== 'D' && expr.operator !== 'Integrate')
    return names;
  if (!isLibraryOperator(expr)) return names;
  if (isLimit && isFunction(expr.op1, 'Function')) return names;
  const result = new Set(names);
  if (isLimit && (expr.nops === 2 || !isSymbol(expr.op2))) {
    const value = isSymbol(expr.op1)
      ? valueDefinitionOfOccurrence(expr.op1)?.value
      : undefined;
    if (value !== undefined) freeSymbolNames(value, result);
    return result;
  }
  const variables = isLimit ? [expr.op2] : expr.ops.slice(1);
  for (const op of variables) {
    const variable = isFunction(op) ? op.op1 : op;
    if (isSymbol(variable)) result.add(variable.symbol);
  }
  return result;
}

/**
 * The names that `expr` binds (`boundVariableNames()`). The scope of a `Block`
 * can also hold the binding of a parameter of an enclosing function literal,
 * which the block does not bind: with
 * `g(c) = { let f = z => if z > 0 { z*c } else { c }; … }`, the `c` of each
 * branch is the parameter of `g`, and its value can be read there.
 */
export function ownBoundNames(expr: Expression): readonly string[] {
  const names = boundVariableNames(expr);
  const bindings = expr.localScope?.bindings;
  if (names.length === 0 || !bindings || expr.operator === 'Function')
    return names;
  return names.filter((name) => {
    const def = bindings.get(name);
    return !isValueDef(def) || !isFunctionLiteralParameter(def.value);
  });
}

/**
 * Apply `f` to each operand of `expr`, with the names of the variables of
 * the binders that enclose the operand: `binderNames` (those of the binders
 * that enclose `expr`) and, when `expr` is a binder, its own variables in the
 * operands where they are in scope.
 */
function mapOperandsUnderBinders(
  expr: Expression & FunctionInterface,
  binderNames: ReadonlySet<string>,
  f: (op: Expression, binderNames: ReadonlySet<string>) => Expression
): Expression[] {
  const bound = ownBoundNames(expr);
  // The clause ordering is read once per node, not once per operand.
  const binders = bound.length ? declaredBinders(expr, 'post') : undefined;
  const bindersIn = (i: number): ReadonlySet<string> => {
    if (!bound.length) return binderNames;
    const here =
      binders === undefined
        ? bound
        : boundVariableNamesInOperand(expr, i, binders).filter((name) =>
            bound.includes(name)
          );
    return here.length ? new Set([...binderNames, ...here]) : binderNames;
  };

  return expr.ops.map((op, i) => {
    // The bounds of a `Limits` clause and the collection of an `Element`
    // clause are outside the scope of the clause's own index
    // (`ownIndexClause()`, `binding-sites.ts`).
    const parts = outsidePartsAt(expr, i, binders);
    if (parts !== undefined)
      return mapOperandParts(op, parts, binderNames, bindersIn(i), (o, b) =>
        f(o, b ?? binderNames)
      );
    return f(op, bindersIn(i));
  });
}

/**
 * Replace `At(List(e₁, …, eₙ), k)` by `e_k` — a purely *structural*
 * projection, applied recursively.
 *
 * The point is to avoid `.evaluate()`. Evaluating an `At` evaluates the picked
 * element too, which substitutes assigned symbol values: with `Y := 5`,
 * `At([Y, 2], 1).evaluate()` is `5`. Inside a held `Solve` equation that would
 * replace the very unknown being solved for. Projection just hands back the
 * operand.
 *
 * Without this, indexing into a computed list hid the unknown from the solver
 * exactly as a value-bound symbol did — `Solve(At([Y, 2], 1) = 5, Y)` returned
 * `[]`, i.e. "proven no solutions".
 *
 * Only a literal `List` or `Tuple` with a literal integer index in range is
 * reduced; indices are 1-based and a negative index counts from the end,
 * matching `At`. `First(c)` and `Last(c)` of a literal `List` or `Tuple`
 * that is not empty are the indices 1 and -1.
 *
 * A read of a dictionary entry is projected the same way: `Field(d, "k")`
 * (`d.k` in Epsil) and `At(d, "k")` (`d["k"]`), when `d` is a dictionary
 * that has the key `k`, are the value of the entry. Without this, a lazy
 * operator read the `Field` node as an opaque constant:
 * `PolynomialGCD(d.value, q, x)` was `1`.
 *
 * The container is a literal, or a symbol whose value is one (`d.k` with
 * `let d = {"k" -> x^2}`): the value of the symbol is read, not evaluated,
 * as `resolveToList()` reads it. Under a binder of `expr` (a `Sum`, a
 * `Function`, a `Block`), the symbol is not read when it is a variable of an
 * enclosing binder, or when the selected element has a free symbol with the
 * name of one: the element would become canonical again in the scope of that
 * binder, and the symbol would become the variable, as
 * `resolveBoundSymbols()` explains. With `a := [n + 1]`,
 * `Expand(Sum(n·a[1], Limits(n, 1, 3)))` keeps `a[1]`.
 *
 * A read by position of another collection (`At(Range(1, 2), 1)`, a
 * comprehension, `Reverse([1, 2])`) has no element written out to hand back.
 * When no variable can occur in it, its evaluation cannot substitute one, and
 * the read is replaced by its value (`closedReadValue()`). So is a call of
 * `Length`, `Max` or `Min` in which no variable can occur
 * (`Length(Range(1, 2))`).
 *
 * Every other read is left as it is: an index out of range, an absent key,
 * and a `Field` of a value that is not a dictionary (a nominal type, a
 * color, a list of records).
 */
export function reduceStructuralIndex(expr: Expression): Expression {
  return reduceStructuralReads(expr);
}

function reduceStructuralReads(
  expr: Expression,
  /** The variables of the binders of the original `expr` that enclose
   * `expr`, as in `resolveBoundSymbols()`. */
  binderNames: ReadonlySet<string> = EMPTY_NAME_SET
): Expression {
  if (!isFunction(expr)) return expr;

  const ops = expr.ops;
  const reduced = mapOperandsUnderBinders(expr, binderNames, (op, names) =>
    reduceStructuralReads(op, names)
  );
  const self = reduced.every((op, i) => op === ops[i])
    ? expr
    : rebuildCall(expr, reduced);

  const element = structuralRead(self, binderNames);
  if (element !== undefined) return element;
  return closedReadValue(self, binderNames) ?? self;
}

/**
 * The reads of a collection that `closedReadValue()` evaluates: the reads by
 * position, and the length, the maximum and the minimum. `Max` and `Min` are
 * not in `CLOSED_FORM_HEADS`, because that set also evaluates a call with a
 * variable in it.
 */
const CLOSED_READ_HEADS = new Set([
  'At',
  'First',
  'Last',
  'Length',
  'Max',
  'Min',
]);

/**
 * The value of a read of a collection (`CLOSED_READ_HEADS`) that no variable
 * can occur in: each free symbol is a constant whose value is a number
 * (`Pi`), and each call is a call of a library operator. `undefined` for every
 * other expression, for a read with an effect or a random value, and when the
 * value is not a number expression (an absent element, a list of elements).
 * With `p(xs, t) = (t - length(xs))·(t - 1)`, `Expand(p([1, 2], x))` reads
 * `Length([1, 2])` as `2`. `Max(x, 1)` keeps its form: `x` is a variable.
 *
 * A call of a host operator or of a user function that is not inlined can
 * give a formula in a variable that the caller must keep: with `x := 5` and
 * `Out(2)` whose handler gives `[x²]`, the value of `At(Out(2), 1)` is `25`.
 *
 * A symbol with a value (`c[1]` with `let c = 1..2`) is not a constant: the
 * callers that read the values of symbols replace it first
 * (`resolveBoundSymbols()`), and the others keep its name.
 */
function closedReadValue(
  expr: Expression,
  binderNames: ReadonlySet<string>
): Expression | undefined {
  const operator = expr.operator;
  if (!CLOSED_READ_HEADS.has(operator)) return undefined;
  if (!isFunction(expr) || !callsOnlyLibraryOperators(expr)) return undefined;
  if (!isTransitivelyPure(expr)) return undefined;

  let closed = true;
  _freeNames(expr, (sym) => {
    const def = valueDefinitionOfOccurrence(sym);
    if (!def?.isConstant || !def.value || !isNumber(def.value)) closed = false;
  });
  if (!closed) return undefined;
  // `selectedElement()` refuses a complex index too.
  if (
    operator === 'At' &&
    expr.ops.some((op, i) => i > 0 && isNumber(op) && op.isComplex)
  )
    return undefined;

  let value: Expression;
  try {
    value = expr.evaluate();
  } catch (e) {
    // The preparation of an operand does not fail for an element that is far
    // in a collection: the read can be in a branch that is not taken.
    if (isIterationLimitCancellation(e)) return undefined;
    throw e;
  }
  if (value.operator === operator || !value.type.matches('number'))
    return undefined;
  if (isNumber(value) && value.isNaN) return undefined;
  return capturedUnder(value, binderNames) ? undefined : value;
}

/**
 * Whether each call in `expr` is a call of a library operator. A dictionary
 * answers `false`: its values are not operands, and they are not walked. A
 * node that occurs more than once in the tree is walked once.
 */
function callsOnlyLibraryOperators(expr: Expression): boolean {
  const seen = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isDictionaryNode(e)) return false;
    if (!isFunction(e) || seen.has(e)) continue;
    seen.add(e);
    if (!isLibraryOperator(e)) return false;
    // A store-backed list holds numbers only, and reading its `ops` would box
    // every element.
    if (e._numericStore === undefined) for (const op of e.ops) pending.push(op);
  }
  return true;
}

/**
 * The element that the read `expr` selects (see `reduceStructuralIndex()`),
 * not evaluated, or `undefined` when `expr` is not a read that can be
 * projected.
 */
function structuralRead(
  expr: Expression,
  binderNames: ReadonlySet<string>
): Expression | undefined {
  if (!isFunction(expr)) return undefined;
  const element = selectedElement(expr, binderNames);
  if (element === undefined) return undefined;
  // An element read through a symbol was written in the scope of that
  // symbol's value: do not move it under a binder that would capture one of
  // its free symbols.
  if (binderNames.size > 0 && isSymbol(expr.op1)) {
    for (const free of freeSymbolNames(element))
      if (binderNames.has(free)) return undefined;
  }
  return element;
}

function selectedElement(
  expr: Expression & FunctionInterface,
  binderNames: ReadonlySet<string>
): Expression | undefined {
  const operator = expr.operator;
  if (
    operator !== 'At' &&
    operator !== 'Field' &&
    operator !== 'First' &&
    operator !== 'Last'
  )
    return undefined;
  // A function of the user with one of these names is not the accessor.
  if (!isLibraryOperator(expr)) return undefined;

  if (operator === 'First' || operator === 'Last') {
    if (expr.nops !== 1) return undefined;
    const items = positionalItems(containerLiteral(expr.op1, binderNames));
    if (items === undefined || items.length === 0) return undefined;
    return operator === 'First' ? items[0] : items[items.length - 1];
  }

  if (expr.nops !== 2) return undefined;
  const base = containerLiteral(expr.op1, binderNames);
  const index = expr.op2;

  if (isString(index)) {
    if (!isDictionaryNode(base)) return undefined;
    return base.get(index.string);
  }

  if (operator !== 'At' || !isNumber(index)) return undefined;
  const items = positionalItems(base);
  if (items === undefined) return undefined;
  // A complex index (`1 + 2i`) is not a valid list position: decline rather
  // than silently projecting on its real part.
  if (index.isComplex) return undefined;
  const k = index.re;
  if (!Number.isInteger(k) || k === 0) return undefined;

  const n = items.length;
  const i = k > 0 ? k : n + k + 1;
  if (i < 1 || i > n) return undefined;

  return items[i - 1];
}

/**
 * The literal `List`, `Tuple` or dictionary that `expr` is, or that the
 * symbol `expr` has as its value; `expr` itself otherwise. The value is read
 * through the binding of the occurrence and is not evaluated. A variable of
 * an enclosing binder (`binderNames`) is not read.
 */
function containerLiteral(
  expr: Expression,
  binderNames: ReadonlySet<string>
): Expression {
  if (!isSymbol(expr) || binderNames.has(expr.symbol)) return expr;
  const value = valueDefinitionOfOccurrence(expr)?.value;
  return value !== undefined &&
    (isDictionaryNode(value) || positionalItems(value) !== undefined)
    ? value
    : expr;
}

/**
 * The items of a literal `List` or `Tuple`; `undefined` for anything else,
 * also for a function of the user with one of these names.
 */
function positionalItems(
  expr: Expression
): ReadonlyArray<Expression> | undefined {
  return (isFunction(expr, 'List') || isFunction(expr, 'Tuple')) &&
    isLibraryOperator(expr)
    ? expr.ops
    : undefined;
}

/**
 * Heads that *produce* the expression a transformer is meant to rewrite, and
 * so must be reduced when they appear as a transformer's held operand.
 *
 * `Expand(ReplaceAll(e, x -> a + 1))` means "expand the substituted
 * expression", not "expand a `ReplaceAll` call". The transformers are `lazy`
 * and only take `.canonical` of their operand, so an unreduced producer head
 * reached `expand`/`factor`/`together`, which found no polynomial structure
 * and silently returned it unchanged.
 *
 * Deliberately a *different* set from `TRANSFORMER_HEADS`: that one is reduced
 * by the structural algorithms (`Solve`, `Integrate`, `Limit`), which must not
 * substitute assigned symbol values — `ReplaceAll`'s handler ends in
 * `.evaluate()` and does exactly that, which would replace the very unknown
 * being solved for. A transformer is asked to rewrite a concrete expression
 * and has no such constraint.
 */
const TRANSFORMER_OPERAND_HEADS = new Set([...TRANSFORMER_HEADS, 'ReplaceAll']);

/**
 * Reduce the held operand of an expression transformer (`Expand`, `Factor`,
 * `Together`, `Simplify`, …) so the transformer sees the expression the
 * operand denotes rather than the call that produces it.
 *
 * Applied recursively: a producer head is just as likely to appear *inside*
 * the operand as at its root (`Expand(ReplaceAll(f, …) - ReplaceAll(g, …))`).
 * Only the producer subexpressions are evaluated — every other node is left
 * structurally untouched, so no assigned symbol value is substituted anywhere
 * else in the operand.
 *
 * Applications of user-defined functions are inlined first, so a transformer
 * can see into `Simplify(g(a))`, and symbols bound to a value are resolved, so
 * it can see into `Simplify(v)`.
 *
 * Resolving bindings here is an *argument*-level operation: an operator
 * normally evaluates its arguments, and these transformers are `lazy` only to
 * protect the operand's structure from premature rewriting, not to keep its
 * values symbolic. `Simplify(v)` with `v := (x²-1)/(x-1)` therefore simplifies
 * `v`'s value rather than returning `v` unchanged.
 *
 * This does **not** make `simplify()` itself value-substituting: `.simplify()`
 * on an expression is still value-blind (`(a + 2).simplify()` is `a + 2` even
 * when `a := 5`). Only the operand handed to the operator is resolved.
 *
 * A call of a host operator with no symbol in its operands is replaced by its
 * value (`reduceHostCall()`), as a symbol bound to a value is: with `Out(2)`
 * whose handler gives `3x² − 2x − 4`, `Expand(x·Out(2))` expands
 * `x·(3x² − 2x − 4)`.
 *
 * An orthogonal polynomial of a literal degree is replaced by its polynomial
 * (`reduceOrthogonalPolynomialCall()`): `Expand(x·HermiteH(2, x))` expands
 * `x·(4x² − 2)`.
 *
 * A derivative, an integral or a limit is replaced by its closed form, when it
 * has one (`calculusCallValueUnder()`): `Expand(D((x² − 1)², x))` expands
 * `4x·(x² − 1)`.
 *
 * A call of a user function that is not inlined (a body of several statements)
 * is replaced by its value (`userCallValueUnder()`).
 *
 * The names of `protect` keep no value while the producers and the calls are
 * evaluated (`withValueShield()`): with `x := 5`,
 * `Factor(Expand((x + 1)^2), x)` is `(x + 1)^2`, not `36`. The same applies to
 * the variables of an operator that is evaluating this one as its operand
 * (`enclosingVariableNames()`): the `Expand` of `PolynomialDegree(Expand(h(1)), x)`
 * keeps the `x` that the body of `h` reads, also when it is not the `x` of the
 * caller.
 */
export function reduceTransformerOperand(
  expr: Expression,
  /** Symbol names that are NOT resolved even when they have a value: the
   * variable a polynomial operator is asked about (`PolynomialDegree(poly, x)`
   * with `x := 5` is a question about `x`, not about `5`). */
  protect: ReadonlySet<string> = EMPTY_NAME_SET
): Expression {
  const enclosing = enclosingVariableNames(expr.engine);
  if (enclosing.size > 0) protect = new Set([...protect, ...enclosing]);
  const resolved = reduceStructuralIndex(
    resolveBoundSymbols(
      inlineLambdaApplications(
        reduceParseHeads(canonicalValidOperandsOfInvalidTree(expr)),
        { n: MAX_LAMBDA_INLINE, variables: protect }
      ),
      protect
    )
  );
  if (protect.size === 0) return reduceProducerHeads(resolved, protect);
  return withValueShield(expr.engine, protect, () =>
    reduceProducerHeads(resolved, protect)
  );
}

/**
 * The names whose values an enclosing operator hides (`hiddenVariableNames()`),
 * without a name that the function, the block or the iteration being evaluated
 * binds itself: with `h(x) = PolynomialDegree(x·y + 1, y)`, the `x` of `h(0)` is
 * `0`, also in the operand of `CoefficientList(h(0) + x, x)`.
 */
export function enclosingVariableNames(ce: ComputeEngine): ReadonlySet<string> {
  const names = hiddenVariableNames(ce);
  for (const name of names) {
    const def = ce.lookupDefinition(name);
    // A variable with no value is the one of the operator (the index of an
    // integral): a hidden value reads as no value too.
    if (!isValueDef(def) || def.value.value === undefined) continue;
    if (isActivatedDefinition(def.value) || isBinderVariable(def.value))
      names.delete(name);
  }
  return names;
}

/**
 * Whether one of the `names` has a value that `withValueShield()` hides: a
 * value assigned by the user to a symbol that is not a constant, outside the
 * binders that enclose the current scope.
 */
export function hasShieldableValue(
  ce: ComputeEngine,
  names: Iterable<string>
): boolean {
  for (const name of names)
    if (assignedBindingOutsideBinders(ce, name) !== undefined) return true;
  return false;
}

const EMPTY_NAME_SET: ReadonlySet<string> = new Set<string>();

/** The operators of an invalid tree whose operands the arithmetic of the
 * transformers reads (`canonicalValidOperandsOfInvalidTree()`). None of them
 * has a scope of its own. */
const ARITHMETIC_TREE_OPERATORS: ReadonlySet<string> = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Divide',
  'Power',
  'Sqrt',
  'Root',
]);

/**
 * `expr`, with each valid operand of an invalid arithmetic node in its
 * canonical form.
 *
 * `.canonical` returns an invalid tree as it is, with every node raw, so the
 * operand of a lazy transformer (`Expand(2·(-2x + If(0 < x, Error("bad"),
 * 0)))`) holds valid subtrees that are not canonical (`-2x`), and the
 * arithmetic of the transformer asserts that a valid operand is canonical.
 * The invalid nodes stay raw: the arithmetic keeps each one as written
 * (`negateTerm()`). The walk goes down only through the operators of
 * `ARITHMETIC_TREE_OPERATORS`: an operand of another operator is not read by
 * the arithmetic, and a scoped operator canonicalizes its body in its own
 * scope.
 */
function canonicalValidOperandsOfInvalidTree(expr: Expression): Expression {
  if (
    expr.isCanonical ||
    expr.isStructural ||
    expr.isValid ||
    !isFunction(expr) ||
    !ARITHMETIC_TREE_OPERATORS.has(expr.operator)
  )
    return expr;
  let changed = false;
  const ops = expr.ops.map((op) => {
    const result = op.isValid
      ? op.canonical
      : canonicalValidOperandsOfInvalidTree(op);
    if (result !== op) changed = true;
    return result;
  });
  if (!changed) return expr;
  return expr.engine._fn(expr.operator, ops, { canonical: false });
}

/**
 * The numeric approximation of `result`, the value of a handler that rewrites
 * its operand exactly (`Expand`, `Simplify`), when `options` ask for one, and
 * `result` otherwise. A result that is the call itself, left unevaluated, is not
 * evaluated again.
 */
export function numericResult(
  result: Expression | undefined,
  options: Pick<EvaluateHandlerOptions, 'numericApproximation' | 'expression'>
): Expression | undefined {
  return needsNumericResult(result, options) ? result.N() : result;
}

/** Whether `numericResult()` approximates `result`. */
export function needsNumericResult(
  result: Expression | undefined,
  options: Pick<EvaluateHandlerOptions, 'numericApproximation' | 'expression'>
): result is Expression {
  return (
    result !== undefined &&
    options.numericApproximation === true &&
    !(isFunction(result) && result.operator === options.expression?.operator)
  );
}

/** The handler `evaluate`, with its value approximated under a numeric request
 * (`numericResult()`). */
export function withNumericResult(
  evaluate: (
    ops: ReadonlyArray<Expression>,
    options: EvaluateHandlerOptions
  ) => Expression | undefined
): typeof evaluate {
  return (ops, options) => numericResult(evaluate(ops, options), options);
}

/**
 * The refusal of an absent operand of an expression transformer (`Expand`,
 * `Factor`, `Together`, …), or `undefined` when the operand is present.
 *
 * The evaluation driver refuses an absent operand at a parameter declared
 * `value` (`refusesAbsentOperandAt`, `boxed-operator-definition.ts`), but a
 * transformer holds its operand, so the driver never sees its value. The
 * transformer calls this function on the operand it reduced
 * (`reduceTransformerOperand()`). The operand is absent when its static
 * type is `missing`: `Missing`, or an accessor out of range such as
 * `At(["a", "b"], 5)`. The answer is the error that the driver gives for
 * the same operand: `incompatible-type`, with the operator and the 1-based
 * position `index` of the operand in its trace.
 *
 * The operand is not evaluated. An operand that is absent only by its value,
 * not by its static type (`At(["a", "b"], Length(["a", "b"]) + 3)`), is not
 * refused, and the transformer returns it unchanged. A `NaN` from a list of
 * numbers is the numeric absence marker, which a `value` parameter reads as
 * data, and is not refused either.
 */
export function absentTransformerOperandError(
  operator: string,
  index: number,
  operand: Expression
): Expression | undefined {
  if (!operand.type.is('missing')) return undefined;
  return withErrorFrames(
    operand.engine.typeError('value', operand.type, operand),
    [{ operator, index }]
  );
}

/**
 * Resolve `expr` to a `List` if it denotes one — inlining a function
 * application (`F(x,y,z)` → its body) and following a symbol bound to a list
 * (`let g = […]`) — WITHOUT substituting any scalar values.
 *
 * For `JacobianMatrix` only an applied function can supply a stored list
 * this way. A bare data name is a literal formula.
 *
 * The symbol is read through the binding of its occurrence
 * (`valueDefinitionOfOccurrence()`), not by its name in the scope of the
 * caller: with `F := t ↦ g`, the `g` of `F(1)` is the `g` of the scope of
 * `F`, also when `JacobianMatrix(F(1), [u, v])` is evaluated in a function
 * with a parameter `g`.
 */
export function resolveToList(expr: Expression): Expression {
  const inlined = inlineLambdaApplications(expr);
  if (isFunction(inlined, 'List')) return inlined;
  if (isSymbol(inlined)) {
    const value = valueDefinitionOfOccurrence(inlined)?.value;
    if (value !== undefined && isFunction(value, 'List')) return value;
  }
  return inlined;
}

/**
 * Whether `expr` is a call of the library that stands for a derivative, an
 * integral or a limit: `D`, `Integrate`, `Limit`, or the application of `D(f)`,
 * `Integrate(f)` or `Derivative(f, 1)` (`f'(x)`).
 */
function isCalculusCall(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  if (expr.operator === 'Apply')
    return (
      ['Derivative', 'D', 'Integrate'].includes(expr.op1.operator) &&
      isLibraryOperator(expr.op1) &&
      isLibraryOperator(expr)
    );
  return (
    (expr.operator === 'D' ||
      expr.operator === 'Integrate' ||
      expr.operator === 'Limit') &&
    isLibraryOperator(expr)
  );
}

/**
 * The closed form of `expr` when it is a derivative, an integral or a limit
 * (`isCalculusCall()`); `undefined` for any other expression, when the
 * evaluation keeps the call, and when a variable of an enclosing binder
 * (`binderNames`) would capture a symbol of the closed form.
 *
 * `D`, `Integrate` and `Limit` give a formula in their variable, also when the
 * variable has a value: with `x := 5`, `D(x^3, x)` is `3x²`. The caller
 * resolves the symbols of that formula. `h'(x)` reads the value of `x`, so a
 * caller that must keep `x` shields it (`withValueShield()`).
 *
 * An integral, a limit or `h'(x)` that reads a variable of an enclosing binder
 * is not evaluated: outside the binder, the evaluation could read the value
 * of another symbol with the same name (`Limit` replaces a coefficient by its
 * value when it finds no closed form in the symbols). Neither is one that has
 * an effect, for example in a bound or in the point: the preparation of an
 * operand does not run an effect, as in `reduceHostCall()`.
 */
function calculusCallValueUnder(
  expr: Expression,
  binderNames: ReadonlySet<string>
): Expression | undefined {
  if (!isFunction(expr) || !isCalculusCall(expr)) return undefined;
  if (expr.operator !== 'D') {
    if (capturedUnder(expr, binderNames)) return undefined;
    // `isPure` is false for a call of a function that is not declared, which
    // has no effect to run: `h'(w(y))` has a closed form. The derivative of a
    // function does not run the effects of the function, so only the arguments
    // of `h'(x)` are tested.
    const evaluated = expr.operator === 'Apply' ? expr.ops.slice(1) : [expr];
    if (evaluated.some((op) => hasDefinedEffect(op))) return undefined;
  }
  const value = expr.evaluate();
  // With `h(x) = w(x)`, `h'(y)` is `w'(y)`, which is an `Apply` too.
  const isKept =
    expr.operator === 'Apply'
      ? value.isSame(expr)
      : value.operator === expr.operator;
  return isKept || capturedUnder(value, binderNames) ? undefined : value;
}

/**
 * The value of `expr` when it is a call of a user function that
 * `inlineLambdaApplications()` left in place (a body of several statements, a
 * recursive function); `undefined` for any other expression. With
 * `g(u) = { let a = u - 1; a*(u + 1) }`, `Expand(g(x))` expands
 * `(x - 1)·(x + 1)`.
 *
 * These calls stay as they are:
 * - a call with an effect or a random value: the preparation of an operand
 *   does not run an effect, as in `reduceHostCall()`;
 * - a call that reads a variable of an enclosing binder (`binderNames`):
 *   outside the binder, the variable has no value;
 * - a call that binds again a variable whose value is hidden: in a recursive
 *   `f(n, x)` that computes `Factor(f(n - 1, 2x), x)`, the inner `x` has the
 *   definition of the outer one, so its value `2x` would be hidden too;
 * - a call that computes the name of a symbol (`symbol(nm)`), when a value is
 *   hidden: the name can be the one of the variable of the operator;
 * - a call whose value is not valid, is a lazy collection, or is the call
 *   itself.
 *
 * The caller hides the values of the names of `protect` in its own scope. A
 * body can read another variable with one of these names, which denotes the
 * variable of the operator too (`docs/SCOPING-MODEL.md`, "The variable of a
 * formula"): its value is hidden here.
 */
function userCallValueUnder(
  expr: Expression,
  protect: ReadonlySet<string>,
  binderNames: ReadonlySet<string>
): Expression | undefined {
  if (!isFunction(expr) || !expr.isCanonical) return undefined;
  // `pick(2)(x)`, where `pick` returns a function, is `Apply(pick(2), x)`.
  const appliesUserFunction =
    isFunction(expr, 'Apply') &&
    isLibraryOperator(expr) &&
    (isFunction(expr.op1, 'Function') ||
      userFunctionLiteral(expr.op1) !== undefined);
  if (!appliesUserFunction && userFunctionLiteral(expr) === undefined)
    return undefined;
  if (capturedUnder(expr, binderNames)) return undefined;
  // `isPure` is false for a call of a function that is not declared, which has
  // no effect to run, as in `calculusCallValueUnder()`.
  if (hasDefinedEffect(expr)) return undefined;

  const visible = new Set<object>();
  if (protect.size > 0) {
    const mustStay = formulaReaches(
      expr,
      EMPTY_NAME_SET,
      (node) => {
        if (isSymbol(node)) {
          if (!protect.has(node.symbol)) return false;
          const def = valueDefinitionOfOccurrence(node);
          if (def?.value !== undefined && !def.isConstant) visible.add(def);
          return false;
        }
        if (isComputedNameCall(node)) return true;
        const bindings = node.localScope?.bindings;
        if (bindings === undefined) return false;
        return [...protect].some((name) => {
          const def = bindings.get(name);
          return isValueDef(def) && valueIsHidden(def.value);
        });
      },
      { unknown: true, skipProviders: true }
    );
    if (mustStay) return undefined;
  }
  const value =
    visible.size === 0
      ? expr.evaluate()
      : withHiddenValues([...visible], () =>
          expr.engine._withValueShieldKey(() => expr.evaluate())
        );
  // The elements of a lazy collection name the locals of the call.
  if (!value.isValid || value.isLazyCollection || value.isSame(expr))
    return undefined;
  return capturedUnder(value, binderNames) ? undefined : value;
}

/**
 * Evaluate each producer head of `expr` (`TRANSFORMER_OPERAND_HEADS`), each
 * closed-form call (`reduceClosedFormCall()`), each orthogonal polynomial of
 * a literal degree (`reduceOrthogonalPolynomialCall()`), each derivative,
 * integral and limit (`calculusCallValueUnder()`), each host call
 * (`reduceHostCall()`) and each call of a user function that was not inlined
 * (`userCallValueUnder()`). The symbols of the value of a calculus call or of a
 * host call are resolved as those of the operand are
 * (`resolveBoundSymbols()`), except the names of `protect`: with `x := 5`,
 * `Expand(x·Out(2))` reads the `x` of the value `3x² − 2x − 4` as `5` too. A
 * host call under a binder whose variable would capture a symbol of its value
 * stays as it is (`hostCallValueUnder()`).
 */
function reduceProducerHeads(
  expr: Expression,
  protect: ReadonlySet<string>,
  /** The variables of the binders of the original `expr` that enclose
   * `expr`, as in `resolveBoundSymbols()`. */
  binderNames: ReadonlySet<string> = EMPTY_NAME_SET
): Expression {
  // A quotation keeps its calls as written: no producer in it is evaluated
  // here. An `Evaluate` escape in it is not run here either.
  if (expr.operator === 'Hold' && isLibraryOperator(expr)) return expr;
  // The value of a producer can hold a symbol that it read from a value
  // (`Expand(p)` with `p := x²`): under a binder of `x`, the producer stays
  // as it is (`capturedUnder()`).
  if (TRANSFORMER_OPERAND_HEADS.has(expr.operator)) {
    const value = expr.evaluate();
    return capturedUnder(value, binderNames) ? expr : value;
  }
  const calculusValue = calculusCallValueUnder(expr, binderNames);
  if (calculusValue !== undefined)
    return resolveBoundSymbols(calculusValue, protect, new Set(), binderNames);
  const closedForm =
    reduceClosedFormCall(expr, binderNames) ??
    reduceOrthogonalPolynomialCall(expr, binderNames);
  if (closedForm !== undefined)
    return capturedUnder(closedForm, binderNames) ? expr : closedForm;
  const hostValue = hostCallValueUnder(expr, binderNames);
  if (hostValue !== undefined)
    return resolveBoundSymbols(hostValue, protect, new Set(), binderNames);
  const userValue = userCallValueUnder(expr, protect, binderNames);
  if (userValue !== undefined) return userValue;
  if (!isFunction(expr)) return expr;

  const ops = expr.ops;
  const reduced = mapOperandsUnderBinders(expr, binderNames, (op, names) =>
    reduceProducerHeads(op, protect, names)
  );
  if (reduced.every((op, i) => op === ops[i])) return expr;
  const rebuilt = rebuildCall(expr, reduced);
  // The value of a producer can be a list whose element is read: `g(x)[1]`.
  return structuralRead(rebuilt, binderNames) ?? rebuilt;
}

/**
 * The canonical expression that the LaTeX string `latex` denotes, not
 * evaluated, or `Nothing` when the string cannot be parsed. `Parse(s)`
 * evaluates this expression.
 */
export function parseLatexString(ce: ComputeEngine, latex: string): Expression {
  return ce.expr(parseLatex(latex) ?? 'Nothing');
}

/**
 * The expression that `Parse(s)` denotes in a held operand: the canonical
 * parsed expression, not evaluated. The evaluation of `Parse(s)` evaluates
 * the parsed expression, which would substitute the value of an unknown and
 * collapse an `Equal` to a boolean, so an operator that holds its operand
 * (`Solve`, `D`, `Integrate`, `Expand`, …) reads this form instead. The
 * operand `s` is evaluated when it is not a string literal (a symbol that
 * holds a string, `LatexString(…)`). When it does not give a string,
 * `Parse(s)` is returned unchanged.
 */
function parsedForm(expr: Expression): Expression {
  if (!isFunction(expr, 'Parse') || expr.nops !== 1) return expr;
  const s = isString(expr.op1) ? expr.op1 : expr.op1.evaluate();
  return isString(s) ? parseLatexString(expr.engine, s.string) : expr;
}

/**
 * Replace each `Parse(s)` in `expr` by the expression it denotes
 * (`parsedForm()`). Every other node is left as it is.
 */
export function reduceParseHeads(expr: Expression): Expression {
  if (isFunction(expr, 'Parse')) return parsedForm(expr);
  if (!isFunction(expr)) return expr;

  const ops = expr.ops;
  const reduced = ops.map(reduceParseHeads);
  if (reduced.every((op, i) => op === ops[i])) return expr;
  return rebuildCall(expr, reduced);
}

export function normalizedUnknownsForSolve(
  syms:
    | string
    | Iterable<string>
    | Expression
    | Iterable<Expression>
    | null
    | undefined
): string[] {
  if (syms === null || syms === undefined) return [];
  if (typeof syms === 'string') return [syms];
  if (isExpression(syms))
    return normalizedUnknownsForSolve(isSymbol(syms) ? syms.symbol : undefined);
  if (isIterable(syms)) {
    const result: string[] = [];
    for (const s of syms) {
      if (typeof s === 'string') result.push(s);
      else if (isExpression(s) && isSymbol(s)) result.push(s.symbol);
      else result.push('');
    }
    return result;
  }
  return [];
}

// The number-set tables live in a leaf module so that the fact index can read
// them without importing this file, which would close a dependency cycle.
export { domainToType } from './number-set-types.js';

function angleToRadians(x: Expression | undefined): Expression | undefined {
  if (!x) return x;
  const ce = x.engine;
  const angularUnit = ce.angularUnit;
  if (angularUnit === 'rad') return x;

  if (angularUnit === 'deg') x = x.mul(ce.Pi).div(180);
  if (angularUnit === 'grad') x = x.mul(ce.Pi).div(200);
  if (angularUnit === 'turn') x = x.mul(ce.Pi).mul(2);
  return x;
}

/**
 * Return the angle in the range [0, 2π) that is equivalent to the given angle.
 *
 * @param x
 * @returns
 */
export function canonicalAngle(
  x: Expression | undefined
): Expression | undefined {
  if (!x) return x;
  const theta = angleToRadians(x);
  if (!theta) return undefined;

  // A symbolic angle always takes this early return, so numericizing it first
  // is pure waste — and on a deep tree of user-function applications the walk
  // is exponential in the nesting depth. Ask the cheap question first.
  if (theta.unknowns.length > 0) return theta;
  if (theta.N().im !== 0) return theta;

  const ce = theta.engine;

  // Get k, t such that theta = k * π + t
  const [k, t] = getPiTerm(theta);

  if (k.isZero) return ce.number(t);

  // The multiple of π is reduced modulo 2 EXACTLY when it is an exact
  // rational, with the sign of `k` kept as `%` keeps it: converting it to a
  // float first rounded it before its product with π, a second rounding
  // that left `sin(30)` in degree mode (the angle `(1/6)·π`) at 21 digits
  // as `0.500…001` where `sin(π/6)` is `0.5`. A radical multiple (`√2·π`)
  // has no exact reduction and takes the float route below.
  let k2: NumericValue;
  if (k instanceof ExactNumericValue && !k.isComplex && k.radical === 1) {
    const half = k.div(2, ce.precision);
    // The sign is read from the exact value: the double of a rational whose
    // denominator overflows (`−1/10³¹⁰`) is `−0`, which is not negative.
    const whole = k.sgn() === -1 ? half.ceil() : half.floor();
    k2 = k.sub(whole.mul(2, ce.precision), ce.precision);
  } else {
    const bigK = k.bignumReAt(ce.precision);
    k2 = ce._numericValue(bigK ? bigK.mod(2) : k.re % 2);
  }
  const piMulK2N = ce.Pi.mul(k2).N();
  return ce.number(t.add(numericValue(piMulK2N) ?? 0, ce.precision));
}

/**
 * Return a multiple of the imaginary unit, e.g.
 * - 'ImaginaryUnit'  -> 1
 * - ['Negate', 'ImaginaryUnit']  -> -1
 * - ['Negate', ['Multiply', 3, 'ImaginaryUnit']] -> -3
 * - ['Multiply', 5, 'ImaginaryUnit'] -> 5
 * - ['Multiply', 'ImaginaryUnit', 5] -> 5
 * - ['Divide', 'ImaginaryUnit', 2] -> 0.5
 *
 */
export function getImaginaryFactor(
  expr: number | Expression
): Expression | undefined {
  if (typeof expr === 'number') return undefined;
  const ce = expr.engine;
  if (isLibraryConstant(expr, 'ImaginaryUnit')) return ce.One;

  // The structure is read first, and the numeric value of the expression
  // only at the end: an exact factor (`π/3` in `e^{iπ/3}`) stays exact, and
  // the numeric value of `iπ/3` would give the float `1.047…`.
  if (isNumber(expr))
    return isRealPartZero(expr.numericValue) ? imaginaryPart(expr) : undefined;

  if (isFunction(expr, 'Negate')) return getImaginaryFactor(expr.op1)?.neg();

  if (isFunction(expr, 'Complex')) {
    if (
      isNumber(expr.op1) &&
      expr.op1.isSame(0) &&
      isNumber(expr.op2) &&
      !expr.op2.isComplex &&
      !isNaN(expr.op2.re)
    )
      return ce.number(expr.op2.re);
    return undefined;
  }

  // A product with exactly one imaginary factor (`i`, or a literal `bi`) and
  // only real factors otherwise: `0.5·i·π` has the factor `0.5·π`. Any
  // number of operands, so that `e^{iπ·0.5}` keeps the exact angle.
  if (isFunction(expr, 'Multiply')) {
    let imaginary: Expression | undefined;
    const rest: Expression[] = [];
    for (const op of expr.ops) {
      const im = isLibraryConstant(op, 'ImaginaryUnit')
        ? ce.One
        : isNumber(op) && isRealPartZero(op.numericValue) && op.isComplex
          ? imaginaryPart(op)
          : undefined;
      if (im !== undefined) {
        if (imaginary !== undefined) return undefined;
        imaginary = im;
      } else if (op.type.matches('real')) rest.push(op);
      else return undefined;
    }
    if (imaginary !== undefined)
      return rest.length === 0
        ? imaginary
        : ce.function('Multiply', [imaginary, ...rest]);
  }

  if (isFunction(expr, 'Divide')) {
    const denom = expr.op2;
    if (denom.isSame(0)) return undefined;
    const factor = getImaginaryFactor(expr.op1);
    if (factor !== undefined) return factor.div(denom);
  }

  if (expr.re === 0) return ce.number(expr.im!);

  return undefined;
}

/** The imaginary part of the number literal `x`: exact (`1/3` for `i/3`)
 * when `x` is exact, else a machine number. */
function imaginaryPart(x: Expression): Expression {
  const ce = x.engine;
  if (isNumber(x) && x.isExact) {
    const json = x.json;
    if (Array.isArray(json) && json[0] === 'Complex') return ce.box(json[2]);
  }
  // An inexact imaginary part held as a big decimal keeps its digits: the
  // double `im` of `1152921504606846977.5` is `1152921504606846976`, which
  // loses the parity of the half-turns in `e^{1152921504606846977.5·iπ}`.
  const nv = isNumber(x) ? x.numericValue : undefined;
  const big = typeof nv === 'object' ? nv.bignumImAt(ce.precision) : undefined;
  if (big !== undefined) return ce.number(ce._numericValue(big));
  // The imaginary part of a float is a float, even when its value is an
  // integer: the imaginary part of the real float `0.0` is the float `0`,
  // and `e^{0.0}` is then the float `1`. `ce.number(0)` would be the exact 0.
  if (isNumber(x) && !x.isExact)
    return ce.number(ce._inexactNumericValue(x.im));
  return ce.number(x.im);
}

/**
 * `true` if expr is a number with imaginary part 1 and real part 0, or a symbol with a definition
 * matching this. Does not bind expr if a symbol.
 *
 * @export
 * @param expr
 * @returns
 */
export function isImaginaryUnit(expr: Expression): boolean {
  const { engine } = expr;
  // Shortcut: boxed engine imaginary unit
  if (expr === engine.I) return true;

  if (isNumber(expr)) return isImaginaryUnitValue(expr.numericValue);

  // A symbol IS the imaginary unit when its assigned value resolves to the
  // number i — an EXPLICIT dereference (`.isSame()` is strictly syntactic and
  // never follows a binding), kept so a non-default definition of the
  // imaginary unit still qualifies. Cycle-guarded with a visited-name set
  // (rather than depth-capped) so a valid, merely-long acyclic alias chain
  // is not mistaken for a cycle.
  if (isSymbol(expr)) {
    const visited = new Set<string>([expr.symbol]);
    let v: Expression | undefined = expr.canonical.value;
    while (v !== undefined) {
      if (isNumber(v)) return isImaginaryUnitValue(v.numericValue);
      if (!isSymbol(v)) return false;
      if (visited.has(v.symbol)) return false;
      visited.add(v.symbol);
      v = v.value;
    }
    return false;
  }

  // function/string/...
  return false;
}

/*
 * Return k and t such that expr = k * pi + t.
 * If no pi factor is found, or k or t are not numeric values, return [0, 0].
 */
export function getPiTerm(
  expr: Expression
): [k: NumericValue, t: NumericValue] {
  const ce = expr.engine;
  // A user binding of the name `Pi` (`ce.declare('Pi', { value: 3 })`) is
  // not π (`isShadowedSymbol()`).
  if (isSymbol(expr, 'Pi') && !isShadowedSymbol(expr))
    return [ce._numericValue(1), ce._numericValue(0)];

  if (isFunction(expr, 'Negate')) {
    const [k, t] = getPiTerm(expr.ops[0]);
    return [k.neg(), t.neg()];
  }

  if (isFunction(expr, 'Add') && expr.nops === 2) {
    const [k1, t1] = getPiTerm(expr.op1);
    const [k2, t2] = getPiTerm(expr.op2);
    return [k1.add(k2, ce.precision), t1.add(t2, ce.precision)];
  }

  if (isFunction(expr, 'Multiply') && expr.nops === 2) {
    if (isNumber(expr.op1)) {
      const [k, t] = getPiTerm(expr.op2);
      const n = expr.op1.numericValue;
      return [k.mul(n, ce.precision), t.mul(n, ce.precision)];
    }
    if (isNumber(expr.op2)) {
      const [k, t] = getPiTerm(expr.op1);
      const n = expr.op2.numericValue;
      return [k.mul(n, ce.precision), t.mul(n, ce.precision)];
    }
  }

  if (isFunction(expr, 'Divide')) {
    if (isNumber(expr.op2)) {
      const [k1, t1] = getPiTerm(expr.op1);
      const d = expr.op2.numericValue;
      return [k1.div(d, ce.precision), t1.div(d, ce.precision)];
    }
  }

  // No π factor: the whole expression is the `t` term, and it only has one if
  // it numericizes. Gate on `.unknowns` first — `.N()` cannot yield a literal
  // while free variables remain, and the discarded walk is exponential over
  // nested applications. This is `numberLiteralOf()` (`./numerics.ts`) spelled
  // out, because `numerics` imports this module and may not be imported back.
  if (expr.unknowns.length > 0)
    return [ce._numericValue(0), ce._numericValue(0)];

  const nVal = expr.N();
  return [ce._numericValue(0), ce._numericValue(numericValue(nVal) ?? 0)];
}

// The predicate is `OperatorDefinition`, not `Partial<OperatorDefinition>`:
// every member of `OperatorDefinition` is already optional, so `Partial` adds
// nothing.
export function isValidOperatorDef(def: unknown): def is OperatorDefinition {
  if (!isRecord(def)) return false;
  if (isExpression(def)) return false;
  if ('signature' in def || 'complexity' in def) {
    if ('constant' in def) {
      throw new Error(
        'Operator definition cannot have a `constant` field and value definition cannot have a `signature` field.'
      );
    }
  }
  if (
    !('evaluate' in def) &&
    !('signature' in def) &&
    !('sgn' in def) &&
    !('complexity' in def) &&
    !('canonical' in def)
  )
    return false;

  if (
    'type' in def &&
    def.type !== undefined &&
    typeof def.type !== 'function'
  ) {
    throw new Error(
      'The `type` field of an operator definition should be a function'
    );
  }
  if ('sgn' in def && def.sgn !== undefined && typeof def.sgn !== 'function') {
    throw new Error(
      'The `sgn` field of an operator definition should be a function'
    );
  }
  return true;
}

export function isValidValueDef(def: unknown): def is Partial<ValueDefinition> {
  if (!isRecord(def)) return false;

  if (isExpression(def)) return false;

  if (
    'value' in def ||
    'constant' in def ||
    'inferred' in def ||
    'subscriptEvaluate' in def
  ) {
    // If the `type` field is a function, it's an operator definition
    if ('type' in def && typeof def.type === 'function') return false;

    if ('signature' in def) {
      throw new Error(
        'Value definition cannot have a `signature` field. Use a `type` field instead.'
      );
    }

    if ('sgn' in def) {
      throw new Error(
        'Value definition cannot have a `sgn` field. Use a `flags.sgn` field instead.'
      );
    }

    return true;
  }

  if (
    'type' in def &&
    def.type !== undefined &&
    typeof def.type !== 'function'
  ) {
    return true;
  }

  if ('description' in def) {
    // A def that carries operator-shaped fields (e.g. a spread of an existing
    // boxed operator definition, `{ ...ce.lookupDefinition('At').operator }`)
    // is not a value definition — let the operator classifier claim it rather
    // than throwing on the missing `type`/`value` field. A bare
    // `{ description }` (no operator-shaped fields) still gets the helpful error.
    if (
      'evaluate' in def ||
      'signature' in def ||
      'canonical' in def ||
      'complexity' in def ||
      ('type' in def && typeof (def as { type: unknown }).type === 'function')
    )
      return false;
    throw new Error('Definitions should have a `type` or `value` field.');
  }

  return false;
}

// `isValueDef` lives in `definition-guards.ts` (a leaf module — see there);
// re-exported here so every existing import site is unchanged.
export {
  isValueDef,
  isOperatorDef,
  isDefinedOperator,
} from './definition-guards.js';

/**
 * The operator definition that `name` resolves to in the current scope, or
 * `undefined` if `name` is not an operator.
 *
 * A custom `canonical` handler that validates its own operands must read the
 * signature (`.signature.type`) and the positions where an absent operand is
 * stripped (`.stripsMissingAt(i)`) from this definition, not from a copy in
 * the handler. A host can redeclare the operator with a wider signature and
 * keep the handler (`ce.declare(name, { ...def, signature: '...' })`); a copy
 * would then still refuse the operands the new signature admits.
 */
export function declaredOperator(ce: ComputeEngine, name: string) {
  const def = ce.lookupDefinition(name);
  return def !== undefined && 'operator' in def ? def.operator : undefined;
}

/**
 * Whether `expr` contains a free symbol that carries a USER-ASSIGNED value: a
 * NON-constant symbol with a value (`x` after `assign('x', 5)`), as opposed to
 * a built-in constant (`Pi`, `ExponentialE`).
 *
 * This is the value-blindness gate for `simplify()`'s numeric folds. A
 * subexpression with no free *unknowns* still must NOT be folded to a number
 * when its "constant-ness" comes only from substituting an assigned value:
 * `9 - w²` with `w := 5` must stay symbolic, not become `-72`. `.simplify()`
 * does not resolve assigned values — that is `.evaluate()`'s job. A genuine
 * constant is exempt: folding it is governed by the exactness contract, so
 * `ln(e) -> 1` and `√(1+2) -> √3` still reduce.
 *
 * Reads `def.value.isConstant` (the constness marker on the value definition),
 * so no boxed symbol is allocated per check.
 *
 * The name is first looked up in the current scope. When that finds an
 * assigned variable, the symbols of `expr` with this name are also examined:
 * if each one is bound to a constant definition, the name is not an assigned
 * variable of `expr`. Example: after `ce.declare('Pi', { value: 3 })`, the
 * name `Pi` finds the user variable, but `ce.Pi` is still bound to the
 * library constant π. So `ce.Pi.mul(0)` is `0`, and is not held as the
 * product `0·Pi`, whose MathJSON would box again with the user value.
 *
 * A variable whose value is hidden (`withValueShield()`) is counted:
 * `simplify()` hides the values, and its folds must still find the variables.
 */
export function hasAssignedVariable(expr: Expression): boolean {
  const ce = expr.engine;
  for (const name of expr.symbols) {
    if (isAssignedVariableName(ce, name) && !isBoundToConstant(expr, name))
      return true;
  }
  return false;
}

/**
 * Whether a product of 0 and `expr` keeps `expr` because of a variable with an
 * assigned value: the variable can hold `NaN` or an infinity when the product
 * is evaluated.
 *
 * This is {@link hasAssignedVariable} without the variables whose value is a
 * hidden number (`withValueShield()`). Such a variable is a symbol with no
 * value, and `0·x` is `0` for a symbol with no value: the derivative of
 * `0·sin(r)` with respect to `r` is `0`, not `0·cos(r)`, also when the program
 * gives `r` a value. It is counted while a limit is taken (`withZeroProductsKept()`).
 */
export function zeroProductReadsVariable(expr: Expression): boolean {
  if (keepsZeroProducts()) return hasAssignedVariable(expr);
  const ce = expr.engine;
  for (const name of expr.symbols) {
    if (
      isAssignedVariableName(ce, name) &&
      !isHiddenNumber(ce, name) &&
      !isBoundToConstant(expr, name)
    )
      return true;
  }
  return false;
}

/**
 * True when each symbol named `name` in `expr` is bound to a constant
 * definition (the library constant `Pi` of `ce.Pi`). A symbol that is not
 * bound, or is bound to a definition that is not constant, makes it false.
 * The walk goes through the same operands as `expr.symbols`.
 */
function isBoundToConstant(
  expr: Expression,
  name: string,
  visited: Set<Expression> = new Set()
): boolean {
  if (isSymbol(expr))
    return expr.symbol !== name || expr.valueDefinition?.isConstant === true;
  if (!isFunction(expr) || visited.has(expr)) return true;
  visited.add(expr);
  if (expr._numericStore !== undefined) return true;
  return expr.ops.every((op) => isBoundToConstant(op, name, visited));
}

/**
 * The names of the free symbols in `expr` that carry a USER-ASSIGNED value (the
 * same predicate as `hasAssignedVariable`, but returning every matching name).
 * Used by the value-blind `simplify()` seam to shadow-declare these symbols as
 * valueless so their sign/parity fall back to type + assumptions.
 */
export function assignedVariableNames(expr: Expression): string[] {
  const ce = expr.engine;
  const names: string[] = [];
  for (const name of expr.symbols) {
    if (isAssignedVariableName(ce, name)) names.push(name);
  }
  return names;
}

/** True when a value shield hides the value of the variable `name` of the
 * current scope, and the type of the variable is a number that can be finite.
 * With another type, a product of 0 and the variable is not the number 0: it is
 * a tuple, a quantity, an error, or `NaN` for the type `infinity`. */
function isHiddenNumber(ce: Expression['engine'], name: string): boolean {
  const def = ce.lookupDefinition(name);
  if (!isValueDef(def) || !valueIsHidden(def.value)) return false;
  const type = def.value.type;
  return type.matches('number') && !type.isDisjointFrom('complex');
}

function isAssignedVariableName(
  ce: Expression['engine'],
  name: string
): boolean {
  const def = ce.lookupDefinition(name);
  if (!isValueDef(def) || def.value.isConstant) return false;
  // A value that a value shield hides (`withHiddenValues()`) is still an
  // assigned value.
  const value = def.value.value ?? def.value.storedValue;
  return value !== undefined && value !== null;
}

/**
 * Run `fn` with a `WithRandomSeed` frame seeded by `seed` installed as the
 * innermost frame: for the duration of the call, every `ce._random()` draw is
 * the counter-based `hash(seed, n)` of that frame (§2 of
 * `docs/RANDOMNESS-MODEL.md`).
 *
 * Scoping is DYNAMIC — the frame is active through user-function calls, not
 * just lexically inside `fn` — and frames NEST with the innermost winning.
 * Counters are per-frame, so a nested frame cannot perturb its parent's
 * subsequent draws.
 *
 * The frame is restored in a `finally`: a body that throws must not leak its
 * frame into everything evaluated afterwards.
 *
 * SYNCHRONOUS CALLBACKS ONLY — do not pass an async function. The frame is
 * restored when `fn` RETURNS, not when its result settles, so an async body
 * would resume after the `finally` has already popped the frame: its draws
 * would escape the frame (live, unseeded) while any evaluation interleaved
 * before it would run *inside* the frame. This is the same hazard as the
 * engine's async-eval scope lifetime (ARCHITECTURE.md; an async evaluation
 * holds its scope across the await), and it is why both call sites are sync.
 *
 * Throws if `seed` is not a finite real (callers translate that into a
 * structured error — see `foldSeed`).
 */
export function withRandomSeedFrame<T>(
  ce: ComputeEngine,
  seed: number | string,
  fn: () => T
): T {
  return withSeedFrame(
    seed,
    () => ce._randomFrame,
    (frame) => {
      ce._randomFrame = frame;
    },
    fn
  );
}

/**
 * Run `fn`, and if it BAILS, roll the ambient frame's draw counter back to
 * where it was before the call.
 *
 * The draw-consumption contract (`docs/RANDOMNESS-MODEL.md` §5) promises that
 * an operation which returns an error or stays symbolic consumes **zero**
 * draws. Most of the family gets that for free — validation completes before
 * the first draw — but a few paths can only discover failure AFTER drawing:
 * a lazy view that shrinks between the count and the access makes `at()` (or
 * the position pick) return `undefined`, and the operator then returns
 * `undefined` with the counter already advanced, shifting every later draw in
 * the frame.
 *
 * A bail is: `undefined` (stay symbolic), an `Error` expression, or a throw.
 * Anything else is a success and keeps whatever the body consumed.
 *
 * Inert (a direct call) when no frame is active: an unframed draw consumes no
 * counter, so there is nothing to roll back.
 *
 * SYNCHRONOUS CALLBACKS ONLY, for the same reason as `withRandomSeedFrame`.
 */
export function withDrawRollback<T>(ce: ComputeEngine, fn: () => T): T {
  const frame = ce._randomFrame;
  if (frame === undefined) return fn();
  // Capture the object, not just `ce._randomFrame`: a nested frame installed
  // by `fn` restores this same object on the way out, and it is THIS frame's
  // counter that must be rolled back.
  const next = frame.next;
  let result: T;
  try {
    result = fn();
  } catch (e) {
    frame.next = next;
    throw e;
  }
  if (
    result === undefined ||
    isFunction(result as unknown as Expression, 'Error')
  )
    frame.next = next;
  return result;
}

/** References omit constants. User constants still denote written names in
 * a formula. Bound indices must not mask a same-named capture of a callee. */
export function formulaSymbols(body: Expression): string[] {
  const names = [...body.references];
  for (const name of body.symbols) {
    const def = body.engine.lookupDefinition(name);
    if (isValueDef(def) && def.value.isConstant) names.push(name);
  }
  return names;
}

/**
 * Run `fn` with each name in `names` shielded from its assigned value: for the
 * duration of the call, a read of the value of the definition that the name
 * has finds none (`withHiddenValues()`); nothing is written on the
 * definition, and its declared type and the assumptions in scope are kept.
 *
 * This is the shared mechanism behind the binder convention (ARCHITECTURE.md,
 * "Bound variables, free symbols, and assigned values"): a variable a binder
 * owns (`Solve`/`Integrate`/`Limit`/`D`/`Sum`/…) is a pure symbol, so a
 * same-named global assignment must not leak into the operation OR its result.
 *
 * The definition of a name is the first binding up the current scope chain
 * that is not the valueless variable of an enclosing binder: inside the
 * handler of `Integrate`, the binding of the integration variable is the
 * binder's own, and an occurrence that the binder does not own (a function
 * literal's parameter read outside a call, a free name of a function body)
 * reads the next binding outward. A name is shielded when that definition
 * carries a user-assigned, non-constant value. A valueless name, or a
 * built-in constant, is not shielded (a constant must not be stripped). When
 * no name is shielded, `fn` runs directly, so the common case (no
 * contradictory assignment) has no overhead and cannot change behavior.
 *
 * `fn` runs under a cache key of its own (`ce._withValueShieldKey`): a sign
 * or a type derived inside the shield is blind to the hidden value, and is
 * not served after it, nor an answer derived from the value inside it.
 */
export function withValueShield<T>(
  ce: ComputeEngine,
  names: Iterable<string>,
  fn: () => T,
  mode?: ShieldMode,
  // Definitions to hide too, such as one that the name of a parameter or of a
  // local of the current scope hides from the search by name.
  definitions: Iterable<object> = []
): T {
  const found = new Set<object>(definitions);
  for (const name of new Set(names)) {
    const def = assignedBindingOutsideBinders(
      ce,
      name,
      mode === 'held' || mode === 'ended' ? undefined : mode
    );
    if (def !== undefined && 'value' in def) found.add(def.value);
  }
  if (found.size === 0) return fn();
  return withHiddenValues([...found], () => ce._withValueShieldKey(fn), mode);
}

/**
 * The values of the coefficients `names` of `formula`:
 *
 * - `definitions`: the definitions of the coefficients that have a value;
 * - `valued`: `formula` with each value in place of its coefficient, when there
 *   is a value and each one is a number literal, and `undefined` otherwise.
 *
 * A binder that computes a formula with these definitions hidden
 * (`withValueShield()`) can compute `valued` when the formula has no closed form
 * in the symbols.
 *
 * Each symbol is read through the binding of its occurrence
 * (`valueDefinitionOfOccurrence()`), not by its name in the current scope: with
 * `g(p) = { let k = 3; limit(p, t, 1) }`, the `k` of `g(k*t)` is the name of the
 * caller, and it has no value. A name that is not a symbol of `formula` (one
 * that the body of a called function reads) is read in the current scope.
 */
export function coefficientValues(
  formula: Expression,
  names: Iterable<string>
): {
  definitions: ReadonlySet<object>;
  valued: Expression | undefined;
} {
  const ce = formula.engine;
  const coefficients = new Set(names);
  const definitions = new Set<object>();
  if (coefficients.size === 0) return { definitions, valued: undefined };

  let allNumbers = true;
  // The value to put in place of a coefficient with the definition `def`.
  const read = (
    def: BoxedValueDefinition,
    valueOf: () => Expression | undefined
  ): Expression | undefined => {
    // A constant with a value provider is computed at the current precision:
    // it is not a coefficient with a value of its own.
    const value = def._hasValueProvider ? undefined : valueOf();
    if (!def._hasValueProvider) {
      if (value === undefined || value === null) return undefined;
      if (
        isFunction(value, 'Function') ||
        (isSymbol(value) && value.type.matches('function'))
      )
        return undefined;
    }
    definitions.add(def);
    if (value !== undefined && isNumber(value)) return value;
    allNumbers = false;
    return undefined;
  };

  const readSymbol = (
    symbol: Expression & { symbol: string }
  ): Expression | undefined => {
    const def = valueDefinitionOfOccurrence(symbol);
    if (def === undefined) return undefined;
    if (def.isConstant && isSystemConstant(symbol, def)) return undefined;
    return read(def, () => (symbol.isCanonical ? symbol.value : def.value));
  };

  // The value of each name, `undefined` for a name with no value.
  const values = new Map<string, Expression | undefined>();
  // The names whose occurrences do not all have the same value.
  const mixed = new Set<string>();
  const note = (name: string, value: Expression | undefined): void => {
    if (!values.has(name)) values.set(name, value);
    else {
      const other = values.get(name);
      if (value !== other && !(value && other?.isSame(value))) mixed.add(name);
    }
  };
  const replaced = rewriteWithBinders(
    formula,
    (symbol, shadowed) => {
      const name = symbol.symbol;
      if (!coefficients.has(name) || shadowed?.has(name)) return symbol;
      const value = readSymbol(symbol);
      note(name, value);
      return value ?? symbol;
    },
    undefined,
    false,
    undefined,
    undefined,
    // The variable of a `D`, a `Series` or an indefinite `Integrate`: the value
    // of the node is a function of the variable of that name around the node.
    (node, shadowed) => {
      const home = node.localScope?.parent;
      for (const name of (home && pointVariableNames(node)) ?? []) {
        if (!coefficients.has(name) || shadowed?.has(name)) continue;
        const def = pointDefinition(home!, name);
        if (def === undefined || !('value' in def)) continue;
        // `read()` does not request the value of a value provider.
        if (def._hasValueProvider || def.value !== undefined)
          note(
            name,
            read(def, () => def.value)
          );
      }
      return undefined;
    }
  );
  for (const name of coefficients) {
    if (values.has(name)) continue;
    const def = assignedBindingOutsideBinders(ce, name, 'formula');
    if (isValueDef(def))
      values.set(
        name,
        read(def.value, () => def.value.value)
      );
  }
  if (definitions.size === 0 || !allNumbers)
    return { definitions, valued: undefined };

  // `subs()` also takes the value of a `D`, a `Series` or an indefinite
  // `Integrate` in a coefficient at the value of the coefficient.
  const sameValue: Record<string, Expression> = {};
  for (const [name, value] of values)
    if (value !== undefined && !mixed.has(name)) sameValue[name] = value;
  return {
    definitions,
    valued: (mixed.size > 0 ? replaced : formula).subs(sameValue),
  };
}

/** The first binding of `name` up the current scope chain that is not the
 * valueless variable of a binder, when it holds a user-assigned, non-constant
 * value; otherwise `undefined`. */
function assignedBindingOutsideBinders(
  ce: ComputeEngine,
  name: string,
  mode?: ShieldMode
): BoxedDefinition | undefined {
  for (let s: Scope | null = ce.context.lexicalScope; s; s = s.parent) {
    const found = s.bindings.get(name);
    if (found === undefined) continue;
    if (!('value' in found)) return undefined;
    // A constant provider can run after a precision change. Deciding
    // whether to hide it must not itself request a fresh value.
    if (found.value.isConstant && found.value._hasValueProvider)
      return mode !== undefined && s !== ce.contextStack[0]?.lexicalScope
        ? found
        : undefined;
    const value = found.value.value;
    if (
      mode !== undefined &&
      (isFunction(value, 'Function') ||
        (isSymbol(value) && value.type.matches('function')))
    )
      return undefined;
    if (value !== undefined && value !== null)
      return found.value.isConstant === true &&
        (mode === undefined || s === ce.contextStack[0]?.lexicalScope)
        ? undefined
        : found;
    if (binderBindingOf(ce, name, s) === undefined) return undefined;
  }
  return undefined;
}

/**
 * Re-bind the free symbols of an escaping result away from a scope that is
 * being discarded.
 *
 * A temporary scope (the value shield, a call frame) shadow-declares a name so
 * the work inside sees a pure symbol. The RESULT then escapes still pointing
 * at that shadow binding — which is dead the moment the scope pops. That was
 * invisible while symbols compared by name; with binding-aware equality it
 * makes the result compare unequal to the same expression written outside
 * (`HoldValues(Simplify(Abs(w)))` vs `w`). It is a latent defect either way:
 * an expression must not reference a discarded binding.
 *
 * Only occurrences bound BY `scope` are re-bound; a symbol referring to any
 * other scope is left exactly as it is — that is what keeps a stored value's
 * free symbols from being captured. Occurrences bound by a binder INSIDE
 * `expr` (a returned lambda's own parameters) are skipped too: they are
 * self-contained and re-binding them would corrupt the closure.
 *
 * MUST be called after the scope has been popped, so `ce.symbol()` resolves
 * against the enclosing scope.
 */
export function rebindEscaping(
  expr: Expression,
  scope: Scope,
  outerSymbol: (name: string) => Expression = (name) => expr.engine.symbol(name)
): Expression {
  if (scope.bindings.size === 0) return expr;
  return rewriteWithBinders(expr, (sym) => {
    const name = sym.symbol;
    const def = sym.valueDefinition;
    if (def === undefined) return sym;
    const binding = scope.bindings.get(name);
    // Only a symbol pointing at THIS scope's binding is re-bound. The parameter
    // of a closure inside `expr` has a definition of its own. The scope of its
    // body can also hold the binding of `scope`, which hides nothing: the `t` of
    // `(u => D(u^2*t, u))(5)` in an integral over `t` is the `t` of the integral.
    if (binding === undefined || !isValueDef(binding) || binding.value !== def)
      return sym;
    return outerSymbol(name);
  });
}

/**
 * The symbol `name` in the scope around the node whose activation is
 * `activation`. Must be called in that scope.
 *
 * In the body of a function with a `bind` parameter, a name of the caller can
 * be the variable of the call (`callVariablesScope()`). It is the one around a
 * node of the body only when the node binds the `bind` parameter, which its
 * static scope tells. With `hold h(e, bind v) = D(x^2, x) + D(e, v)`, the
 * value of `h(x^3, x)` in a function with a parameter `x` holds the `x` of the
 * scope of `h` in the first term, and the parameter in the second.
 *
 * In a stored lazy collection, it is the symbol that the variable held at the
 * assignment (`savedVariablesScope()`).
 */
export function symbolAround(
  ce: ComputeEngine,
  activation: Scope,
  name: string
): Expression {
  const scopeOfName = (from: Scope | null | undefined): Scope | undefined => {
    let s = from;
    while (s && !s.bindings.has(name)) s = s.parent;
    return s ?? undefined;
  };
  const template = scopeActivationTemplate(activation);
  if (template === undefined) return ce.symbol(name);
  const isBinderVariableIn = (scope: Scope | undefined): scope is Scope => {
    const binding = scope?.bindings.get(name);
    return isValueDef(binding) && isBinderVariable(binding.value);
  };
  const saved = savedVariable(template.parent, name);
  if (saved !== undefined) return saved;
  const written = scopeOfName(template.parent);
  let around = scopeOfName(ce.context.lexicalScope);
  // A binder that is being evaluated around the node: `D(D(e, v), v)`.
  const inBinder = isBinderVariableIn(around) && !isCallVariablesScope(around);
  if (inBinder) return ce.symbol(name);
  if (isBinderVariableIn(written))
    return ce._bindingSymbol(name, written) ?? ce.symbol(name);
  if (around === undefined || !isCallVariablesScope(around))
    return ce.symbol(name);
  let outside: Scope | null | undefined = around;
  while (around !== undefined && isCallVariablesScope(around)) {
    outside = around.parent;
    around = scopeOfName(outside);
  }
  return ce._inScope(outside ?? undefined, () => ce.symbol(name));
}

/**
 * Re-bind a result escaping the scope that is currently on top of the eval
 * stack — the evaluate-time counterpart of {@link rebindEscaping}.
 *
 * A binder (whose `operands` handler names its binding sites) owns a `localScope`,
 * which `BoxedFunction._computeValue` pushes as an eval frame while the
 * evaluate handler runs. Its bound variable is a DIFFERENT variable from the
 * ambient one of the same name, so a result that is an open expression in it —
 * `Series`' expansion is an expression in the ambient `x`, unlike a `Sum`,
 * which is closed over its index — must be re-bound on the way out or it
 * references a binding of a frame that is about to be popped.
 *
 * Call from inside the frame: the enclosing scope is pushed for the rewrite so
 * `ce.symbol()` resolves outward, exactly as `withValueShield` does after its
 * own pop.
 *
 * A scope that lends a definition (`isBorrowedBindingScope()`) is not the
 * frame: the handler of a library call whose name a user definition shadows
 * runs in such a scope, on top of the frame (`BoxedFunction._inOwnBinding()`).
 *
 * `onReplacedName` is called with each re-bound name that is not a symbol of
 * that name in the enclosing scope: a library constant that boxing replaces
 * by its value (`holdUntil: 'never'`), such as `i` or `e`.
 */
export function rebindEscapingCurrentScope(
  ce: ComputeEngine,
  expr: Expression,
  onReplacedName?: (name: string) => void
): Expression {
  let scope = ce.context.lexicalScope;
  while (isBorrowedBindingScope(scope) && scope.parent) scope = scope.parent;
  if (scope.bindings.size === 0) return expr;
  return ce._inScope(scope.parent ?? undefined, () =>
    rebindEscaping(expr, scope, (name) => {
      const outer = symbolAround(ce, scope, name);
      if (!isSymbol(outer, name)) onReplacedName?.(name);
      return outer;
    })
  );
}

/**
 * The integrand of an `Integrate`, lifted out of its `Function` literal's
 * `Block`.
 *
 * Both `antiderivative()` and an integration provider (the Rubi driver) unwrap
 * the `Function`/`Block` scaffolding and work on the bare integrand — while
 * minting their own occurrences of the integration variable and of the
 * integrand's free coefficients with `ce.symbol(…)`, i.e. in the CALLER's
 * scope. But the literal's Block scope binds all of them (a coefficient `a` is
 * auto-declared there when the body is canonicalized), so the lifted body and
 * the minted symbols would denote DIFFERENT bindings of the same name: the
 * arithmetic then declines to combine them (measured inside the Rubi driver,
 * where `Product.mul` stopped folding `x·x` and whole rule families went
 * inert), the answer compares unequal to the same expression written by the
 * caller (`∫ x² dx` no longer `isSame` `x³/3`), and — since stage 13 — the
 * matcher's `case 'var'` stops recognizing the integration variable at all.
 *
 * So the lift re-binds, exactly as `lambdaFromLiteral` does for a Jacobian's
 * body — see §Escaping results in
 * `docs/SCOPING-MODEL.md`. A body that is
 * not a single-statement Block is handed over untouched; the callers unwrap
 * whatever they are given.
 *
 * EVERY route that hands an integrand to `ce._integrationProvider` or to
 * `antiderivative()` must lift first, or it silently disagrees with the real
 * run (`explain('Integrate')` did).
 */
export function liftIntegrand(literal: Expression): Expression {
  if (!isFunction(literal, 'Function')) return literal;
  const body = literal.op1;
  if (!isFunction(body, 'Block') || body.nops !== 1) return literal;
  const scope = body.localScope;
  if (!scope) return literal;
  return rebindEscaping(body.op1, scope);
}

/**
 * Is this definition callable-shaped for state-event classification
 * (`docs/EFFECTS-MODEL.md` §4): it has an
 * operator half, its value type carries a signature arm anywhere (deep —
 * the R1 list-of-callbacks shape), or its stored value is (or contains one
 * level down) a `Function` literal.
 */
export function defIsCallableShaped(def: BoxedDefinition | undefined): boolean {
  if (def === undefined) return false;
  if ('operator' in def) return true;
  if (!('value' in def)) return false;
  // A declared signature with `unknown` slots is callable whatever its slots
  // are, so do not read `type`, which derives them from the body. That read
  // is slow, and it can run while the signature of this definition is being
  // derived: a copy of the body of a callee is boxed, and a parameter of the
  // callee has the name of this function. The read is then of a provisional
  // signature, the results of the derivations in progress are not kept
  // (`noteReentrantSignatureRead()`), and each call derives its callees again
  // (CE-3200).
  if (def.value._signatureSkeleton !== undefined && !def.value.inferredType)
    return true;
  if (containsSignatureArm(def.value.type?.type)) return true;
  const v = def.value.value;
  if (v === undefined) return false;
  if (v.operator === 'Function') return true;
  // A store-backed list (`ce.list()`) holds numbers only: no `Function`
  // literal inside, and reading its `ops` would box every element.
  // Written-out data (`_isLiteralData()`, decided once per node) holds no
  // `Function` literal either: a call frame that declares a parameter with a
  // long list of strings does not scan the list at each call.
  return (
    isFunction(v) &&
    v._numericStore === undefined &&
    !v._isLiteralData() &&
    v.ops.some((o: Expression) => o.operator === 'Function')
  );
}

export function updateDef(
  ce: ComputeEngine,
  name: string,
  def: BoxedDefinition,
  newDef:
    | Partial<OperatorDefinition>
    | BoxedOperatorDefinition
    | Partial<ValueDefinition>
    | BoxedValueDefinition,
  /** The scope that holds the binding record `def`, when the caller knows
   * it: the provisional repair below then skips the definitions that cannot
   * see this binding (`repairProvisionalDependents`), and a binding in a
   * scratch scope is marked as such (`scratch-scopes.ts`). */
  scope?: Scope,
  /** True when the caller is a declaration and the target scope held no
   * binding of `name` before it (`declareSymbolValue`,
   * `declareSymbolOperator`), or when no reader outside the computation in
   * progress can have read the binding and its signature does not change
   * (`installCopy()`, `compilation/shadowing-calls.ts`). See the
   * `binding-repair` event below. */
  fresh?: boolean
): void {
  assertWritableImport(name, def, 'definition');
  const mutableDef = def as {
    value?: BoxedValueDefinition;
    operator?: BoxedOperatorDefinition;
  };

  // The halves this update is about to replace. They must leave the
  // forward-reference registry with the record, or every redefinition of
  // `name` strands the superseded definition object — and the literal and raw
  // operands it holds — in every dependents set it had joined
  // (`provisional-application.ts`).
  const supersededValue = mutableDef.value;
  const supersededOperator = mutableDef.operator;
  if (
    supersededOperator?.arithmetic !== undefined &&
    supersededOperator !== newDef
  )
    assertKindHeadWritable(ce, supersededOperator);
  beforeDefinitionWrite(def);
  // A tagged value bound to this record reads the definition for its data
  // level (`tagConstructorEpoch()`).
  if (isInertTagConstructor(supersededOperator)) noteTagConstructorReplaced();

  // A definition CONSTRUCTED by this call (as opposed to one the caller
  // passed in already boxed). Only such a half receives the provenance
  // history below: a caller-supplied definition object may be shared.
  let constructedValueHalf: _BoxedValueDefinition | undefined;
  let constructedOperatorHalf: _BoxedOperatorDefinition | undefined;

  // Construct BEFORE swapping the record's halves: the definition
  // constructors validate and can throw (a registration conflict, a violated
  // effect contract). Deleting first left the record with NEITHER `value` nor
  // `operator` on a failed update, and applying the symbol then crashed in
  // `makeCanonicalFunction` (`def.operator.scoped` on undefined). A failed
  // update must leave the previous definition in place.
  if (newDef instanceof _BoxedValueDefinition) {
    delete mutableDef.operator;
    mutableDef.value = newDef;
  } else if (isValidValueDef(newDef)) {
    const built = new _BoxedValueDefinition(ce, name, newDef);
    delete mutableDef.operator;
    mutableDef.value = built;
    constructedValueHalf = built;
  } else if (newDef instanceof _BoxedOperatorDefinition) {
    delete mutableDef.value;
    mutableDef.operator = newDef;
  } else if (isValidOperatorDef(newDef)) {
    const built = new _BoxedOperatorDefinition(ce, name, newDef);
    delete mutableDef.value;
    mutableDef.operator = built;
    constructedOperatorHalf = built;
  } else return;

  // A binding under a registered scratch scope (`scratch-scopes.ts`): the
  // target scope is one, or the record was marked when it was declared in
  // one. The update is then a write to a scratch binding, and the halves it
  // constructed are marked too, so a later inference on them is recognized.
  // A half supplied by the caller is not marked: it is installed by identity
  // and can be shared with a binding outside the scratch scope.
  const scratchRoot = scratchRootOf(ce, scope) ?? scratchRootOfBinding(ce, def);
  if (scratchRoot !== undefined)
    noteScratchBinding(scratchRoot, [
      def,
      constructedValueHalf,
      constructedOperatorHalf,
    ]);

  // Provenance-history survival + the redefinition (W1) effects entry
  // (`docs/EFFECTS-MODEL.md`). A definition
  // object's `_typeProvenance` would otherwise die with it on every
  // reassignment — this call constructs a FRESH half and discards the old
  // one — so a declaring site could never be named after a later
  // redefinition. The installed half ADOPTS the superseded half's history
  // by copy, and an effects-contract transition appends its entry, ONLY
  // when this call constructed the installed half: a caller-supplied,
  // already-boxed half is never written to (it may be shared — mutating it
  // would clobber history it legitimately carries). Ordered BEFORE the registry calls and
  // the repair cascade below: the cascade can throw with the swap already
  // committed, and the history must not be lost in that case.
  {
    const supersededHalf = supersededValue ?? supersededOperator;
    const installedHalf = constructedValueHalf ?? constructedOperatorHalf;
    if (supersededHalf !== undefined && installedHalf !== undefined) {
      const inherited = supersededHalf._typeProvenance;
      if (inherited !== undefined && inherited.length > 0) {
        // A copy: the superseded object's own array stays untouched.
        // Transferred entries keep their original `cause`.
        installedHalf._typeProvenance = [
          ...inherited,
          ...(installedHalf._typeProvenance ?? []),
        ];
      }
      recordEffectsTransition(
        installedHalf,
        effectsContractStateOf(supersededHalf),
        effectsContractStateOf(installedHalf),
        'signature' in installedHalf
          ? installedHalf.signature
          : installedHalf.type,
        ('signature' in installedHalf
          ? installedHalf._lambdaLiteral
          : installedHalf.type.matches('function')
            ? (installedHalf.value ?? undefined)
            : undefined) ??
          ce._inferenceCause?.expr ??
          undefined
      );
    }
  }

  // A constant listens to configuration changes, because its value can
  // depend on the precision, and the configuration tracker of the engine
  // holds each listener strongly. The superseded value half stops listening,
  // so that it is not kept in memory and notified for the engine's lifetime.
  // A restore point that puts the half back makes it listen again
  // (`DefinitionRestorePoint`).
  if (
    supersededValue instanceof _BoxedValueDefinition &&
    supersededValue !== mutableDef.value
  )
    supersededValue._releaseConfigurationChange();

  // The inferred signature of a self-recursive function literal is refined
  // now that the record holds the new half: its recursive calls must
  // resolve to it (`_refineRecursiveListResult`).
  constructedOperatorHalf?._refineRecursiveListResult();
  // The other functions of its cycle of calls, installed before it, were
  // not recursive when they were installed: their inferred signatures are
  // refined now (`_refineRecursiveCycleMembers`).
  constructedOperatorHalf?._refineRecursiveCycleMembers();

  if (supersededValue !== undefined && supersededValue !== mutableDef.value)
    unregisterProvisionalDependent(supersededValue);
  if (
    supersededOperator !== undefined &&
    supersededOperator !== mutableDef.operator
  )
    unregisterProvisionalDependent(supersededOperator);

  // A function-typed VALUE definition is a caller too, and a callee too:
  // `canonicalInvisibleOperator` reads it as an application, so a `Function`
  // literal stored through this route (`ce.declare('g', '(number) -> number')`
  // then `ce.assign('g', …)`) is exactly as order-dependent as one installed as
  // an operator — but only the operator-def constructor registers on its own.
  const installedValue = mutableDef.value;
  let callableValue = false;
  if (installedValue !== undefined && installedValue.type.matches('function')) {
    callableValue = true;
    if (installedValue !== supersededValue)
      registerProvisionalDependents(ce, installedValue.value, installedValue);
  }

  // `name` may now be callable: any definition body that read it as a
  // multiplication operand because it was not callable yet is re-derived here
  // (`provisional-application.ts`). The reverse holds too: a body that APPLIED
  // `name` while it had no definition (`2x(t+1)` reads `x(t+1)` as a call)
  // is re-derived when `name` gains a value that is not a function, and then
  // reads the product. This arm is taken only when the installed value has
  // a KNOWN non-function type and something waits on `name`. An
  // `unknown`-typed placeholder declaration decides nothing, and consuming
  // the waiting definitions on it would lose them before the real definition
  // arrives (Epsil declares a function's name before it installs the body);
  // an ordinary value declaration must not emit a repair event either (the
  // event moves the callable generation).
  const installedNonCallable =
    !callableValue &&
    mutableDef.operator === undefined &&
    installedValue !== undefined &&
    installedValue !== supersededValue &&
    !installedValue.type.isUnknown &&
    hasProvisionalDependents(ce, name);
  if (
    mutableDef.operator !== undefined ||
    callableValue ||
    installedNonCallable
  ) {
    // The swap above is COMMITTED, and the repair below can throw. Bump the
    // generation here rather than relying on the callers' post-`updateDef`
    // bump (`declareSymbolOperator`), which such a throw would skip — leaving
    // generation-keyed caches holding results computed against the definition
    // that is no longer installed.
    // State event: `updateDef`'s own conditional bump is a `binding-repair`
    // emission (design §4) — the CALLERS emit their operation event
    // (`declare`/`redefine`) separately, after this returns.
    // A binding under a scratch scope (`scratch-scopes.ts`) is flagged: its
    // repair advances no version that a cache outliving the scratch
    // computation keys on (`noteStateEvent`).
    //
    // A FRESH declaration is flagged too, and its repair does not advance the
    // definition version. The version is what the memo of a derived
    // signature keys on (`declaredResultMemoKey`), and a fresh declaration
    // cannot change a memoized signature by itself: it swaps no half that a
    // derivation read, because the target scope held no binding of `name`.
    // It can change a memoized signature in only two ways, and each is
    // counted elsewhere. (1) It makes `name` resolve to a new binding from
    // the scopes under the target scope: the memo key counts the
    // declarations made in each scope on the home chain of the function and
    // of its callees (`noteScopeDeclaration`, `calleeHomesDeclarationCount`),
    // and a declaration that shadows a callable binding advances the version
    // through its `declare` event (`shadowsCallable`). (2) It rebuilds a
    // stored literal that waited on `name`: `repairWave`
    // (`provisional-repair.ts`) advances the version for each literal it
    // installs. Without this, every boxing of a function literal that applies
    // an undeclared name, which declares that name in the literal's own new
    // scope, advanced the version and invalidated every memoized signature:
    // for a chain of functions in which each calls the next twice, the
    // derivations grew exponentially with the length of the chain.
    //
    // A fresh declaration in a scratch scope SHADOWS another binding when a
    // scope above the target scope, anywhere in the chain, binds `name` and
    // lives outside every registered scratch scope. An existing expression
    // can read that binding by name through the current scope chain (a
    // value shield shadows a function-valued symbol for this reason), and it
    // reads the new binding from now on, so such a repair keeps its axis
    // advance (`axisMaskOf`). The walk does not stop at a scratch binding of
    // the name: that binding shadows the outer one in turn, and the same
    // readers read it, so a declaration that shadows it shadows a binding
    // that they read too.
    let shadowing = false;
    if (scratchRoot !== undefined && fresh === true && scope !== undefined) {
      for (let s = scope.parent; s && !shadowing; s = s.parent)
        if (s.bindings.has(name) && scratchRootOf(ce, s) === undefined)
          shadowing = true;
    }
    ce._noteStateEvent({
      kind: 'binding-repair',
      ...(scratchRoot !== undefined ? { scratch: true } : {}),
      ...(fresh === true ? { fresh: true } : {}),
      ...(shadowing ? { shadowing: true } : {}),
    });
    // The definition installed just now is passed as `justInstalled` so a
    // recursive body — which noted its OWN name while canonicalizing — is not
    // re-derived against itself. The dependents are other functions, so a
    // call of `name` in their bodies is not a recursive call of `name`
    // (`outsideDefinitions()`).
    // A caller that did not pass the scope of the record: the scope is found
    // from the current scope, by the identity of the record. When the record
    // is in no scope of that chain, the repair takes every waiting
    // definition, as it does for an unknown scope.
    const boundIn =
      scope === undefined
        ? scopeOfBinding(
            ce.context?.lexicalScope,
            name,
            (binding) => binding === def
          )
        : undefined;
    outsideDefinitions(() =>
      repairProvisionalDependents(
        ce,
        name,
        mutableDef.operator ?? (callableValue ? installedValue : undefined),
        scope,
        boundIn
      )
    );
  }
}

/**
 * The float of the exact value of `expression`, when `value` (the numeric
 * value of `expression`) is a NaN or an infinite number literal at machine
 * precision. Otherwise, `undefined`.
 *
 * At machine precision, the numeric evaluation of each term of a sum gives a
 * double, and the double of an integer above the largest double is ±∞. The
 * sum of the doubles of `[10^{400}, -10^{400}, 1]` is then `∞ - ∞ + 1 = NaN`,
 * while the exact sum is 1. The exact value is computed with `evaluate()`,
 * and its float is the result: 1 here, and +∞ for an exact sum above the
 * largest double. Only a pure `expression` is evaluated again, and the
 * stored values of its symbols must be pure too (`isTransitivelyPure()`):
 * `isPure` of a symbol `r` that holds `Random()` is true, but an evaluation
 * of `r` draws a new number. An engine whose numeric values are big decimals
 * does not have this limit. A finite `value` costs one test.
 */
export function numericFromExactValue(
  ce: ComputeEngine,
  expression: Expression | undefined,
  value: Expression
): Expression | undefined {
  if (!isNumber(value) || value.isFinite === true) return undefined;
  if (expression === undefined || !isTransitivelyPure(expression))
    return undefined;
  if (bignumPreferred(ce)) return undefined;
  // The exact fold can be symbolic (`-π · 10^400`): its float is the result.
  const exact = expression.evaluate().N();
  if (!isNumber(exact) || exact.isNaN === true) return undefined;
  return exact;
}

/**
 * The asynchronous form of `numericFromExactValue()`, for the
 * `evaluateAsync` handlers. The exact value is computed with
 * `evaluateAsync()` and `options` (the abort signal and the effect handlers
 * of the evaluation), so that an application that has only an asynchronous
 * handler is evaluated, and the evaluation can be cancelled.
 */
export async function numericFromExactValueAsync(
  ce: ComputeEngine,
  expression: Expression | undefined,
  value: Expression,
  options: Parameters<Expression['evaluateAsync']>[0]
): Promise<Expression | undefined> {
  if (!isNumber(value) || value.isFinite === true) return undefined;
  if (expression === undefined || !isTransitivelyPure(expression))
    return undefined;
  // Called after the `await` of the fold: the precision in force is the one
  // of the window of the evaluation, read in a slice.
  const preferred = runWithEvaluationEffects(
    ce,
    options?._effects ?? ce._evaluationEffects ?? ce.effects,
    () => bignumPreferred(ce),
    options?._contextStack,
    options?._precisionWindow
  );
  if (preferred) return undefined;
  const exactValue = await expression.evaluateAsync({
    signal: options?.signal,
    _effects: options?._effects,
    _contextStack: options?._contextStack,
    _precisionWindow: options?._precisionWindow,
  });
  // After the `await`: the float of the exact value is computed inside the
  // precision window of the evaluation, with its context stack in place.
  const exact = runWithEvaluationEffects(
    ce,
    options?._effects ?? ce._evaluationEffects ?? ce.effects,
    () => exactValue.N(),
    options?._contextStack,
    options?._precisionWindow
  );
  if (!isNumber(exact) || exact.isNaN === true) return undefined;
  return exact;
}

/**
 * The `canonical` and `evaluate` handlers of the operator definitions in the
 * system scope, whose bindings are `bindings`. `withOwnHead()` reads it to
 * return early for a handler that no library definition holds (the handler
 * of a user operator), which is the common case. Computed once per system
 * scope, and again when the number of its bindings changes.
 */
function libraryHandlers(bindings: {
  readonly size: number;
  values(): Iterable<unknown>;
}): ReadonlySet<unknown> {
  const cached = LIBRARY_HANDLERS.get(bindings);
  if (cached !== undefined && cached.size === bindings.size)
    return cached.handlers;
  const handlers = new Set<unknown>();
  for (const binding of bindings.values()) {
    const def = binding as Parameters<typeof isOperatorDef>[0];
    if (!isOperatorDef(def)) continue;
    // A library definition that is not built yet: the handlers of its table
    // entry, which the definition will hold. Reading `def.operator` would
    // build every library definition of the engine.
    const entry = deferredLibraryEntry(def);
    if (entry !== undefined) {
      if (typeof entry.canonical === 'function') handlers.add(entry.canonical);
      if (typeof entry.evaluate === 'function') handlers.add(entry.evaluate);
      continue;
    }
    if (def.operator.canonical) handlers.add(def.operator.canonical);
    if (def.operator.evaluate) handlers.add(def.operator.evaluate);
  }
  LIBRARY_HANDLERS.set(bindings, { size: bindings.size, handlers });
  return handlers;
}

const LIBRARY_HANDLERS = new WeakMap<
  object,
  { size: number; handlers: ReadonlySet<unknown> }
>();

/**
 * The result of the `canonical` or `evaluate` handler `handler` of an
 * operator definition, called for an operator named `name`, with the head
 * `name` when the handler built its result with the name of the library
 * operator it belongs to.
 *
 * Most library handlers build their result with their own operator name:
 * the `canonical` handler of `Sin` returns `ce._fn('Sin', ops)`, and its
 * `evaluate` handler returns `Sin(x)` for an argument with no exact value. A
 * copy of the definition under another name (`const { name, ...sin } =
 * ce.lookupDefinition('Sin').operator; ce.declare('MySin', sin)`) calls the
 * same handlers, which would turn `MySin(x)` into `Sin(x)`: the copy would
 * lose its head, and with it its own handlers. So when the head of the
 * result is the name of the system-scope (library) definition that holds
 * this same handler under `key`, and that name is not `name`, the result is
 * built again with the head `name` and the same operands.
 *
 * A handler can also rewrite the call into OTHER nodes that contain the
 * library operator: the `canonical` handler of `NotEqual` turns the chain
 * `NotEqual(x, y, z)` into `And(NotEqual(x, y), NotEqual(y, z))`. Each node
 * that the handler built with the name of a system-scope definition that
 * holds this same handler is built again with the head `name`, so
 * `MyNotEqual(x, y, z)` gives `And(MyNotEqual(x, y), MyNotEqual(y, z))`, and
 * the handlers of the copy run on these nodes. `ops()` gives the operands
 * of the call: a part of the result that is the same as an operand
 * (`sameSyntactic()`, which compares the structure and the names, not the
 * bindings, so that a raw operand compares with its canonical form) was not
 * built by the handler, and is
 * kept, also when it is the whole result (the `canonical` handler of `And`
 * returns its single operand: `MyAnd(And(a, b))` gives `And(a, b)`). `ops()`
 * is called only when the result holds a node to rename, and its operands
 * are not canonicalized here: on the lazy route they are the raw operands,
 * and canonicalizing them would declare their free symbols. Without `ops`,
 * only the head of the result is checked.
 *
 * A handler can flatten an operand into the node it builds: the `canonical`
 * handler of `And` turns `And(And(a, b), c)` into `And(a, b, c)`. A node
 * whose operands hold all the operands of a call operand with the head of
 * the library operator is not renamed, since the library node of the user
 * would then be evaluated by the handlers of the copy. When this node is the
 * result, the call is kept unflattened under the name of the copy:
 * `Nand2(And(a, b), c)` gives `Nand2(And(a, b), c)`, with canonical operands
 * (the handler canonicalized them to flatten them). A node below the result
 * keeps the name of the library operator.
 *
 * Keeping the call as written (`MyNotEqual(x, y, z)`) would change its
 * value: the library handlers read a chain of more than two operands of
 * `NotEqual` only in the canonical form, so the evaluation of
 * `NotEqual(1, 2, 1)` as written gives `False`, where the chain
 * `1 ≠ 2 ∧ 2 ≠ 1` is `True`.
 *
 * A result with another head that holds no such node is a rewrite that the
 * handler chose (the `canonical` handler of `Rational` gives a `Divide`, a
 * fold gives a number), and is kept. When the system-scope definition of
 * `name` holds the same handler, the handler is shared by two library
 * operators, and the result is kept as well: its head could be a rewrite
 * from one of them to the other.
 */
export function withOwnHead<T extends Expression | undefined | null>(
  ce: ComputeEngine,
  name: string,
  key: 'canonical' | 'evaluate',
  handler: unknown,
  result: T,
  ops?: () => ReadonlyArray<Expression>
): T {
  if (!result || !isFunction(result) || result.operator === name) return result;
  const bindings = ce.contextStack[0]?.lexicalScope.bindings;
  if (bindings === undefined || !libraryHandlers(bindings).has(handler))
    return result;
  const own = bindings.get(name);
  if (isOperatorDef(own) && own.operator[key] === handler) return result;
  const holdsHandler = (head: string): boolean => {
    const library = bindings.get(head);
    return isOperatorDef(library) && library.operator[key] === handler;
  };
  if (ops === undefined)
    return holdsHandler(result.operator)
      ? (ce._fn(name, result.ops) as T)
      : result;
  // True when `e` or a node below it has the library name of the handler.
  const hasLibraryNode = (e: Expression): boolean =>
    isFunction(e) &&
    ((e.operator !== name && holdsHandler(e.operator)) ||
      e.ops.some(hasLibraryNode));
  if (!hasLibraryNode(result)) return result;
  const operands = ops();
  // True when the operands of `e` hold all the operands of a call operand
  // with the library name: the handler flattened this operand into `e`.
  const flattensOperand = (e: Expression): boolean =>
    isFunction(e) &&
    operands.some(
      (op) =>
        isFunction(op) &&
        op.nops > 0 &&
        holdsHandler(op.operator) &&
        op.ops.every((x) => e.ops.some((y) => sameSyntactic(y, x)))
    );
  if (holdsHandler(result.operator) && flattensOperand(result)) {
    if (operands.some((op) => sameSyntactic(op, result))) return result;
    return ce._fn(
      name,
      operands.map((x) => x.canonical)
    ) as T;
  }
  // The result with the head `name` on each node that the handler built with
  // the library name. The same node object when nothing changed below it.
  const rename = (e: Expression): Expression => {
    if (!isFunction(e) || operands.some((op) => sameSyntactic(op, e))) return e;
    const xs = e.ops.map(rename);
    if (e.operator !== name && holdsHandler(e.operator) && !flattensOperand(e))
      return ce._fn(name, xs);
    return xs.every((x, i) => x === e.ops[i]) ? e : ce._fn(e.operator, xs);
  };
  return rename(result) as T;
}

/**
 * The options with which an `evaluateAsync` handler awaits one of its
 * operands: the numeric request, the abort signal, and the registry, context
 * stack and working precision of this evaluation, which the operand's own
 * evaluation must continue after the handler has suspended.
 */
export function awaitedOperandOptions(
  options: EvaluateHandlerOptions,
  overrides?: Partial<EvaluateOptions>
): Partial<EvaluateOptions> {
  const {
    numericApproximation,
    signal,
    effects,
    _contextStack,
    _precisionWindow,
  } = options;
  return {
    numericApproximation,
    signal,
    _effects: effects,
    _contextStack,
    _precisionWindow,
    ...overrides,
  };
}

/**
 * The partial result of a numeric fold, rounded to twice the working
 * precision.
 *
 * The `add` and `mul` of a big decimal are exact: they keep every digit of
 * the sum or product. A running sum of big floats whose exponents differ
 * (`Sum(n^n, n, 1, k).N()`, terms from `10^0` to `10^6600`) then keeps a
 * significand as wide as the exponent span, and a running product of big
 * floats grows by one working precision per factor. Each step costs time
 * proportional to the width, so the fold was quadratic in the number of
 * terms: at k = 8000 the sum of `n^n` took more than ten seconds for a
 * 31,225-digit accumulator where the answer has 21 digits.
 *
 * The rounding keeps one working precision of guard digits: a partial
 * result rounded to exactly the working precision loses half a unit of the
 * last place at each step, so a fold of k terms could be off by k/2 units,
 * and a term below half a unit of the accumulator (`400` beside `10^23` at
 * 21 digits) would be lost whole. With the guard digits the error of a fold
 * of up to 10^20 steps stays below the digits the answer keeps, and the
 * width of the accumulator is still a constant. The compensated summation
 * of `addSumTerm` recovers what a rounding did lose, so a term cancelled by
 * a later term of the opposite sign (`10^30 + 1 − 10^30`) is answered as the
 * scalar `Add` answers it.
 *
 * Only a number literal holding a big float can have more digits than the
 * precision: an exact value and a machine float are returned as they are, as
 * is a symbolic partial result.
 */
export function roundedToWorkingPrecision(x: Expression): Expression {
  if (!isNumber(x)) return x;
  const value = x.numericValue;
  if (typeof value === 'number') return x;
  const rounded = value.roundToPrecision(2 * x.engine.precision);
  return rounded === value ? x : x.engine.number(rounded);
}
