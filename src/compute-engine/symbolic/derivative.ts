import { bindNestedIntegral } from '../boxed-expression/prepare-quotation.js';
import { isFormulaHead } from '../boxed-expression/quotation.js';
import { pointVariableNames } from '../boxed-expression/binding-sites.js';
import {
  apply,
  functionWithReachableNames,
  isApplicableDef,
  renamesReadVariable,
  valueBinderNames,
} from '../function-utils.js';
import {
  checkDeadlineEvery,
  type DerivativeBudget,
} from '../../common/interruptible.js';
import {
  activationValuesOf,
  isActivatedDefinition,
} from '../boxed-expression/ambient-chain.js';
import { mul } from '../boxed-expression/arithmetic-mul-div.js';
import { foldZeroProducts } from '../boxed-expression/maybe-zero.js';
import {
  mayBeMatrixValued,
  typeMayHoldNumber,
} from '../boxed-expression/matrix-operand.js';
import { restrictionParts } from '../boxed-expression/conditional-value.js';
import {
  inFormulaCaller,
  isEnclosingCoefficient,
  noteHiddenValueRead,
  valueIsHidden,
} from '../boxed-expression/hidden-values.js';
import {
  holdsSpreadInBinder,
  spreadArguments,
  withSpreadsWrittenOut,
} from '../boxed-expression/computed-spread.js';
import {
  holdsSpreadArgument,
  isSpreadArithmetic,
} from '../boxed-expression/spread-argument.js';
import { isPureEffectSet } from '../../common/type/effects.js';
import {
  isTransitivelyPure,
  readsComputedName,
  repeatsWithoutEffect,
} from '../boxed-expression/transitive-purity.js';
import { asSmallInteger } from '../boxed-expression/numerics.js';
import { expandOrthogonalPolynomial } from './orthogonal-expansion.js';
import type {
  Expression,
  ExpressionInput,
  FunctionInterface,
  Scope,
  SymbolInterface,
} from '../global-types.js';
import { add } from '../boxed-expression/arithmetic-add.js';
import {
  isNumber,
  isSymbol,
  isFunction,
  isString,
  isExpression,
  isDictionary,
  isAbsentSymbol,
  sym,
  readBinding,
} from '../boxed-expression/type-guards.js';
import { clauseLiterals } from '../boxed-expression/definition-guards.js';
import {
  functionLiteralParameterName,
  isDestructuringParameter,
  isScalarType,
  localFunctionSource,
} from '../boxed-expression/function-literal.js';
import {
  POINT_ACCESSOR_SLOT,
  isZippedPointList,
  selectedOperand,
} from '../boxed-expression/literal-selection.js';
import { broadcastableParamSlots } from '../boxed-expression/boxed-function.js';
import { signatureParamsAreScalar } from '../boxed-expression/callback-broadcast-admission.js';
import {
  collectBinderNames,
  namesReadByCalledFunctions,
  isOperatorDef,
  isValueDef,
  liftIntegrand,
  rebindEscaping,
  isClosedFormCandidate,
  isTransformerCall,
  reduceClosedFormCall,
  ownBoundNames,
  readValuesAndCalls,
  renameBinderCapturingCalls,
  resolveBoundSymbols,
  withValueShield,
  functionLiteralOfSymbol,
  valueDefinitionOfOccurrence,
  isImpureHostDefinition,
  callsImpureHostOperator,
  enclosingVariableNames,
} from '../boxed-expression/utils.js';
import {
  isLibraryConstant,
  isLibraryOperator,
  isQualifiedName,
  isShadowOf,
  keepsLibraryCalculus,
  libraryExpr,
  libraryFn,
  libraryFunction,
  libraryRuleBlocked,
  noteLibraryNameUse,
  shadowsLibraryOperator,
  withoutReplacedOperators,
} from '../library-shadowing.js';
import { multiClauseState } from '../multi-clause.js';
import { formulaOfApplication } from '../boxed-expression/applied-formula.js';
import { isFoldingConstant } from '../boxed-expression/simplify.js';
import {
  beginStoreGuard,
  failClosedCounts,
} from '../boxed-expression/store-guard.js';
import type { Type } from '../../common/type/types.js';
import {
  type AliasDescent,
  collectionElementType,
  declaredTypeNamesMissing,
  isPointElementType,
  resolveTypeAlias,
  stripMissingFromType,
  stripNumericRanges,
  typeContainsMissing,
  unfoldAliasOnDescent,
} from '../../common/type/utils.js';
import { parseType } from '../../common/type/parse.js';
import { isValidType } from '../../common/type/primitive.js';
import {
  cannotHoldAList,
  isSubtype,
  widen,
} from '../../common/type/subtype.js';
import {
  boundVariableBindings,
  boundVariableNames,
  boundVariableNamesInOperand,
  isBinderVariable,
  rewriteWithBinders,
  sameBindingDef,
  valueDefinitionInContext,
  withCallableBinding,
} from '../boxed-expression/binders.js';
import {
  angularChainFactor,
  DIRECT_TRIG_OPERATORS,
  INVERSE_TRIG_OPERATORS,
} from './angular-unit.js';

/**
 * Maximum recursion depth for differentiation.
 *
 * This guards against pathological cases where differentiation rules
 * might loop indefinitely. Normal derivatives (including higher-order)
 * should never approach this limit.
 */
const MAX_DIFFERENTIATION_DEPTH = 100;

/**
 * Maximum size, in expression nodes, of a result the symbolic
 * differentiator will build.
 *
 * The differentiation rules duplicate their operands with no sharing —
 * `d/dx √u = u′/(2√u)` writes `u` twice — so each derivative order roughly
 * squares the tree of a deeply nested expression. A 12-deep nested radical
 * `√(x+√(x+…))` already has a second derivative of several million nodes:
 * minutes of work, gigabytes of allocation, and a result no one can read.
 *
 * Rather than present that as a hang, decline honestly: `differentiate()`
 * returns `undefined` as soon as the result it is assembling crosses this
 * budget, and the enclosing `D` / `Derivative` stays inert and symbolic —
 * the same convention a lazy operator uses to decline differentiation.
 *
 * Sizing. The largest derivative taken anywhere in the test suite is 798
 * nodes, a factor of 30 below this, and the budget still admits the biggest
 * nested-radical derivatives that complete in reasonable time (the 2nd
 * derivative of an 8-deep radical, ~17 500 nodes, 7 s).
 *
 * It is not set higher, because a refusal is BOUNDED work, not instant: the
 * differentiator has to build up to the budget before it can know it is over
 * it, and that build is superlinear. Measured on `√(x+√(x+…))`: at 25 000
 * nodes a 12-deep 2nd derivative declines in ~7 s and a 24-deep one in ~4 s,
 * where the same refusals at 100 000 take ~85 s and ~17 s — slower than the
 * unguarded blow-up they were meant to replace. A larger budget buys larger
 * admissible results and pays for them in refusal latency; this value is
 * where that trade sits.
 *
 * Real relief for the deeply-nested case needs sharing (a
 * let/common-subexpression representation) in the derivative itself, which
 * this guard does not attempt.
 *
 * The limit applies to each element of a list (`withLimitPerElement()`).
 * The derivative of a list is the list of the derivatives of its elements,
 * each computed alone, so its size grows with the number of elements, not
 * with the depth of one element. A curve made of 29 small pieces has a
 * derivative of more than 25 000 nodes, although the derivative of each
 * piece is small. One element that passes the limit still makes the whole
 * differentiation decline.
 *
 * Deliberately internal: a safety valve against pathological input, not a
 * tuning knob. A host that wants a lower limit sets a budget of nodes on a
 * span (`ce.withDerivativeBudget`, `spanBudget` below), which this limit
 * still bounds.
 */
const MAX_DERIVATIVE_NODES = 25_000;

/**
 * The largest value, in nodes, of the derivative of `Min` or `Max` of a
 * list, `At(L′, ArgMin(L))`: the two lists written out.
 *
 * It must not exceed the largest closed form of a derivative that the
 * compiler accepts (`CLOSED_SIZE` in `compilation/ir/lower.ts`). The compiler
 * declines a `D` whose closed form is larger, on every target, while a `D`
 * with no closed form compiles to a numeric derivative on JavaScript. So a
 * value above that limit would make the compilation of `D(Min(L), x)`
 * decline for a long list, where it gives a numeric derivative when the
 * rule declines.
 */
const MAX_SELECTED_ELEMENT_NODES = 10_000;

/**
 * Node counts, memoized by expression identity. Boxed expressions are
 * immutable, and each differentiation rule reuses its operand instances in
 * the terms it builds, so measuring a result costs O(nodes newly built at
 * this step), not O(size of the result), within one differentiation.
 *
 * Each top-level differentiation starts a new memo, so that its count,
 * which a budget of a span is charged with, does not depend on what the
 * engine differentiated before.
 */
let nodeCountCache = new WeakMap<Expression, number>();

/**
 * Distinct nodes measured since the current top-level differentiation
 * started — the memo above makes each node count exactly once, so this is
 * the number of nodes the differentiation has actually built.
 *
 * Result size alone is not enough to refuse *quickly*: the sum rule
 * differentiates each term separately (every term under budget) and only
 * exceeds the budget when the last one is added, by which point all the work
 * is done. The footprint grows term by term and trips in the middle.
 */
let differentiationFootprint = 0;

/**
 * The nodes measured since the current top-level differentiation started.
 * Unlike `differentiationFootprint`, it does not start again at each
 * element of a list (`withLimitPerElement()`).
 */
let differentiationCounted = 0;

/**
 * What the current top-level differentiation takes from the budget of
 * nodes of the span: the nodes it has measured (`differentiationCounted`),
 * or the size of the largest result of one of its levels when that is
 * more. A result that shares nodes has more nodes than were measured (the
 * derivative of a radical of depth 12 has 1,921 nodes, 1,139 of them
 * distinct), and the work on it afterwards follows its size.
 *
 * A budget with exactly this number left closes the differentiation, so
 * a host that reads how much a span used can use that number as a budget.
 */
let differentiationNeeded = 0;

/**
 * The budget of nodes of the span in which the current top-level
 * differentiation runs (`ce.withDerivativeBudget`), and the smallest `left`
 * of the budget and of its parents: `Infinity` when there is no budget.
 *
 * Only a request for a derivative has a budget (the `request` argument
 * of `differentiate()`). The differentiations that another search makes
 * for itself (integration, limits, series, residues, a fit) have none: a
 * budget that a host sized for a derivative must not change the result of
 * an integral.
 */
let spanBudget: DerivativeBudget | undefined = undefined;
let spanNodesLeft = Infinity;

/** Whether the current top-level differentiation stopped because it
 * needed more nodes than `spanNodesLeft`. */
let differentiationOverSpanBudget = false;

/**
 * Stop the current differentiation because it needs more nodes than the
 * budget of the span has left. The decline is the one of the size limit
 * (`kOverBudget`), but it is not a property of the expression: the count
 * of the store guard keeps every cache from recording it, the memos of
 * derivatives among them (`store-guard.ts`).
 */
function overSpanBudget(): never {
  differentiationOverSpanBudget = true;
  failClosedCounts.derivativeBudget += 1;
  differentiationOverBudget = true;
  throw kOverBudget;
}

/**
 * At the end of a top-level differentiation, take what it needed
 * (`differentiationNeeded`) from the budget of the span and from each of
 * its parents, and mark as spent the budgets that made it decline: those
 * with fewer nodes left than it needed, which then have 0 left.
 */
function chargeSpanBudget(): void {
  for (let b = spanBudget; b !== undefined; b = b.parent) {
    if (differentiationOverSpanBudget && b.left < differentiationNeeded)
      b.spent = true;
    b.left = Math.max(0, b.left - differentiationNeeded);
  }
  spanBudget = undefined;
  spanNodesLeft = Infinity;
}

/**
 * The number of nodes of the list derivatives that the current call of
 * `differentiate()` has accepted with a limit for each element
 * (`withLimitPerElement()`), in the result that it builds. The size check
 * of a result adds it to `MAX_DERIVATIVE_NODES`, because the result of a
 * level that encloses the list (`PointX(…)`, the product rule) holds the
 * whole list.
 *
 * Each call of `differentiate()` starts it at 0, and adds its own value to
 * the value of its caller when it returns (except a call at depth 0, see
 * the `finally` of `differentiate()`). Thus a list raises the size
 * limit only of the levels that enclose it. An operand that is
 * differentiated after the list (the next operand of a `Tuple`, the other
 * factor of a product) keeps the limit `MAX_DERIVATIVE_NODES`.
 */
let differentiationListAllowance = 0;

/**
 * The number of nodes in `expr`, saturating above `limit`: the value is
 * exact when it is `<= limit`, and merely "greater than `limit`" otherwise.
 * Saturating bounds a single measurement even when nothing is shared, and
 * keeps the count from overflowing on a heavily shared tree.
 *
 * Only an exact count goes in the memo. The limit is not the same for all
 * measurements (`differentiationListAllowance` raises it), so a count that
 * saturated at a small limit would be too low for a larger one.
 */
function boundedNodeCount(expr: Expression, limit: number): number {
  const cached = nodeCountCache.get(expr);
  if (cached !== undefined) return cached;
  differentiationFootprint += 1;
  differentiationCounted += 1;
  let n = 1;
  if (isFunction(expr)) {
    for (const op of expr.ops) {
      n += boundedNodeCount(op, limit);
      if (n > limit) break;
    }
  }
  if (n <= limit) nodeCountCache.set(expr, n);
  return n;
}

/**
 * Differentiate the elements `ops` of a list with `differentiateOne`, each
 * element with its own size limit `MAX_DERIVATIVE_NODES`: before each
 * element, the footprint starts again at 0.
 *
 * After the last element, the footprint is again the footprint before the
 * list, so the operands that are differentiated after the list have the
 * same room as before it. The number of nodes of the derivatives of the
 * elements is added to `differentiationListAllowance`, so that the levels
 * that enclose the list accept a result that holds it. It replaces the
 * allowance of the lists inside the elements, which these nodes already
 * hold.
 *
 * A list of fewer than two elements keeps the limit of the enclosing
 * differentiation, so the limit of an expression that holds no list of two
 * or more elements does not change.
 *
 * When `differentiateOne` gives `undefined`, the remaining elements are not
 * differentiated and the result is `undefined`. An element that passes its
 * limit throws `kOverBudget`, as any other differentiation does, and the
 * whole differentiation declines.
 */
function withLimitPerElement(
  ops: ReadonlyArray<Expression>,
  differentiateOne: (op: Expression) => Expression | undefined
): Expression[] | undefined {
  const results: Expression[] = [];
  if (ops.length < 2) {
    for (const op of ops) {
      const d = differentiateOne(op);
      if (d === undefined) return undefined;
      results.push(d);
    }
    return results;
  }
  const outerFootprint = differentiationFootprint;
  const outerAllowance = differentiationListAllowance;
  let size = 0;
  try {
    for (const op of ops) {
      differentiationFootprint = 0;
      differentiationListAllowance = 0;
      const d = differentiateOne(op);
      if (d === undefined) return undefined;
      // `differentiateOne` can give a value that no call of
      // `differentiate()` has checked (a `D(op, v)` placeholder that holds
      // the operand, a zero of its shape), so the element gets the same
      // check here.
      const limit = MAX_DERIVATIVE_NODES + differentiationListAllowance;
      const n = boundedNodeCount(d, limit);
      if (n > limit) {
        differentiationOverBudget = true;
        throw kOverBudget;
      }
      size += n;
      results.push(d);
    }
  } finally {
    differentiationFootprint = outerFootprint;
    differentiationListAllowance = outerAllowance;
  }
  differentiationListAllowance += size;
  return results;
}

// Set once a differentiation has exceeded its size limit. The
// recursion then unwinds by throwing `kOverBudget`, which every enclosing
// level lets pass: returning `undefined` instead would have each level run
// its own rule (`mul()`, `add()`, a `D(…)` placeholder for the operand that
// declined) over operands that are already enormous — the unwind alone cost
// more than the aborted differentiation. The sentinel never escapes: it is
// caught by the `depth === 0` frame, which is where every caller enters
// (including the re-entrant `expr.evaluate()` of a nested `D`), and turned
// back into the ordinary `undefined` decline.
const kOverBudget = Symbol('derivative-over-budget');
let differentiationOverBudget = false;
let differentiationNesting = 0;

/**
 * Whether a differentiation is running now. A differentiation that starts
 * while another one runs (the evaluation of a nested `D`) shares the size
 * budget of the enclosing one: it can decline only because the enclosing
 * differentiation has already built many nodes, and the same derivative
 * computed alone would close. A cache of declines does not record such a
 * decline.
 */
export function isDifferentiating(): boolean {
  return differentiationNesting > 0;
}

let derivativeKeyUses = 0;

/**
 * The number of times a differentiation used the `derivative` key of an
 * operator definition that the engine does not author
 * (`differentiateWithDerivativeKey()`), for the process. A cache of
 * derivatives compares the count before and after a differentiation: such a
 * key reads state that the dependencies of the differentiated expression do
 * not record. A function literal of the key reads its free symbols (with
 * `derivative: [t ↦ a]` the partial is `a`, and a value write to `a` moves
 * no version that the cache compares), and a handler is host code that can
 * read any state. The key of a library operator (`Arctan2`) is not counted:
 * it reads only its arguments and the configuration of the engine, whose
 * changes move the `world` version.
 */
export function derivativeKeyUseCount(): number {
  return derivativeKeyUses;
}

/**
 * Is the operator definition of `opSym` the one of the standard library of
 * the engine: the binding of the system scope, by identity, and not one of a
 * library that the caller gave to the constructor
 * (`engine._customLibraryOperators`), which is installed in the system scope
 * too?
 *
 * With `calculus: true`, an extension of that definition made with
 * `calculus: 'inherit'` (`keepsLibraryCalculus()`) is accepted too: its
 * `evaluate` agrees with the library on what `D`, `Series` and `Integrate`
 * read.
 */
export function isEngineAuthoredDefinition(
  opSym: Expression,
  options?: { calculus?: boolean }
): boolean {
  if (!isSymbol(opSym)) return false;
  const ce = opSym.engine;
  if (ce._customLibraryOperators.has(opSym.symbol)) return false;
  const systemDef = ce.contextStack[0]?.lexicalScope.bindings.get(opSym.symbol);
  if (!isOperatorDef(systemDef)) return false;
  const def = opSym.operatorDefinition;
  if (systemDef.operator === def) return true;
  return (
    options?.calculus === true &&
    def !== undefined &&
    keepsLibraryCalculus(def, systemDef.operator)
  );
}

//
// ── Derivative trace ────────────────────────────────────────────────
//
// `expr.explain('D')` threads an optional trace through `differentiate()`.
// Each branch records — BEFORE recursing into sub-derivatives — the node it
// is differentiating, the id of the textbook rule applied, and the rule's
// output `template`: the formula with each unresolved sub-derivative as an
// inert `D(child, v)` placeholder. The explain layer
// (symbolic/explain-derivative.ts) replays these records in traversal
// order, replacing each placeholder in a whole-expression state — the
// standard textbook presentation.
//
// The trace is a pure observation channel: recording is guarded on the
// accumulator being present and never affects control flow or results.
//

/** One derivative rule application: differentiating `node` by rule `id`
 * produced `template` (with `D(child, v)` placeholders for the
 * sub-derivatives that the recursion resolves next). */
export type DerivativeTraceStep = {
  node: Expression;
  id: string;
  template: Expression;
};

export type DerivativeTrace = DerivativeTraceStep[];

/** True when `x` is the symbol of the variable `v` of the derivative. The base
 * that `Exp` makes is a library constant (`isQualifiedName()`), also when `v`
 * has its name, `ExponentialE`. */
function isVariable(x: Expression, v: string): boolean {
  return isSymbol(x, v) && !isQualifiedName(x);
}

/** The placeholder for the derivative of `child` in a rule template:
 * trivial derivatives are resolved inline (matching what the recursion
 * returns without recording a step), everything else is an inert
 * `D(child, v)` that a later trace record replaces. */
function dPlaceholder(child: Expression, v: string): Expression {
  const ce = child.engine;
  if (isVariable(child, v)) return ce.One;
  if (!dependsOnVariable(child, v)) return ce.Zero;
  return ce._fn('D', [child, ce.symbol(v)]);
}

/** Record one rule application. The template is a thunk so nothing is
 * allocated when no trace is attached. Nodes that do not depend on `v`
 * are skipped: their derivative is zero and the recursion records no
 * steps for them either. */
function recordD(
  trace: DerivativeTrace | undefined,
  node: Expression,
  v: string,
  id: string,
  template: () => Expression
): void {
  if (!trace || !dependsOnVariable(node, v)) return;
  trace.push({ node, id, template: template() });
}

/**
 * Return a derivative result without simplification.
 *
 * ## Recursion Safety
 *
 * IMPORTANT: Do not call `.simplify()` on the result to avoid infinite recursion
 * when derivative operations are called from within simplification rules.
 *
 * The differentiation system has multiple layers of recursion protection:
 *
 * 1. **This function** - Returns expressions without calling `.simplify()`
 * 2. **D operator guard** (calculus.ts) - Returns early if result is still `D`
 * 3. **differentiate() guard** - Returns `undefined` if evaluating `D` yields `D`
 * 4. **Depth limit** - `MAX_DIFFERENTIATION_DEPTH` prevents runaway recursion
 * 5. **DERIVATIVES_TABLE check** - Uses `=== undefined` not `!h` to handle `h = 0`
 *
 * The arithmetic operations (add, mul, etc.) already produce canonical forms.
 */
/**
 * The product of `factors` with the factor at `index` replaced by `replacement`
 * (its derivative), the other factors in their written order. The sort of
 * `mul()` is not used for the factors: the derivative of a function that was
 * declared to return `any` is typed `number`, and the sort would move it
 * before the matrix factors. The numbers are multiplied together and placed
 * first, as in a canonical product.
 */
function productWithFactorReplaced(
  ce: Expression['engine'],
  factors: ReadonlyArray<Expression>,
  index: number,
  replacement: Expression
): Expression {
  if (replacement.isSame(0)) return ce.Zero;
  const parts = [...factors];
  parts.splice(
    index,
    1,
    ...(isFunction(replacement, 'Multiply') ? replacement.ops : [replacement])
  );
  const numbers = parts.filter((x) => isNumber(x));
  const rest = parts.filter((x) => !isNumber(x));
  const coefficient = numbers.length > 0 ? mul(...numbers) : ce.One;
  if (coefficient.isSame(0)) return ce.Zero;
  const items = coefficient.isSame(1) ? rest : [coefficient, ...rest];
  return items.length === 1 ? items[0] : libraryFn(ce, 'Multiply', items);
}

function simplifyDerivative(expr: Expression): Expression {
  return expr;
}

// See also:
//
// - Table of 113 common integrals (antiderivative tables):
// https://www.physics.umd.edu/hep/drew/IntegralTable.pdf
//
// - More extensive table:
// https://www.math.stonybrook.edu/~bishop/classes/math126.F20/CRC_integrals.pdf
//

const DERIVATIVES_TABLE = {
  Sin: ['Cos', '_'],
  Cos: ['Negate', ['Sin', '_']],
  Tan: ['Power', ['Sec', '_'], 2],
  Sec: ['Multiply', ['Tan', '_'], ['Sec', '_']],
  Csc: ['Multiply', ['Negate', ['Cot', '_']], ['Csc', '_']],
  Cot: ['Negate', ['Power', ['Csc', '_'], 2]],
  Arcsin: ['Power', ['Subtract', 1, ['Power', '_', 2]], ['Negate', 'Half']],
  Arccos: [
    'Negate',
    ['Power', ['Subtract', 1, ['Power', '_', 2]], ['Negate', 'Half']],
  ],
  Arctan: ['Power', ['Add', 1, ['Power', '_', 2]], -1],
  // d/dx arcsec(x) = 1 / (|x| * sqrt(x^2 - 1)), defined on |x| >= 1
  Arcsec: [
    'Divide',
    1,
    ['Multiply', ['Abs', '_'], ['Sqrt', ['Subtract', ['Power', '_', 2], 1]]],
  ],
  // d/dx arccsc(x) = -1 / (|x| * sqrt(x^2 - 1)), defined on |x| >= 1
  Arccsc: [
    'Negate',
    [
      'Divide',
      1,
      ['Multiply', ['Abs', '_'], ['Sqrt', ['Subtract', ['Power', '_', 2], 1]]],
    ],
  ],
  Arccot: ['Negate', ['Power', ['Add', 1, ['Power', '_', 2]], -1]],
  Sinh: ['Cosh', '_'],
  Cosh: ['Sinh', '_'],
  Tanh: ['Power', ['Sech', '_'], 2],
  // d/dx sech(x) = -tanh(x)*sech(x)
  Sech: ['Negate', ['Multiply', ['Tanh', '_'], ['Sech', '_']]],
  // d/dx csch(x) = -coth(x)*csch(x)
  Csch: ['Negate', ['Multiply', ['Coth', '_'], ['Csch', '_']]],
  Coth: ['Negate', ['Power', ['Csch', '_'], 2]],
  Arsinh: ['Power', ['Add', ['Power', '_', 2], 1], ['Negate', 'Half']],
  Arcosh: ['Power', ['Subtract', ['Power', '_', 2], 1], ['Negate', 'Half']],
  Artanh: ['Power', ['Subtract', 1, ['Power', '_', 2]], -1],
  // d/dx arsech(x) = -1 / (x * sqrt(1 - x^2))
  Arsech: [
    'Negate',
    [
      'Divide',
      1,
      ['Multiply', '_', ['Sqrt', ['Subtract', 1, ['Power', '_', 2]]]],
    ],
  ],
  // d/dx arcsch(x) = -1 / (|x| * sqrt(1 + x^2))
  Arcsch: [
    'Negate',
    [
      'Divide',
      1,
      ['Multiply', ['Abs', '_'], ['Sqrt', ['Add', 1, ['Power', '_', 2]]]],
    ],
  ],
  // d/dx arcoth(x) = 1 / (1 - x^2), same formula as Artanh on |x| > 1
  Arcoth: ['Power', ['Subtract', 1, ['Power', '_', 2]], -1],
  // Exp: ['Exp', '_'],   // Gets canonicalized to Power
  Ln: ['Divide', 1, '_'],
  Log: ['Power', ['Multiply', '_', ['Ln', '10']], -1],
  Sqrt: ['Multiply', ['Power', '_', ['Negate', 'Half']], 'Half'],
  // d/dx |x| = x/|x| = sign(x) for x ≠ 0 (undefined at x = 0)
  Abs: ['Sign', '_'],
  // Step functions: derivative is 0 almost everywhere (undefined at discontinuities)
  Floor: 0,
  Ceil: 0,
  Round: 0,
  Truncate: 0,
  Sign: 0,
  // https://proofwiki.org/wiki/Derivative_of_Error_Function
  Erf: [
    'Multiply',
    ['Divide', '2', ['Sqrt', 'Pi']],
    ['Exp', ['Negate', ['Square', '_']]],
  ],
  // https://proofwiki.org/wiki/Derivative_of_Gamma_Function
  // https://en.wikipedia.org/wiki/Gamma_function
  // d/dx Γ(x) = Γ(x)·ψ(x) where ψ is the digamma function
  Gamma: ['Multiply', ['Gamma', '_'], ['Digamma', '_']],
  // d/dx erfc(x) = -d/dx erf(x) = -2/√π * e^(-x²)
  Erfc: [
    'Negate',
    [
      'Multiply',
      ['Divide', 2, ['Sqrt', 'Pi']],
      ['Exp', ['Negate', ['Square', '_']]],
    ],
  ],
  // d/dx ln(Γ(x)) = ψ(x) (digamma function)
  GammaLn: ['Digamma', '_'],
  LogGamma: ['Digamma', '_'],
  // d/dx ψ(x) = ψ₁(x) (trigamma function)
  // https://en.wikipedia.org/wiki/Trigamma_function
  Digamma: ['Trigamma', '_'],
  // d/dn H_n = ψ₁(n+1), the derivative of ψ(n+1) + γ (one-argument form)
  HarmonicNumber: ['Trigamma', ['Add', '_', 1]],
  // d/dx ψ₁(x) = ψ⁽²⁾(x) — the polygamma ladder continues past Trigamma
  Trigamma: ['PolyGamma', 2, '_'],
  // d/dx W(x) = W(x)/(x·(1+W(x))) where W is the Lambert W function
  // https://en.wikipedia.org/wiki/Lambert_W_function#Derivative
  LambertW: [
    'Divide',
    ['LambertW', '_'],
    ['Multiply', '_', ['Add', 1, ['LambertW', '_']]],
  ],
  // d/dx S(x) = sin(πx²/2) where S is the Fresnel sine integral
  FresnelS: ['Sin', ['Multiply', ['Divide', 'Pi', 2], ['Square', '_']]],
  // d/dx C(x) = cos(πx²/2) where C is the Fresnel cosine integral
  FresnelC: ['Cos', ['Multiply', ['Divide', 'Pi', 2], ['Square', '_']]],
  // d/dx erfi(x) = (2/√π)·e^(x²) where erfi is the imaginary error function
  Erfi: ['Multiply', ['Divide', 2, ['Sqrt', 'Pi']], ['Exp', ['Square', '_']]],
  // d/dx Si(x) = sin(x)/x where Si is the sine integral
  SinIntegral: ['Divide', ['Sin', '_'], '_'],
  // d/dx Ci(x) = cos(x)/x where Ci is the cosine integral
  CosIntegral: ['Divide', ['Cos', '_'], '_'],
  // d/dx Shi(x) = sinh(x)/x where Shi is the hyperbolic sine integral
  SinhIntegral: ['Divide', ['Sinh', '_'], '_'],
  // d/dx Chi(x) = cosh(x)/x where Chi is the hyperbolic cosine integral
  CoshIntegral: ['Divide', ['Cosh', '_'], '_'],
  // d/dx Ei(x) = e^x/x where Ei is the exponential integral
  ExpIntegralEi: ['Divide', ['Exp', '_'], '_'],
  // d/dx li(x) = 1/ln(x) where li is the logarithmic integral
  LogIntegral: ['Divide', 1, ['Ln', '_']],
  // d/dx Ai(x) = Ai'(x); d/dx Bi(x) = Bi'(x)
  AiryAi: ['AiryAiPrime', '_'],
  AiryBi: ['AiryBiPrime', '_'],
  // From the Airy ODE y'' = x·y: d/dx Ai'(x) = x·Ai(x), d/dx Bi'(x) = x·Bi(x)
  AiryAiPrime: ['Multiply', '_', ['AiryAi', '_']],
  AiryBiPrime: ['Multiply', '_', ['AiryBi', '_']],
  // Note: Bessel functions (BesselJ, BesselY, BesselI, BesselK) have been
  // omitted from this table because their derivatives involve functions of
  // different orders (handled by a dedicated special-case block below). For
  // example, d/dx J_n(x) = (J_{n-1}(x) - J_{n+1}(x))/2.
  //
  // Similarly, Zeta, PolyGamma, and Beta derivatives are omitted because
  // they either don't have simple closed forms or involve the polygamma function
  // with varying orders.
};

/**
 * The partial derivatives of the special functions whose derivative is not a
 * unary formula (`DERIVATIVES_TABLE`): one entry per operand, `undefined` for
 * an operand with no closed form (`∂ₛζ(s, a)`), which keeps the inert
 * `Apply(Derivative(f, …), …)` of that slot, as Wolfram's `Zeta'[s]` does.
 * A rule answers only for the shapes it states.
 *
 * - `ErfInv`: `erf⁻¹′(x) = (√π/2)·e^(erf⁻¹(x)²)`, the inverse-function rule on
 *   `erf′(y) = (2/√π)e^(−y²)` (DLMF 7.2.1).
 * - `HurwitzZeta`, `LerchPhi` in `a`: `∂ₐΦ(z, s, a) = −s·Φ(z, s + 1, a)`, and
 *   `z·∂_zΦ = Φ(z, s − 1, a) − a·Φ(z, s, a)` (DLMF 25.11.17, 25.14.1).
 * - `Beta`: `∂ₐB(a, b) = B(a, b)(ψ(a) − ψ(a + b))`, symmetric in `b`.
 * - `LogBarnesG`, `BarnesG`: `(ln G)′(z) = (z − 1)ψ(z) − z + ½(1 + ln 2π)`.
 * - `EllipticK`, `EllipticE` (one operand, the parameter `m`):
 *   `E′ = (E − K)/(2m)` and `K′ = (E − (1 − m)K)/(2m(1 − m))` (DLMF 19.4.1).
 * - `ExpIntegralE(n, z)` has argument derivative `−Eₙ₋₁(z)`.
 * - `Hypergeometric1F1(a, b, z)` has argument derivative
 *   `(a/b)·₁F₁(a + 1; b + 1; z)`.
 * - `Hypergeometric2F1(a, b, c, z)` in `z`: `(ab/c)·₂F₁(a + 1, b + 1; c + 1; z)`
 *   (DLMF 15.5.1); the parameters keep the inert partial.
 * - `ClausenCl(n, θ)` for a literal order (`θ` in radians in every angular
 *   unit): `Cl₁′ = −½cot(θ/2)`, and
 *   `Clₙ′ = Clₙ₋₁` for an even `n`, `−Clₙ₋₁` for an odd one.
 * - `GammaRegularized(a, z)` in `z`: `∂_z Q(a, z) = −z^(a−1)e^(−z)/Γ(a)`
 *   (DLMF 8.8.13); the form `Q(a, z₀) − Q(a, z₁)` has the opposite partials in
 *   its two endpoints. The parameter keeps the inert partial.
 * - `BetaRegularized(x, a, b)` in `x`: `∂ₓIₓ(a, b) = x^(a−1)(1 − x)^(b−1)/B(a, b)`
 *   (DLMF 8.17.2); the form `I_z₁(a, b) − I_z₀(a, b)` has the opposite
 *   partials in its two endpoints. The parameters keep the inert partial.
 *
 * These two are the densities of the gamma, chi-square, beta, F and t
 * distributions, whose `CDF` expands to them.
 */
const SPECIAL_FUNCTION_PARTIALS: Record<
  string,
  (
    ce: Expression['engine'],
    ops: readonly Expression[]
  ) => (Expression | undefined)[] | undefined
> = {
  ErfInv: (ce, ops) =>
    ops.length !== 1
      ? undefined
      : [
          libraryExpr(ce, [
            'Multiply',
            ['Divide', ['Sqrt', 'Pi'], 2],
            ['Exp', ['Square', ['ErfInv', ops[0]]]],
          ]),
        ],
  HurwitzZeta: (ce, ops) =>
    ops.length !== 2
      ? undefined
      : [
          undefined,
          libraryExpr(ce, [
            'Negate',
            ['Multiply', ops[0], ['HurwitzZeta', ['Add', ops[0], 1], ops[1]]],
          ]),
        ],
  LerchPhi: (ce, ops) => {
    if (ops.length !== 3) return undefined;
    const [z, s, a] = ops;
    return [
      libraryExpr(ce, [
        'Divide',
        [
          'Subtract',
          ['LerchPhi', z, ['Subtract', s, 1], a],
          ['Multiply', a, ['LerchPhi', z, s, a]],
        ],
        z,
      ]),
      undefined,
      libraryExpr(ce, [
        'Negate',
        ['Multiply', s, ['LerchPhi', z, ['Add', s, 1], a]],
      ]),
    ];
  },
  Beta: (ce, ops) => {
    if (ops.length !== 2) return undefined;
    const [a, b] = ops;
    return [
      libraryExpr(ce, [
        'Multiply',
        ['Beta', a, b],
        ['Subtract', ['Digamma', a], ['Digamma', ['Add', a, b]]],
      ]),
      libraryExpr(ce, [
        'Multiply',
        ['Beta', a, b],
        ['Subtract', ['Digamma', b], ['Digamma', ['Add', a, b]]],
      ]),
    ];
  },
  LogBarnesG: (ce, ops) =>
    ops.length !== 1 ? undefined : [logBarnesGPrime(ce, ops[0])],
  BarnesG: (ce, ops) =>
    ops.length !== 1
      ? undefined
      : [
          libraryExpr(ce, [
            'Multiply',
            ['BarnesG', ops[0]],
            logBarnesGPrime(ce, ops[0]),
          ]),
        ],
  Hypergeometric1F1: (ce, ops) => {
    if (ops.length !== 3) return undefined;
    const [a, b, z] = ops;
    if (isNumber(b) && b.isInteger && b.re <= 0) return undefined;
    return [
      undefined,
      undefined,
      libraryExpr(ce, [
        'Multiply',
        ['Divide', a, b],
        ['Hypergeometric1F1', ['Add', a, 1], ['Add', b, 1], z],
      ]),
    ];
  },
  Hypergeometric2F1: (ce, ops) => {
    if (ops.length !== 4) return undefined;
    const [a, b, c, z] = ops;
    return [
      undefined,
      undefined,
      undefined,
      libraryExpr(ce, [
        'Multiply',
        ['Divide', ['Multiply', a, b], c],
        ['Hypergeometric2F1', ['Add', a, 1], ['Add', b, 1], ['Add', c, 1], z],
      ]),
    ];
  },
  EllipticK: (ce, ops) => {
    if (ops.length !== 1) return undefined;
    const m = ops[0];
    return [
      libraryExpr(ce, [
        'Divide',
        [
          'Subtract',
          ['EllipticE', m],
          ['Multiply', ['Subtract', 1, m], ['EllipticK', m]],
        ],
        ['Multiply', 2, m, ['Subtract', 1, m]],
      ]),
    ];
  },
  EllipticE: (ce, ops) => {
    if (ops.length !== 1) return undefined;
    const m = ops[0];
    return [
      libraryExpr(ce, [
        'Divide',
        ['Subtract', ['EllipticE', m], ['EllipticK', m]],
        ['Multiply', 2, m],
      ]),
    ];
  },
  ClausenCl: (ce, ops) => {
    if (ops.length !== 2) return undefined;
    const [n, theta] = ops;
    const order = isNumber(n) ? n.re : NaN;
    if (!Number.isInteger(order) || order < 1) return undefined;
    if (order === 1) {
      // `θ` is in radians whatever the angular unit; `Cot` reads its
      // argument in that unit, so the half angle is converted to it.
      const half: ExpressionInput =
        ce.angularUnit === 'rad'
          ? ['Divide', theta, 2]
          : ['Divide', ['Divide', theta, 2], angularChainFactor(ce)];
      return [
        undefined,
        libraryExpr(ce, ['Negate', ['Divide', ['Cot', half], 2]]),
      ];
    }
    const lower: ExpressionInput = ['ClausenCl', order - 1, theta];
    return [
      undefined,
      libraryExpr(ce, order % 2 === 0 ? lower : ['Negate', lower]),
    ];
  },
  // Differentiating e^(−zt) under the integral lowers the order by one.
  ExpIntegralE: (ce, ops) =>
    ops.length === 2
      ? [
          undefined,
          libraryExpr(ce, [
            'Negate',
            ['ExpIntegralE', ['Subtract', ops[0], 1], ops[1]],
          ]),
        ]
      : undefined,
  GammaRegularized: (ce, ops) => {
    if (ops.length !== 2 && ops.length !== 3) return undefined;
    const a = ops[0];
    // The density z^(a−1)e^(−z)/Γ(a), which is −∂_z Q(a, z).
    const density = (z: Expression): ExpressionInput => [
      'Divide',
      ['Multiply', ['Power', z, ['Subtract', a, 1]], ['Exp', ['Negate', z]]],
      ['Gamma', a],
    ];
    if (ops.length === 2)
      return [undefined, libraryExpr(ce, ['Negate', density(ops[1])])];
    return [
      undefined,
      libraryExpr(ce, ['Negate', density(ops[1])]),
      libraryExpr(ce, density(ops[2])),
    ];
  },
  BetaRegularized: (ce, ops) => {
    if (ops.length !== 3 && ops.length !== 4) return undefined;
    const [a, b] = ops.slice(-2);
    // The density x^(a−1)(1 − x)^(b−1)/B(a, b), which is ∂ₓIₓ(a, b).
    const density = (x: Expression): ExpressionInput => [
      'Divide',
      [
        'Multiply',
        ['Power', x, ['Subtract', a, 1]],
        ['Power', ['Subtract', 1, x], ['Subtract', b, 1]],
      ],
      ['Beta', a, b],
    ];
    if (ops.length === 3)
      return [libraryExpr(ce, density(ops[0])), undefined, undefined];
    return [
      libraryExpr(ce, ['Negate', density(ops[0])]),
      libraryExpr(ce, density(ops[1])),
      undefined,
      undefined,
    ];
  },
};

/** `(ln G)′(z) = (z − 1)ψ(z) − z + ½(1 + ln 2π)`, the derivative of `LogBarnesG`. */
function logBarnesGPrime(ce: Expression['engine'], z: Expression): Expression {
  return libraryExpr(ce, [
    'Add',
    ['Multiply', ['Subtract', z, 1], ['Digamma', z]],
    ['Negate', z],
    ['Divide', ['Add', 1, ['Ln', ['Multiply', 2, 'Pi']]], 2],
  ]);
}

/**
 * Scale a `DERIVATIVES_TABLE` formula for the engine's `angularUnit`.
 *
 * The table holds the RADIAN derivatives. In a non-radian unit, `Sin(x)`
 * denotes `sin(k·x)` (with `k = π/180` in degree mode), so its derivative
 * picks up the chain factor `k`; an inverse function returns an angle in the
 * current unit, so its derivative is divided by `k`. A no-op in radian mode
 * (and for every unit-independent head, hyperbolics included).
 *
 * The factor is EXACT (`π/180`, not `0.01745…`): the derivative is an
 * ordinary symbolic result and must not turn exact input into a float.
 */
function scaleForAngularUnit(
  formula: Expression,
  operator: string
): Expression {
  const ce = formula.engine;
  if (
    ce.angularUnit === 'rad' ||
    !(
      DIRECT_TRIG_OPERATORS.has(operator) ||
      INVERSE_TRIG_OPERATORS.has(operator)
    )
  )
    return formula;
  // The factor holds `Pi`.
  noteLibraryNameUse(ce, 'Pi');
  // `libraryFunction(ce, 'Multiply'|'Divide', …)`, not `.mul()`/`.div()`: the
  // formula can be a sum, and `mul()` would distribute over it.
  if (DIRECT_TRIG_OPERATORS.has(operator))
    return libraryFunction(ce, 'Multiply', [angularChainFactor(ce), formula]);
  return libraryFunction(ce, 'Divide', [formula, angularChainFactor(ce)]);
}

/**
 * The `DERIVATIVES_TABLE` formula `formula` with `arg` in place of each
 * `_`.
 *
 * A boxed `_` reads the current scope, where it can be a parameter that the
 * user wrote (`sin |> (_ => D(_(t), t))`), so the formula is boxed with a
 * name that has no definition. `arg` is substituted after the formula is
 * boxed, not before: the canonical form of the formula depends on its operands,
 * and with a matrix in place of `_`, `Power(_, -1)` is a matrix inverse, not a
 * reciprocal.
 */
function tableFormula(
  ce: Expression['engine'],
  formula: ExpressionInput,
  arg: Expression
): Expression {
  let hole = '_tableArgument';
  while (ce.lookupDefinition(hole)) hole += '_1';
  return libraryExpr(ce, nameArgument(formula, hole)).subs({ [hole]: arg });
}

function nameArgument(x: ExpressionInput, name: string): ExpressionInput {
  if (x === '_') return name;
  if (!Array.isArray(x)) return x;
  const [head, ...ops] = x as [string, ...ExpressionInput[]];
  return [head, ...ops.map((op) => nameArgument(op, name))];
}

/**
 * The derivatives of `DERIVATIVES_TABLE` that name a reciprocal or a quotient
 * of the sine and the cosine, written with the sine and the cosine only. They
 * have the same values, and are used only when a library given to the
 * constructor replaces an operator that the table formula names: `Sec` for the
 * derivative of `Tan`.
 */
const SINE_COSINE_DERIVATIVES: ReadonlyMap<string, ExpressionInput> = new Map<
  string,
  ExpressionInput
>([
  ['Tan', ['Power', ['Cos', '_'], -2]],
  ['Cot', ['Negate', ['Power', ['Sin', '_'], -2]]],
  ['Sec', ['Multiply', ['Sin', '_'], ['Power', ['Cos', '_'], -2]]],
  ['Csc', ['Negate', ['Multiply', ['Cos', '_'], ['Power', ['Sin', '_'], -2]]]],
  ['Tanh', ['Power', ['Cosh', '_'], -2]],
  ['Coth', ['Negate', ['Power', ['Sinh', '_'], -2]]],
  [
    'Sech',
    ['Negate', ['Multiply', ['Sinh', '_'], ['Power', ['Cosh', '_'], -2]]],
  ],
  [
    'Csch',
    ['Negate', ['Multiply', ['Cosh', '_'], ['Power', ['Sinh', '_'], -2]]],
  ],
]);

/** True when a head or a symbol of the table formula `formula` is a name that a
 * library given to the constructor replaces. */
function usesReplacedName(
  ce: Expression['engine'],
  formula: ExpressionInput | undefined
): boolean {
  if (ce._replacedLibraryNames.size === 0) return false;
  if (typeof formula === 'string') return ce._replacedLibraryNames.has(formula);
  return (
    Array.isArray(formula) &&
    (formula as ExpressionInput[]).some((x) => usesReplacedName(ce, x))
  );
}

/** The formula of the derivative of `operator` in `DERIVATIVES_TABLE`, or in
 * `SINE_COSINE_DERIVATIVES` when the first one uses a replaced name. */
function derivativeTableEntry(
  ce: Expression['engine'],
  operator: string
): ExpressionInput | undefined {
  const formula = DERIVATIVES_TABLE[
    operator as keyof typeof DERIVATIVES_TABLE
  ] as ExpressionInput | undefined;
  return usesReplacedName(ce, formula)
    ? (SINE_COSINE_DERIVATIVES.get(operator) ?? formula)
    : formula;
}

/**
 * The derivative of the unary function `operator` at `arg`, from the
 * derivative table, scaled for the engine's angular unit; `undefined` for a
 * head the table does not know, and for a formula that needs an operator that a
 * library given to the constructor replaces (`withoutReplacedOperators()`). The
 * formula is not evaluated, so an exact `arg` keeps an exact derivative (`ln
 * 10` stays symbolic). A step function (`Floor`, `Ceil`, `Round`, `Truncate`,
 * `Sign`) has the derivative `0`: its slope is zero almost everywhere.
 *
 * Used by the error propagation of a `Measurement` operand
 * (`partialDerivative()`, `library/measurement-arithmetic.ts`): the
 * first-order uncertainty of `f(a ± σ)` is `|f′(a)|·σ`, and this is `f′(a)`.
 */
export function unaryDerivativeFormula(
  ce: Expression['engine'],
  operator: string,
  arg: Expression
): Expression | undefined {
  const h = derivativeTableEntry(ce, operator);
  if (h === undefined) return undefined;
  return withoutReplacedOperators(ce, () =>
    scaleForAngularUnit(tableFormula(ce, h, arg), operator)
  );
}

/**
 * True if `sym` names a user-defined function whose body can be resolved by
 * applying the symbol to wildcards and evaluating. Two definition shapes
 * qualify: an operator definition (a bare `f(x) := …` assignment), or a value
 * definition whose value is a `Function` literal — a symbol declared with a
 * function type and then assigned, where declared-signature reconciliation
 * (engine-declarations.ts §6.3) keeps the literal as the symbol's value
 * instead of converting to an operator definition.
 */
function isUserFunction(sym: Expression): boolean {
  const opDef = sym.operatorDefinition;
  if (opDef !== undefined) {
    // A BUILTIN — its definition owned by the system scope (compared by
    // scope identity, so a user definition SHADOWING a builtin name still
    // qualifies) — is not a user function: applying it to wildcard symbols
    // and evaluating is at best a no-op, and for control structures it runs
    // an evaluate handler on nonsense operands (`Which(_1, …)` throws on a
    // non-boolean condition; `Loop(_1)` would spin until the deadline).
    //
    // A caller-supplied library (the constructor's `libraries` option) is
    // installed in the system scope too, so the scope test cannot tell its
    // operators from the builtins. The engine records their names in
    // `_customLibraryOperators`: such an operator is a user function, as it
    // is when it is declared with `ce.declare()`. A library loaded later with
    // `ce.loadLibrary()` is installed in the global scope, so the scope test
    // below already classifies its operators as user functions.
    if (!isSymbol(sym)) return true;
    if (sym.engine._customLibraryOperators.has(sym.symbol)) return true;
    const systemScope = sym.engine.contextStack[0]?.lexicalScope;
    const systemDef = systemScope?.bindings.get(sym.symbol);
    if (isOperatorDef(systemDef) && systemDef.operator === opDef) return false;
    // A copy or an extension of the builtin definition that keeps its
    // `evaluate`, `canonical`, `compile` and `derivative` handlers, its
    // `lazy` flag, what it maps and its `evaluateAsync` handler is the
    // builtin too (`isShadowOf()`, `library-shadowing.ts`). The test reads
    // the definition of `sym`, not the definition that the name has in the
    // current scope, which is another one for a symbol made in another scope.
    if (
      isOperatorDef(systemDef) &&
      !isShadowOf({ operator: opDef }, systemDef, { calculus: true })
    )
      return false;
    return true;
  }
  return userFunctionLiteral(sym) !== undefined;
}

/**
 * The function literal that defines the user function `fn`, or `undefined`
 * when it has none. A symbol declared with a function type and then assigned
 * a `Function` literal holds the literal as its value; a definition
 * `f(x) := …` keeps it on its operator definition (`_lambdaLiteral`). An
 * alias (`f := g`) denotes the literal of `g`, read through the binding of
 * its value (`functionLiteralOfSymbol()`).
 */
function userFunctionLiteral(fn: Expression): Expression | undefined {
  const value = fn.valueDefinition?.value;
  if (value !== undefined && isFunction(value, 'Function')) return value;
  return (
    fn.operatorDefinition?._lambdaLiteral ?? functionLiteralOfSymbol(value)
  );
}

/**
 * The body of the user function `fn` (a symbol for which
 * {@link isUserFunction} is true) with `args` in place of its parameters, or
 * `undefined` when no body is known.
 *
 * When the function has a literal ({@link userFunctionLiteral}), the
 * arguments replace the parameters in the body of the literal, and the body
 * is not evaluated. An evaluation would read the assigned value of a symbol
 * of the body: with `h := a ↦ a·x` and `x := 5`, the evaluated body of
 * `h(k)` is `5k`, and its derivative in `x` was 0. The derivative follows
 * the name `x` into the body of a called function whether or not `x` has a
 * value (user decision 2026-10-20), so `D(h(k), x)` is `k` in both cases.
 * The literal also lets a parameter used as a function name take a function
 * argument (`(f, a) ↦ f(a)` applied to `h` and `k` is `h(k)`; see
 * {@link partialFromFunctionLiteral}).
 *
 * A LAZY operator holds its operands: they are statements, conditions or
 * binders, not values. Its `evaluate` handler can run statements, throw on an
 * operand of an unexpected form, or loop until the deadline, so it is never
 * run. A lazy operator with no literal has no known body.
 *
 * Any other operator with no literal, or with a literal whose body cannot be
 * reduced to one expression (a block with control flow), is applied to
 * wildcards and the call is evaluated; the result is the body, unless it is
 * the same call again, and the arguments then replace the wildcards.
 *
 * A function that holds some of its operands is evaluated at `args`, with the
 * variable `v` kept as a name ({@link heldCallValue}).
 */
function userFunctionBody(
  fn: Expression,
  args: ReadonlyArray<Expression>,
  v: string
): Expression | undefined {
  const ce = fn.engine;
  const name = sym(fn)!;
  const literal = userFunctionLiteral(fn);
  if (literal !== undefined) {
    // With `dd(a) = \frac{d}{dx}(a x^3)`, no substitution puts the `x` of `dd(x)`
    // under the derivative.
    const names = boundVariableNames(literal);
    for (const [i, arg] of args.entries())
      if (names[i] && renamesReadVariable(literal, names[i], arg, names))
        return undefined;
    const body = partialFromFunctionLiteral(ce, literal, args);
    if (body !== undefined) return body;
  }
  if (fn.operatorDefinition?.lazy) return undefined;
  // The handler of a function that is not pure is not run: its value at
  // wildcards is not its body (`callsImpureHostOperator()`).
  if (isImpureHostDefinition(fn.operatorDefinition)) return undefined;
  if (holdsAnOperand(fn, args))
    return heldCallValue(ce.function(name, args), v);
  // A local function that calls itself has no name outside the function that
  // made it, so its body cannot be written here. At wildcards, the recursion
  // has no end. At arguments with no variable, it has one.
  if (
    literal !== undefined &&
    args.every((arg) => arg.symbols.length === 0) &&
    functionWithReachableNames(literal) === undefined
  ) {
    const call = ce.function(name, args);
    if (!call.isPure) return undefined;
    const value = call.evaluate();
    return value.operator === name ? undefined : value;
  }
  const wildcards =
    args.length === 1
      ? [ce.symbol('_')]
      : args.map((_, i) => ce.symbol(`_${i + 1}`));
  // An Epsil closure can have effects even when it has no host
  // definition. Only a pure call can supply a body by evaluation.
  const call = ce.function(name, wildcards);
  if (!call.isPure) return undefined;
  const body = call.evaluate();
  if (body.operator === name) return undefined;
  const map: Record<string, Expression> = {};
  wildcards.forEach((w, i) => {
    map[sym(w)!] = args[i];
  });
  return body.subs(map);
}

/** The function literal of `fn`, a function defined with `hold` or `bind`
 * parameters. Such a function has one clause. */
function holdFunctionLiteral(fn: Expression): Expression | undefined {
  const operator = fn.operatorDefinition;
  const clause = operator && multiClauseState({ operator })?.clauses[0];
  return clause?.hold === true ? clause.literal : undefined;
}

/** Whether the definition of `fn` states that it receives one of its operands
 * `args` unevaluated. */
function holdsAnOperand(
  fn: Expression,
  args: ReadonlyArray<Expression>
): boolean {
  const def = fn.operatorDefinition;
  return def?.operandRoles(args)?.some((role) => role !== 'value') === true;
}

/** The names that `expr` and the bodies of the functions that it calls read and
 * do not bind, each as a symbol with the binding of its occurrence: the scope of
 * the caller can give the same name to another variable.
 *
 * `checked` receives each such function that states no effect, for
 * `repeatsWithoutEffect()`: a write of a local in its body stays in the call,
 * and the names that the body reads are in the result. */
function namesReadBy(expr: Expression, checked: Set<unknown>): Expression[] {
  const ce = expr.engine;
  const read: Expression[] = [];
  // A set iterates over the literals added during the loop, each one once.
  const reachable = new Set([expr]);
  for (const root of reachable) {
    const free = new Set(root.references);
    const note = (name: Expression): void => {
      read.push(name);
      const def = readBinding(name);
      const operator = isOperatorDef(def) ? def.operator : undefined;
      const literals = operator
        ? [operator._lambdaLiteral, ...clauseLiterals(operator)]
        : [isValueDef(def) ? def.value.value : undefined];
      for (const literal of literals) {
        if (!isFunction(literal, 'Function')) continue;
        reachable.add(literal);
        const effects = operator
          ? operator.effects
          : literal._literalArrowEffects?.();
        if (isPureEffectSet(effects)) checked.add(operator ?? literal);
      }
    };
    rewriteWithBinders(
      root,
      (s, shadowed) => {
        if (free.has(s.symbol) && !shadowed?.has(s.symbol)) note(s);
        return s;
      },
      undefined,
      false,
      new Map(),
      (app, _ops, shadowed) => {
        // Its effect check refuses it.
        if (readsComputedName(app)) read.push(app);
        if (free.has(app.operator) && !shadowed?.has(app.operator))
          note(withCallableBinding(app, () => ce.symbol(app.operator)));
        return undefined;
      }
    );
  }
  return read;
}

/**
 * The value of `call`, a call of a function that holds an operand, with the
 * variable `v` and the variables of the enclosing operators kept as names. The
 * body can read the formula that it holds: with
 * `times(e, hold f, bind v) = e*D(f, v)`, `times(_1, _2, _3)` is 0, because `_2`
 * does not depend on `_3`, and `times(3, k^2*x, k)` is `6k*x`.
 *
 * `undefined` when the call, an argument or the body has an effect, and when the
 * value calls the function again: such a recursion can have no end.
 */
function heldCallValue(call: Expression, v: string): Expression | undefined {
  const ce = call.engine;
  // The body can read a variable that holds a random call.
  const checked = new Set<unknown>();
  const read = namesReadBy(call, checked);
  if (!repeatsWithoutEffect([call, ...read], checked)) return undefined;
  const value = withValueShield(ce, [v, ...enclosingVariableNames(ce)], () =>
    call.evaluate()
  );
  // The value depends on the variables that the body reads, which the
  // dependencies of `call` do not hold.
  noteHiddenValueRead();
  noteStateReads(undefined);
  return containsOperator(value, call.operator) ? undefined : value;
}

/**
 * `expr` with each call of a user function that reads one of the `names`
 * replaced by its value, with the `names` shielded. The value holds the values
 * of the parameters and the locals that the function reads, also when its body
 * has several statements and cannot be written in place of the call: with
 * `g(c) = { let f = z => { let w = z; w*c }; D(f(x), x) }`, the `f(x)` of
 * `g(x)` is `x*x`.
 *
 * The variable of a derivative inside `expr` is shielded too, and does not
 * capture a name of the value: the `x` of the value is that variable, as in
 * `D(D(f(x), x), x)`.
 *
 * `enclosing` holds the names bound around `expr`.
 *
 * A call is kept when its function is recursive, not pure or has no function
 * literal, and when its value holds a function: that function reads the
 * locals of the call. It is also kept when a name of an argument is the
 * variable of a derivative or an indefinite integral of the function, as in
 * `dd(x)` with `dd(a) = D(a*x^3, x)`: the two variables cannot be told apart.
 */
export function withEvaluatedCalls(
  expr: Expression,
  names: ReadonlyArray<string>,
  enclosing?: ReadonlySet<string>
): Expression {
  const ce = expr.engine;
  const inner = innerPointVariables(expr);
  const shielded = [...new Set([...names, ...inner])];
  return rewriteWithBinders(
    expr,
    (s) => s,
    enclosing,
    false,
    undefined,
    (app, args, shadowed) => {
      const read = namesReadByCalledFunctions(app);
      if (!shielded.some((name) => read.has(name))) return undefined;
      // A binder that was not renamed would capture a name of the value.
      if (
        shadowed &&
        [...read].some((name) => shadowed.has(name) && !inner.has(name))
      )
        return undefined;
      return withCallableBinding(app, () => {
        const fn = ce.symbol(app.operator);
        if (!isUserFunction(fn) || isRecursiveUserFunction(fn))
          return undefined;
        // A protocol member and a host function have no literal.
        if (userFunctionLiteral(fn) === undefined) return undefined;
        const call = ce.function(app.operator, [...args]);
        return shieldedCallValue(call, fn, args, shielded);
      });
    },
    renamedCapturingBinder
  );
}

/**
 * The value of `call`, a call of the function `fn` with the arguments `args`,
 * with the names `shielded` and the variables `definitions` kept as names.
 * `undefined` when the value cannot be put in the place of the call: see
 * {@link withEvaluatedCalls}.
 */
function shieldedCallValue(
  call: Expression,
  fn: Expression,
  args: ReadonlyArray<Expression>,
  shielded: ReadonlyArray<string>,
  definitions?: ReadonlySet<object>,
  hasEnded = false
): Expression | undefined {
  const clashes = (e: Expression) =>
    [...(pointVariableNames(e) ?? [])].some((name) =>
      args.some((arg) => arg.has(name))
    );
  if (reaches(fn, clashes) || !call.isPure) return undefined;
  const value = withValueShield(
    call.engine,
    shielded,
    () => call.evaluate(),
    hasEnded ? 'ended' : undefined,
    definitions
  );
  return value.operator === call.operator ||
    holdsFunctionValue(value) ||
    reaches(value, clashes)
    ? undefined
    : value;
}

/** Whether the activation that the current scope reads the variable `def` in is
 * the one of a call that is running. */
function isRunningVariable(ce: Expression['engine'], def: object): boolean {
  for (let s: Scope | null = ce.context.lexicalScope; s; s = s.parent)
    if (activationValuesOf(s)?.has(def))
      return ce._evalContextStack.some((x) => x.lexicalScope === s);
  return false;
}

/**
 * The value of `call`, a call of the recursive function `fn` with the arguments
 * `args`, with the variables `names` kept as names: with
 * `p(n) = if n <= 0 { 1 } else { x * p(n - 1) }`, `p(3)` is `x^3`. The body of
 * `fn` cannot be written in the place of the call, because it holds `fn` again.
 *
 * `undefined` when the recursion does not end, as in `p(k)`: the value then holds
 * a call of the same kind.
 */
function recursiveCallValue(
  call: Expression,
  fn: Expression,
  args: ReadonlyArray<Expression>,
  names: ReadonlyArray<string>
): Expression | undefined {
  const ce = call.engine;
  const literal = isFunction(fn, 'Function') ? fn : userFunctionLiteral(fn);
  const home = isFunction(literal) ? literal.op1.localScope?.parent : undefined;
  // The variables of the enclosing call that a local function reads.
  const own = new Map<string, object>();
  // Whether that call has ended, as in a function that it returned.
  let ownHasEnded = false;
  // Each variable with one of the names. A function that the body calls can read
  // another one than the body does, such as the global variable.
  const definitions = new Set<object>();
  for (const name of names) {
    let isNearest = true;
    for (let scope = home; scope; scope = scope.parent ?? undefined) {
      const binding = scope.bindings.get(name);
      if (binding === undefined) continue;
      if (isValueDef(binding)) {
        if (isNearest && isActivatedDefinition(binding.value)) {
          own.set(name, binding.value);
          ownHasEnded ||= !isRunningVariable(ce, binding.value);
        }
        if (!binding.value.isConstant) definitions.add(binding.value);
      }
      isNearest = false;
    }
  }
  const hasEnded = localFunctionSource(fn) !== undefined || ownHasEnded;
  let value: Expression | undefined;
  try {
    value = shieldedCallValue(call, fn, args, names, definitions, hasEnded);
  } catch (e) {
    if ((e as { cause?: unknown }).cause !== 'recursion-depth-exceeded')
      throw e;
  }
  if (value === undefined || !value.isValid) return undefined;
  if (callsRecursiveReader(value, names)) return undefined;
  // A call that was not made can hold a copy of the function with the values of
  // the variables of the ended call in place of their names.
  const isUnmadeCall = (e: Expression) =>
    isFunction(e, 'Apply') && isFunction(e.op1, 'Function');
  if (value.subexpressions.some(isUnmadeCall)) return undefined;
  // A function that a local function gets from its caller reads the names of the
  // caller: in `g(t => t * x, 7)`, that `x` is not the variable `x` of `g`.
  const isOther = (e: Expression) => {
    if (!isSymbol(e) || !own.has(e.symbol)) return false;
    const def = e.valueDefinition;
    return def !== own.get(e.symbol) && !isBinderVariable(def);
  };
  if (value.subexpressions.some(isOther)) return undefined;
  if (!hasEnded) return value;
  return value.subs(
    Object.fromEntries([...own.keys()].map((name) => [name, ce.symbol(name)]))
  );
}

/**
 * The derivative in `v` of `call`, a call of the function `fn` that is recursive
 * and reads `v` in its body: the derivative of its value
 * ({@link recursiveCallValue}). The chain rule has no term for such a read.
 */
function differentiateRecursiveCall(
  call: Expression & FunctionInterface,
  fn: Expression,
  args: ReadonlyArray<Expression>,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined {
  const names = [v, ...enclosingVariableNames(call.engine)];
  const value = recursiveCallValue(call, fn, args, names);
  // The value depends on the variables that the body reads, which the
  // dependencies of `call` do not hold.
  noteHiddenValueRead();
  noteStateReads(undefined);
  if (value === undefined) return undefined;
  recordD(trace, call, v, 'derivative.expand-definition', () =>
    dPlaceholder(value, v)
  );
  return differentiate(value, v, depth + 1, trace);
}

/**
 * The derivative formula `expr` in the variables `names` with each application of
 * a recursive local function that reads one of the variables replaced by its value
 * ({@link recursiveCallValue}). The variables of the derivatives inside `expr` are
 * kept as names too. An application with no such value is kept, and so are all of
 * them when `expr` has a binder other than a derivative ({@link derivativeNames}).
 */
export function withRecursiveCallValues(
  expr: Expression,
  names: ReadonlyArray<string>
): Expression {
  const inner = derivativeNames(expr);
  if (inner === undefined) return expr;
  const variables = [...new Set([...names, ...inner])];
  return rewriteWithBinders(
    expr,
    (s) => s,
    undefined,
    false,
    undefined,
    (app, args) => {
      if (!isLocalApplication(app)) return undefined;
      const [fn, ...rest] = args;
      return isFunction(fn, 'Function') &&
        callsRecursiveReader(fn.op1, variables)
        ? recursiveCallValue(app, fn, rest, variables)
        : undefined;
    }
  );
}

/** Whether `expr` applies a local function whose call has ended. */
function isLocalApplication(expr: Expression): boolean {
  return (
    isFunction(expr, 'Apply') && localFunctionSource(expr.op1) !== undefined
  );
}

/**
 * The variables of the derivatives in `expr`, also of one taken at a point, as in
 * `EvaluateAt(x ↦ D(f, x), 7)`. `undefined` when `expr` has another binder: a
 * function that is applied below it can read a name that this binder has too (the
 * variable of an integral), or one that is not a variable (the index of a `Sum`).
 * The binders in the local functions that `expr` applies do not count.
 */
function derivativeNames(expr: Expression): ReadonlySet<string> | undefined {
  const points = new Set<string>();
  const bound = new Set<string>();
  const formulas = new Set<Expression>();
  const pending: Expression[] = [expr];
  const visited = new Set<Expression>();
  for (let e = pending.pop(); e; e = pending.pop()) {
    if (visited.has(e) || !isFunction(e) || e._numericStore !== undefined)
      continue;
    visited.add(e);
    const isPoint = e.operator === 'D';
    if (isPoint)
      for (const name of pointVariableNames(e) ?? []) points.add(name);
    if (
      (isPoint || e.operator === 'EvaluateAt') &&
      isFunction(e.op1, 'Function')
    ) {
      formulas.add(e.op1).add(e.op1.op1);
      for (const name of ownBoundNames(e.op1)) bound.add(name);
    }
    if (!formulas.has(e))
      for (const name of ownBoundNames(e))
        if (!isPoint || !points.has(name)) return undefined;
    for (const op of isLocalApplication(e) ? e.ops.slice(1) : e.ops)
      pending.push(op);
  }
  return [...bound].every((name) => points.has(name)) ? points : undefined;
}

/** Whether `expr` can call a recursive user function that reads one of the
 * `names` in its body. */
function callsRecursiveReader(
  expr: Expression,
  names: ReadonlyArray<string>
): boolean {
  const readsName = (e: Expression) => {
    const read = namesReadByCalledFunctions(e);
    return names.some((name) => read.has(name));
  };
  return (
    readsName(expr) &&
    reaches(
      expr,
      () => false,
      (callee) =>
        isUserFunction(callee) &&
        isRecursiveUserFunction(callee) &&
        readsName(callee)
    )
  );
}

/**
 * `read(expr)`, where `read` puts the bodies of the called functions in the
 * formula `expr`, with the values of the coefficients of the formula visible to
 * these bodies. The result of `read` is given back when it is `null` or
 * `undefined`.
 *
 * A coefficient that is written in the formula stays a name, but a body that
 * reads the same variable reads its value: with
 * `g(a) = { let c = a; let f = z => z + c; D(f(x) + c, x) }`, the formula of
 * `g(x)` is `x + x + c`. Both occurrences have one definition, so the written
 * coefficients have temporary names while `read` runs.
 *
 * `null` when a called function has a derivative or an indefinite integral in a
 * variable with the name of a coefficient: that variable cannot be told apart
 * from the coefficient in an argument of the call.
 */
export function withCoefficientsApart(
  expr: Expression,
  read: (expr: Expression) => Expression | null | undefined
): Expression | null | undefined {
  const ce = expr.engine;
  const written: Record<string, Expression> = {};
  const result = inFormulaCaller(() => {
    // The temporary name of each coefficient, by its definition.
    const temporaries = new Map<object, string>();
    const names = new Set<string>();
    ce.pushScope();
    try {
      const apart = rewriteWithBinders(expr, (symbol) => {
        const def = valueDefinitionOfOccurrence(symbol);
        if (!def || !isEnclosingCoefficient(def) || valueIsHidden(def))
          return symbol;
        let name = temporaries.get(def);
        if (name === undefined) {
          name = ce.temporaryName('coefficient', expr);
          ce.declare(name, def.type.type);
          temporaries.set(def, name);
          written[name] = symbol;
          names.add(symbol.symbol);
        }
        return ce.symbol(name);
      });
      const result = read(apart);
      if (!result) return result;
      if (names.size > 0) {
        const own = new Set(apart.subexpressions);
        const clashes = (e: Expression) =>
          !own.has(e) &&
          [...(pointVariableNames(e) ?? [])].some((name) => names.has(name));
        if (reaches(apart, clashes)) return null;
      }
      return result === apart ? expr : result;
    } finally {
      ce.popScope();
    }
  });
  // The names are put back with the values of the coefficients hidden again.
  if (!result || result === expr || Object.keys(written).length === 0)
    return result;
  return result.subs(written);
}

/**
 * The equation `expr` with the calls that read one of the unknowns `names`
 * replaced by their bodies, when a body reads one of the `coefficients` too
 * (`withCoefficientsApart()`): with `c := x` and `f := z ↦ z + c`, the equation
 * `f(x) + c = 4` is `x + x + c = 4`. `undefined` when there is no such call, and
 * `null` when one cannot be replaced.
 */
export function readCoefficientsOfCalls(
  expr: Expression,
  names: ReadonlyArray<string>,
  coefficients: ReadonlyArray<string>
): Expression | null | undefined {
  // Without a coefficient in a body, the solver reads the calls itself.
  const read = namesReadByCalledFunctions(expr);
  if (!coefficients.some((name) => read.has(name))) return undefined;
  return withCoefficientsApart(expr, (formula) => {
    const hidden = namesReadByCalledFunctions(formula, false, 'values');
    return names.some((name) => hidden.has(name))
      ? expandHiddenReads(formula, names, false)
      : undefined;
  });
}

/** `expr` with the calls that read one of the `names` through a stored formula
 * replaced (`expandFormulaCalls()`, `library/calculus-formulas.ts`), or `null` when one cannot be. */
export function expandHiddenReads(
  expr: Expression,
  names: readonly string[],
  derivative: boolean
): Expression | null {
  const read = (formula: Expression): Expression | null => {
    const result = readValuesAndCalls(formula, names, 'calculus');
    return result && holdsUnreadValue(result, names) ? null : result;
  };
  let expanded = read(expr);
  // A body of several statements cannot be written in place of its call, and a
  // value cannot be read under a nested operator in its variable. For a
  // derivative, the value of the call can.
  if (expanded === null) {
    const evaluated = derivative
      ? withEvaluatedCalls(expr, names)
      : withEvaluatedCallsInDerivatives(expr, names);
    if (evaluated !== expr) expanded = read(evaluated);
  }
  // A call that binds the point variable as a parameter can remain
  // unchanged: fp(x) with fp := x ↦ D(x³, x). Renaming the inner x
  // before the substitution would give the derivative zero.
  if (derivative && expanded !== null) {
    const left = namesReadByCalledFunctions(expanded, false, 'derivative');
    if (names.some((name) => left.has(name))) return null;
  }
  return expanded;
}

/**
 * Whether `expr`, a formula whose written coefficients have temporary names
 * (`withCoefficientsApart()`), holds the name of a coefficient that a called body
 * brought in and whose value reads one of the `names` or the variable of a nested
 * operator. Such a name is left under a binder of a name of the value: with
 * `c := k*x` and `f := z ↦ Σ_{k=1}^{2} k·c·z`, the `c` of `f` stays under the sum.
 * It would be taken for the written `c`.
 */
function holdsUnreadValue(
  expr: Expression,
  names: ReadonlyArray<string>
): boolean {
  const variables = new Set([...names, ...innerPointVariables(expr)]);
  return expr.subexpressions.some((e) => {
    if (!isSymbol(e)) return false;
    const def = valueDefinitionOfOccurrence(e);
    return (
      def !== undefined &&
      isEnclosingCoefficient(def) &&
      !valueIsHidden(def) &&
      resolveBoundSymbols(e, variables, undefined, undefined, true) !== e
    );
  });
}

/** `node` with new names for the variables that would capture a name read by a
 * call below it, or `undefined` when there is none. The variable of a calculus
 * operator is not renamed: it is the name that the call reads. */
function renamedCapturingBinder(node: Expression): Expression | undefined {
  if (isFormulaHead(node.operator)) return undefined;
  const renamed = renameBinderCapturingCalls(node);
  return renamed === node ? undefined : renamed;
}

/**
 * `expr` with {@link withEvaluatedCalls} applied to each `D` inside it, as in
 * `integrate(D(f(x), x), (x, 0, 1))`.
 */
export function withEvaluatedCallsInDerivatives(
  expr: Expression,
  names: ReadonlyArray<string>
): Expression {
  return rewriteWithBinders(
    expr,
    (s) => s,
    undefined,
    false,
    undefined,
    undefined,
    (node, shadowed) => {
      if (node.operator !== 'D') return renamedCapturingBinder(node);
      const evaluated = withEvaluatedCalls(node, names, shadowed);
      return evaluated === node ? undefined : evaluated;
    }
  );
}

/** The variables of the derivatives and the indefinite integrals written in
 * `expr`, without a name that another binder of `expr` (a `Sum`, a function
 * literal) binds too: that binder can capture the name. */
function innerPointVariables(expr: Expression): ReadonlySet<string> {
  const points = new Set<string>();
  const others = new Set<string>();
  const visited = new Set<Expression>();
  const formulas = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (!isFunction(e) || e._numericStore !== undefined) continue;
    const point = pointVariableNames(e);
    for (const name of point ?? []) points.add(name);
    if (point !== undefined && isFunction(e.op1, 'Function'))
      formulas.add(e.op1).add(e.op1.op1);
    if (!formulas.has(e))
      for (const name of ownBoundNames(e))
        if (!point?.has(name)) others.add(name);
    pending.push(...e.ops);
  }
  for (const name of others) points.delete(name);
  return points;
}

/** Whether `expr` holds a function literal that is not the formula of a
 * calculus operator. */
function holdsFunctionValue(expr: Expression): boolean {
  const visited = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (isDictionary(e)) pending.push(...e.values);
    if (!isFunction(e) || e._numericStore !== undefined) continue;
    if (e.operator === 'Function') return true;
    const [first, ...rest] = e.ops;
    pending.push(...rest);
    if (isFormulaHead(e.operator) && isFunction(first, 'Function'))
      pending.push(first.op1);
    else if (first !== undefined) pending.push(first);
  }
  return false;
}

/**
 * Whether the definition of the user function `fn` calls `fn` again: the
 * body of its literal reaches the function (`reachesUserFunction()`), as in
 * `f(x) := x·f(x − 1)`, two functions that call each other, or
 * `F(x) := G(F, x)`. Such a function is not expanded in a derivative: its
 * derivative would hold `f(x − 1)` too, and the final evaluation of the
 * derivative at a symbolic `x` would never end (it stops at the recursion
 * limit with an error). The call keeps the chain rule, `f′(x)`, as it did
 * when the body was found by an evaluation, which gave the same call back.
 *
 * The test reads the definition, not the call: `h(h(x))` is not recursive,
 * and both calls are expanded. A function with no literal is not tested
 * here; its body is found by an evaluation (`userFunctionBody()`).
 */
function isRecursiveUserFunction(fn: Expression): boolean {
  const name = sym(fn);
  const literal = userFunctionLiteral(fn);
  if (name === undefined || literal === undefined || !isFunction(literal))
    return false;
  return reachesUserFunction(literal.op1, name);
}

/** Whether `expr` has a subexpression that is the same as `node`. */
function containsSame(expr: Expression, node: Expression): boolean {
  if (expr.isSame(node)) return true;
  return isFunction(expr) && expr.ops.some((x) => containsSame(x, node));
}

/**
 * The per-function cache behind {@link derivative}: for one function literal
 * and one differentiation variable, the chain of RAW iterates
 * (`iterates[k]` is `differentiate` applied `k` times, `iterates[0]` the body
 * the chain starts from) and the FINISHED result of each order (the iterate
 * with the closing `simplify()` of order >= 2 applied).
 *
 * Only a request made inside a constant fold of `simplify()` fills
 * `iterates` (sub-keys that end in `:raw`), with the state each step read
 * in `iterateReads`. Outside a fold, each
 * intermediate derivative is simplified before it is differentiated again,
 * so an iterate depends on the state of the engine like a finished result
 * does. Such iterates are not cached: a request starts from the finished
 * result of the highest valid lower order, and the dependencies of a
 * finished result include the symbols of every intermediate derivative that
 * was simplified to compute it.
 *
 * The two halves are guarded on DIFFERENT engine counters, because they read
 * different state:
 *
 * - `semanticVersion` is the engine's `_semanticVersion` at the time the
 *   entry was filled, and guards the raw iterates. Differentiating a body
 *   expands the definitions of the other user functions it calls, so a cached
 *   derivative is stale as soon as ANY definition changes; the whole entry is
 *   dropped when the version moves. A reassignment of the function itself is
 *   caught twice over — it bumps that version AND installs a fresh literal,
 *   which is the map's key.
 * - each finished result additionally carries the `generation` it was
 *   simplified under (`ce._cacheGeneration()`: the `any` invalidation axis
 *   plus the fact-suppression bit). The closing `simplify()` reads declared
 *   types and assumptions, and a declaration or a type write advances the
 *   `any` axis WITHOUT advancing the semantic one — writing `integer` onto a
 *   free symbol of the body turns `6x·sin(πb)` into `0`, and the entry filled
 *   before that write must not answer after it. Only the simplify is redone:
 *   the raw iterates are what the differentiation cost buys.
 *
 *   The `any` axis also advances on every call of a user function: the call
 *   declares the function's parameters in a new activation scope. So a
 *   generation match alone misses at every point of
 *   `Apply(Derivative(f, 3), x).N()` evaluated at many points, and each point
 *   did the closing `simplify()` again. A finished result therefore also
 *   records the definitions of the symbols the simplify read (`deps`, see
 *   {@link FinishedDerivative}). When the generation moved but the semantic
 *   version did not (that is checked by the entry), the fact-suppression bit
 *   is the same, and every recorded definition is still the one its symbol
 *   is bound to with the same `_writeVersion`, the result is still valid: a
 *   type write, an inference that narrows a symbol and a value write each
 *   bump the `_writeVersion` of the definition they change, and a
 *   redeclaration replaces the definition. The result is then stamped with
 *   the current generation.
 *
 *   There is one exception to "a value write bumps the `_writeVersion`": inside
 *   a call of a user function, a parameter of that function reads its value
 *   from the call frame's parameter ACTIVATION, a separate definition that
 *   each call declares and writes directly, with no `_writeVersion` bump. So
 *   a result is recorded without `deps` (valid only at its exact generation)
 *   when one of its symbols reads its value from a definition other than the
 *   one it is bound to, which is the case for such a parameter.
 */
type DerivativeChainCache = {
  semanticVersion: number;
  /** The engine's `_definitionVersion` when the entry was filled. A retype
   * of a symbol (a write to the type of its definition) moves neither the
   * semantic version nor, for a symbol that the closing simplification
   * removed, a recorded dependency; it moves this version. A chain step
   * that read the old type (`Element(b, Integers)` with `b` an integer) is
   * not used after it. */
  definitionVersion: number;
  iterates: Map<string, (Expression | undefined)[]>;
  /** For each chain of `iterates`, the state that the differentiation step
   * which built `iterates[k]` read (`iterateReads[k]`; index 0 is empty). A
   * raw iterate can hold the result of a nested request (the evaluation of
   * a nested `Derivative`), whose value depends on that state. A request
   * that reuses `iterates[k]` adds the reads of steps 1 to k to its own. */
  iterateReads: Map<string, StateReads[]>;
  results: Map<string, Map<number, FinishedDerivative>>;
  /** The `generation` of the finished result that {@link derivative} last
   * returned from this entry, from the cache or newly recorded. It is
   * `undefined` until `derivative()` returns such a result.
   * `memoizedDerivativeResult` reads it. */
  lastFinishedGeneration?: number;
  /** The `any` invalidation axis at which that same finished result was
   * recorded or last validated. `memoizedDerivativeResult` orders results in
   * time by it: the axis only increases, where the composite generation
   * does not (inside a value shield it is a shield key, minted again — more
   * negative — at each advance of the axis; see
   * `IComputeEngine._cacheGeneration()`). */
  lastFinishedAny?: number;
  /** The `deps` of that same finished result. */
  lastFinishedDeps?: SymbolDependency[];
  /** When that same finished result is a decline: an order at or below the
   * order of the request that also declines in the state the result
   * describes. It is the order of the step that found no derivative when
   * that step came before the last one (`f'''` stops at the step of `f'`),
   * or the order of the recorded decline the request started from;
   * otherwise the order of the request. It is `undefined` when the result is
   * a derivative. `memoizedDerivativeResult` reads it. */
  lastFinishedDeclinedAt?: number;
};

/**
 * One finished derivative (see {@link DerivativeChainCache}).
 *
 * `deps` holds, for each symbol node of the expression the closing
 * `simplify()` read, the definition the node is bound to and the
 * `_writeVersion` of that definition when the result was recorded. It is
 * `undefined` when the expression holds a node whose state cannot be
 * validated this way (an unbound symbol, whose meaning can change when the
 * name is declared later, or a node that is not a number, string, symbol or
 * function expression). Then only an exact generation match validates the
 * result.
 */
type FinishedDerivative = {
  generation: number;
  /** The `any` axis at `generation`: see `DerivativeChainCache.lastFinishedAny`. */
  any: number;
  value: Expression | undefined;
  deps?: SymbolDependency[];
  /** In an entry of `memoizedDerivativeResult`: the value is `undefined`
   * because {@link derivative} found no derivative of this order. Every
   * higher order then declines too, in the same state. A decline for
   * another reason (the closed form still holds a `D`, say) does not carry
   * this mark: such a reason can go away at a higher order. */
  differentiationDeclined?: true;
  /** In an entry of {@link derivative}: the type of the definition of the
   * variable of differentiation at the start of the request that computed
   * the result, or `undefined` when no definition was in scope. A later
   * request that differentiates with respect to a new definition of the
   * variable uses the result only when that definition has this type at the
   * start of that request (see `finishedOverNewVariable()`). */
  variableType?: string;
};

/** A symbol node, the definition it is bound to (the inner value or operator
 * definition, which a redeclaration replaces) and the `_writeVersion` of that
 * definition (0 for an operator definition, which has none: a redefinition
 * of a function advances the semantic version instead). */
type SymbolDependency = [node: Expression, def: object, version: number];

/** The definition `node` is bound to now, or `undefined` when it is unbound. */
function boundDefinition(node: Expression): object | undefined {
  return node.valueDefinition ?? node.operatorDefinition;
}

/**
 * The symbol dependencies of `expr` (see {@link FinishedDerivative}), or
 * `undefined` when one of its nodes cannot be validated by its definition.
 */
function symbolDependencies(
  ...exprs: (Expression | undefined)[]
): SymbolDependency[] | undefined {
  const deps: SymbolDependency[] = [];
  const seen = new Set<Expression>();
  const visit = (e: Expression): boolean => {
    if (isNumber(e) || isString(e)) return true;
    if (isSymbol(e)) {
      if (seen.has(e)) return true;
      seen.add(e);
      const def = boundDefinition(e);
      if (def === undefined) return false;
      if (!readsOwnDefinition(e, e.symbol)) return false;
      deps.push([e, def, e.valueDefinition?._writeVersion ?? 0]);
      return true;
    }
    if (isFunction(e)) return e.ops.every(visit);
    return false;
  };
  for (const expr of exprs)
    if (expr !== undefined && !visit(expr)) return undefined;
  return deps;
}

/**
 * Does the symbol node `node` read its value from the definition it is bound
 * to (`node.valueDefinition`) in the current context? It does not inside a
 * call of a user function when the node is a parameter of that function: the
 * read goes to the call frame's parameter ACTIVATION, a separate definition
 * that each call declares anew and writes without bumping any
 * `_writeVersion` (see `valueDefinitionInContext` in
 * `boxed-expression/binders.ts`). It also does not when the scope chain
 * holds another binding of the name that intercepts the read.
 */
function readsOwnDefinition(node: Expression, name: string): boolean {
  const own = node.valueDefinition;
  const read = valueDefinitionInContext(node.engine, name, own);
  return read === undefined || read === own;
}

/** Is every definition recorded in `deps` still the one its symbol is bound
 * to, unchanged since it was recorded? */
function symbolDependenciesValid(deps: SymbolDependency[]): boolean {
  for (const [node, def, version] of deps) {
    if (boundDefinition(node) !== def) return false;
    if ((node.valueDefinition?._writeVersion ?? 0) !== version) return false;
    // A result recorded where the node read its own definition is not served
    // where it reads another one, such as a parameter activation.
    if (isSymbol(node) && !readsOwnDefinition(node, node.symbol)) return false;
  }
  return true;
}

/**
 * Cached derivative chains, keyed by the FUNCTION LITERAL the derivative is
 * taken of. The literal is the right lifetime: assigning a new body to `f`
 * replaces the definition's `_lambdaLiteral` object, so the previous chain
 * becomes unreachable and is collected with it.
 *
 * The cache is what makes an n-th derivative cost one differentiation step
 * rather than n: `Derivative(f, 3)` continues the chain `Derivative(f, 2)`
 * left behind. It also serves the compile path, which asks for the same
 * closed form twice — once when the reference analysis probes whether the
 * `Derivative` head lowers, once when the
 * code is emitted.
 */
const derivativeChains = new WeakMap<Expression, DerivativeChainCache>();

/**
 * The cache key for differentiating `fn`: the function literal it resolves
 * to, or `undefined` when there is none to key on (a builtin operator symbol
 * such as `Sin`, whose derivative is a table lookup and costs nothing to
 * redo).
 */
function derivativeChainKey(fn: Expression): Expression | undefined {
  if (isFunction(fn, 'Function')) return fn;
  if (isSymbol(fn)) {
    // An operator whose definition has a `derivative` key is differentiated
    // through the key, not through its function literal (see
    // `derivative()`). A chain keyed on that literal would be the derivative
    // of the literal's body, so there is no key to cache on.
    if (fn.operatorDefinition?.derivative !== undefined) return undefined;
    const literal = fn.operatorDefinition?._lambdaLiteral;
    if (isFunction(literal, 'Function')) return literal;
  }
  return undefined;
}

/**
 * The finished result of order `order` for `subKey` in `cache`, or
 * `undefined` when there is none. A finished result is returned only when it
 * is valid in the engine state in force now: it was recorded at the current
 * generation, or its symbol dependencies are unchanged (see the comment of
 * `DerivativeChainCache`), in which case it is stamped with the current
 * generation. The `value` of the returned record can be `undefined`: that is
 * a cached decline.
 */
function finishedDerivative(
  ce: Expression['engine'],
  cache: DerivativeChainCache | undefined,
  subKey: string,
  order: number,
  variable?: string
): FinishedDerivative | undefined {
  const finished = cache?.results.get(subKey)?.get(order);
  if (finished === undefined) return undefined;
  // The dependencies are checked even when the generation matches: a write
  // to a definition that reports no state event still bumps its
  // `_writeVersion`.
  if (finished.deps !== undefined && !symbolDependenciesValid(finished.deps))
    return variable === undefined
      ? undefined
      : finishedOverNewVariable(ce, finished, variable);
  const generation = ce._cacheGeneration();
  if (finished.generation === generation) return finished;
  // The low bit of the generation is the fact-suppression bit: a result
  // simplified with the assumptions hidden is never served with them in
  // force, or the reverse.
  if (finished.deps === undefined) return undefined;
  if ((finished.generation & 1) !== (generation & 1)) return undefined;
  finished.generation = generation;
  finished.any = ce._anyVersion;
  return finished;
}

/**
 * `finished`, made valid for the variable of differentiation `variable` of
 * the request that runs now, or `undefined` when it cannot be.
 *
 * The `Derivative` handler declares the hole `_` in a scope that it pushes
 * for each request and discards after it. So each request differentiates
 * with respect to a new definition of `_`, and a result recorded by an
 * earlier request depends on a definition whose scope is popped. The check of
 * its dependencies fails, and without this function each order computed
 * every lower order again: `Derivative(f, 3)` after `Derivative(f, 2)` took
 * about twice as long as one more differentiation step.
 *
 * The result is used when its only invalid dependencies are the nodes of
 * `variable`, these nodes are bound to one definition that no scope of the
 * current chain holds (the scope of its request was popped), and
 * the definition that `variable` reads now has no stored value and the type
 * that the old definition had at the start of the request that computed the
 * result (`variableType`). The other dependencies are the state that the
 * simplifications read, so this request, from the same state, would compute
 * the same result. The type is compared at the start of the requests, not
 * at the end: the handler declares the hole with the type `unknown`, and the
 * canonicalization of the differentiation steps narrows it by inference (to
 * `number` under a square root), so the new hole, which no step has narrowed
 * yet, never has the type that the old one had at the end.
 *
 * The nodes of the old variable are replaced with nodes of the new one: a
 * symbol is the same as another symbol only when the two are bound to the
 * same definition, and a result that mixed the two would not combine like
 * terms. The replacement canonicalizes the nodes that hold the variable
 * again, and so makes on the new hole the inferences that the steps made on
 * the old one. It runs only after every check has passed: when the result
 * is not used, the state of the engine is not changed.
 *
 * A decline (no value) is not used: the memo of the handler
 * (`memoizedDerivativeResult`) serves a decline across requests.
 *
 * The returned record is a copy: the record in the cache is not changed.
 */
/** True when a scope of the current chain binds `name` to the value
 * definition `def`. */
function inScope(ce: Expression['engine'], name: string, def: object): boolean {
  for (
    let s: typeof ce.context.lexicalScope | null | undefined =
      ce.context.lexicalScope;
    s;
    s = s.parent
  ) {
    const binding = s.bindings.get(name);
    if (binding !== undefined && 'value' in binding && binding.value === def)
      return true;
  }
  return false;
}

function finishedOverNewVariable(
  ce: Expression['engine'],
  finished: FinishedDerivative,
  variable: string
): FinishedDerivative | undefined {
  if (
    finished.deps === undefined ||
    finished.variableType === undefined ||
    finished.value === undefined
  )
    return undefined;
  // The fact-suppression bit, as in `finishedDerivative()`.
  if ((finished.generation & 1) !== (ce._cacheGeneration() & 1))
    return undefined;
  const others: SymbolDependency[] = [];
  let old: object | undefined;
  for (const dep of finished.deps) {
    const [node, def] = dep;
    if (!isSymbol(node) || node.symbol !== variable) others.push(dep);
    else if (old === undefined) old = def;
    else if (old !== def) return undefined;
  }
  if (old === undefined || inScope(ce, variable, old)) return undefined;
  if (!symbolDependenciesValid(others)) return undefined;
  // Read the definition before `ce.symbol()`, which would declare the name
  // when no definition is in scope.
  const def = valueDefinitionInContext(ce, variable, undefined);
  if (
    def === undefined ||
    def === old ||
    def.disposed ||
    def.storedValue !== undefined ||
    def.type.toString() !== finished.variableType
  )
    return undefined;
  const node = ce.symbol(variable);
  if (node.valueDefinition !== def) return undefined;
  const value = rewriteWithBinders(finished.value, (sym) =>
    sym.valueDefinition === old ? node : sym
  );
  // The generation, the axis and the version are read after the replacement,
  // whose inferences can advance them.
  return {
    generation: ce._cacheGeneration(),
    any: ce._anyVersion,
    value,
    deps: [...others, [node, def, def._writeVersion]],
    variableType: finished.variableType,
  };
}

/**
 * The type of the definition that `variable` reads now, or `undefined` when
 * it reads none. See {@link finishedOverNewVariable}.
 */
function variableTypeNow(
  ce: Expression['engine'],
  variable: string
): string | undefined {
  return valueDefinitionInContext(ce, variable, undefined)?.type.toString();
}

/**
 * The sub-key of a cache entry for `base` in one of the two modes of
 * {@link derivative}. Inside a constant fold of `simplify()`
 * (`isFoldingConstant()`) the intermediate derivatives are not simplified,
 * so a result has another form than outside a fold. The suffix `:raw` keeps
 * the results of the two modes apart, so that the form of a result does not
 * depend on the mode of an earlier request.
 */
function derivativeSubKey(base: string, foldMode: boolean): string {
  return foldMode ? `${base}:raw` : base;
}

/**
 * The symbol dependencies (see {@link FinishedDerivative}) that the
 * simplifications made during one request of {@link derivative} read.
 * `complete` is false when one of them cannot be validated: the result is
 * then recorded without `deps`, and is valid only at its exact generation.
 */
type StateReads = { deps: SymbolDependency[]; complete: boolean };

/**
 * The {@link StateReads} of the request of {@link derivative} that runs now,
 * or `undefined` outside a request. A request that starts inside another one
 * (the evaluation of a nested `Derivative`) adds the dependencies of its
 * result to the reads of the enclosing request: the enclosing result can be
 * built from the inner one.
 */
let activeStateReads: StateReads | undefined;

/** Add `deps` to the reads of the request that runs now, if any. */
function noteStateReads(deps: SymbolDependency[] | undefined): void {
  if (activeStateReads === undefined) return;
  if (deps === undefined) activeStateReads.complete = false;
  else activeStateReads.deps.push(...deps);
}

/**
 * Add to the reads of the request that runs now the symbols of `input`, the
 * expression that a differentiation step found no derivative of.
 *
 * A closed form records the symbols of its raw iterate, and a decline must
 * record those of the input of the step that failed: whether the step goes
 * past the size limit can depend on their values. The body `p·g(x)`, with
 * `g` a deeply nested formula, declines for `p = 1` and is `0` for `p = 0`.
 * A recorded decline answers the later requests of this order and of every
 * higher order, so without these reads a decline at the first step (whose
 * input is the body, which no step simplified) would have no dependency. A
 * symbol that cannot be validated by its definition (a parameter of the
 * call that runs now) makes the reads incomplete, and the decline is then
 * served only at its exact generation.
 */
function declineReads(input: Expression): void {
  noteStateReads(symbolDependencies(input));
}

/**
 * Memoize the result of `compute`, the univariate arm of the `Derivative`
 * evaluate handler, per function literal, route and order.
 *
 * The {@link derivative} cache alone cannot serve that handler. The handler
 * wraps the closed form in a new `Function` literal, and canonicalizing that
 * literal declares its parameter, which advances the engine's cache
 * generation AFTER `derivative()` recorded its result. The next request then
 * sees a newer generation and does the closing `simplify()` again. This
 * memo records the generation after `compute` returns, so the lift is part
 * of the state the entry describes.
 *
 * The entry is recorded only when every write that advanced the generation
 * during `compute` is a write that `derivative()` itself accepts, or a write
 * of the lift. That is the case when, during `compute`, `derivative()`
 * returned a finished result of this entry at a generation equal to or
 * newer than the generation before `compute`: `derivative()` recorded that
 * result AFTER its own writes, and after it `compute` only lifts the
 * closed form into a function literal, which runs no user code. A decline
 * that `derivative()` recorded or served is such a finished result too. When
 * `derivative()` did not return a finished result (it returned before its
 * record, did not store it, or the order is 0), or the semantic version
 * moved during `compute`, a write of other code
 * (an impure function body, an inference that retypes a free symbol) can be
 * in the gap, and the entry is recorded only when the generation did not
 * move at all.
 *
 * The entry is read BEFORE `compute` runs, for the reason given on
 * `derivativeChainCache`. The sub-keys `result:apply` and `result:body`
 * cannot collide with the sub-keys of {@link derivative}, which start with
 * `apply:` or `body:`.
 */
export function memoizedDerivativeResult(
  fn: Expression,
  order: number,
  compute: () => Expression | undefined
): Expression | undefined {
  const cacheKey = derivativeChainKey(fn);
  if (cacheKey === undefined) return compute();
  const ce = fn.engine;
  const cache = derivativeChainCache(ce, cacheKey);
  const subKey = derivativeSubKey(
    isSymbol(fn) ? 'result:apply' : 'result:body',
    isFoldingConstant()
  );
  const finished = finishedDerivative(ce, cache, subKey, order);
  if (finished !== undefined) {
    noteStateReads(finished.deps);
    return finished.value;
  }
  // When the highest lower order with a valid entry is a decline of
  // `derivative()` (`differentiationDeclined`), this order declines too:
  // `derivative()` repeats the steps of that order in the same state, and
  // stops at the same step. Without this, each new order of a deeply nested
  // body past the size limit (`MAX_DERIVATIVE_NODES`) cost about one second
  // before the numeric fallback took over. The search is here, and not only
  // in `derivative()`: the entries of `derivative()` depend on the hole `_`,
  // which each request declares again, and `derivative()` uses an entry of
  // an earlier request only when it has a value (`finishedOverNewVariable()`),
  // so a decline does not validate in the scope of the next request.
  for (let k = order - 1; k >= 1; k--) {
    const lower = finishedDerivative(ce, cache, subKey, k);
    if (lower === undefined) continue;
    if (lower.differentiationDeclined === true) {
      noteStateReads(lower.deps);
      return undefined;
    }
    break;
  }
  const before = ce._cacheGeneration();
  const anyBefore = ce._anyVersion;
  cache.lastFinishedGeneration = undefined;
  cache.lastFinishedAny = undefined;
  cache.lastFinishedDeps = undefined;
  cache.lastFinishedDeclinedAt = undefined;
  const guard = beginStoreGuard();
  const value = compute();
  // A result computed while host code ran, or with a provisional answer, is
  // not kept (`store-guard.ts`).
  if (!guard.allowsStore()) return value;
  const after = ce._cacheGeneration();
  // See the comment of this function for the rule. `derivativeChains` holds
  // a new entry when the semantic version moved during `compute`. "Equal to
  // or newer" is decided on the `any` axis, which only increases; the
  // composite generation does not order results in time inside a value
  // shield (`lastFinishedAny`).
  const differentiated = cache.lastFinishedAny;
  const accounted =
    derivativeChains.get(cacheKey) === cache &&
    differentiated !== undefined &&
    differentiated >= anyBefore;
  if (!accounted && after !== before) return value;
  let byOrder = cache.results.get(subKey);
  if (byOrder === undefined) {
    byOrder = new Map();
    cache.results.set(subKey, byOrder);
  }
  // The lift reads the closed form only, so the dependencies of the closed
  // form are the dependencies of the lifted result. Without a closed form
  // (not `accounted`), there are none to validate by, and only an exact
  // generation match serves the entry.
  const deps = accounted ? restampDisposed(cache.lastFinishedDeps) : undefined;
  // The order at which `derivative()` found no derivative, when this request
  // declined for that reason (`compute` returns `undefined` when
  // `derivative()` does). The assertion reads the field as `compute` left
  // it: without it, the type checker keeps the `undefined` written above.
  // Inside another differentiation, the decline can come from the size
  // budget of the enclosing one (see `nestedRequest` in `derivative()`), so
  // it does not get the mark that answers the higher orders.
  const declinedAt = (cache as DerivativeChainCache).lastFinishedDeclinedAt;
  const declined =
    accounted &&
    value === undefined &&
    declinedAt !== undefined &&
    !isDifferentiating();
  byOrder.set(order, {
    generation: after,
    any: ce._anyVersion,
    value,
    deps,
    ...(declined ? { differentiationDeclined: true } : {}),
  });
  // A request that stopped at a lower step (`f'''` that stops at the step
  // of `f'`) records that order as declined too, with the same state: the
  // steps after it did not run. A later request of an order between the two
  // then finds it in the search above. The derivatives of the sum
  // `f'(a) + f''(a) + f'''(a)` are requested in the order 3, 2, 1.
  if (declined && declinedAt < order)
    byOrder.set(declinedAt, {
      generation: after,
      any: ce._anyVersion,
      value: undefined,
      deps,
      differentiationDeclined: true,
    });
  return value;
}

/**
 * The cached partial derivatives of the multi-index arm of the `Derivative`
 * evaluate handler (see {@link memoizedPartialDerivative}). The outer map is
 * keyed by the engine. The inner map is keyed by the function literal that is
 * differentiated or, for an operator with no such literal, by the operator
 * definition. A library operator definition can be shared by several
 * engines, and an entry holds expressions of one engine, so the engine is
 * part of the key.
 */
const partialDerivativeChains = new WeakMap<
  object,
  WeakMap<object, DerivativeChainCache>
>();

/** The entry of {@link partialDerivativeChains} for `key`, emptied when the
 * engine's semantic version moved (see {@link derivativeChainCache}). */
function partialDerivativeCache(
  ce: Expression['engine'],
  key: object
): DerivativeChainCache {
  let byKey = partialDerivativeChains.get(ce);
  if (byKey === undefined) {
    byKey = new WeakMap();
    partialDerivativeChains.set(ce, byKey);
  }
  const version = ce._semanticVersion;
  const definitionVersion = ce._definitionVersion;
  let entry = byKey.get(key);
  if (
    entry === undefined ||
    entry.semanticVersion !== version ||
    entry.definitionVersion !== definitionVersion
  ) {
    entry = {
      semanticVersion: version,
      definitionVersion,
      iterates: new Map(),
      iterateReads: new Map(),
      results: new Map(),
    };
    byKey.set(key, entry);
  }
  return entry;
}

/**
 * Memoize the result of `compute`, the multi-index arm of the `Derivative`
 * evaluate handler (`Derivative(f, k₁, …, kₙ)`), per function and order
 * vector. `source` is the function literal that `compute` differentiates, or
 * `undefined` when `fn` is an operator with no such literal (a library
 * operator such as `Arctan2`, or an operator with a `derivative` key).
 *
 * The univariate arm has the same memo ({@link memoizedDerivativeResult}).
 * Without it, an application `Apply(Derivative(f, 1, 0), x, y)` sampled at
 * many points computed the partial derivative again at each point: about
 * 0.5 s at each point for `Derivative(Arctan2, 3, 3)`.
 *
 * An entry is valid under the same rule as a finished result of
 * {@link derivative} (see `DerivativeChainCache`): the semantic version of
 * the engine is unchanged (a new definition of `f` or of a function that `f`
 * calls changes it, and a new definition of `f` also replaces the literal
 * that is the key), the fact-suppression bit is the same, and each free
 * symbol of `source` and of the result is bound to the same definition with
 * the same `_writeVersion`. The free symbols of `source` are recorded
 * because the evaluation of the partial derivative substitutes their values:
 * such a symbol does not occur in the result. When a free symbol reads its
 * value from a definition other than the one it is bound to (a captured
 * parameter inside a call of a user function), the entry is valid only at
 * the generation it was recorded at.
 *
 * The result of an impure function or operator is not memoized.
 */
export function memoizedPartialDerivative(
  fn: Expression,
  source: Expression | undefined,
  orders: ReadonlyArray<number>,
  compute: () => Expression | undefined
): Expression | undefined {
  const def = isSymbol(fn) ? fn.operatorDefinition : undefined;
  let key: object | undefined;
  if (isFunction(source, 'Function')) key = source.isPure ? source : undefined;
  else if (def !== undefined && def.pure) key = def;
  if (key === undefined) return compute();
  const ce = fn.engine;
  const cache = partialDerivativeCache(ce, key);
  const subKey = derivativeSubKey(
    `result:partial:${orders.join(',')}`,
    isFoldingConstant()
  );
  const finished = finishedDerivative(ce, cache, subKey, 0);
  if (finished !== undefined) {
    noteStateReads(finished.deps);
    return finished.value;
  }
  // `compute` calls `differentiate()`, which simplifies the inner derivative
  // of a nested `D` (`differentiateNode()`), and can reuse the results of
  // other requests. The symbols those read are part of the dependencies of
  // the result: with `b` an integer, the inner derivative `3u²·sin(πb)`
  // simplifies to 0, and the result holds no `b`.
  const reads: StateReads = { deps: [], complete: true };
  const outerReads = activeStateReads;
  activeStateReads = reads;
  const guard = beginStoreGuard();
  let value: Expression | undefined;
  try {
    value = compute();
  } finally {
    activeStateReads = outerReads;
  }
  let deps = restampDisposed(
    symbolDependencies(...freeSymbolNodes(source), ...freeSymbolNodes(value))
  );
  if (deps !== undefined && reads.complete)
    deps = [...restampDisposed(reads.deps)!, ...deps];
  else deps = undefined;
  noteStateReads(deps);
  // A definition changed during `compute`: the entry no longer describes
  // the state of the engine.
  if (
    ce._semanticVersion !== cache.semanticVersion ||
    ce._definitionVersion !== cache.definitionVersion
  )
    return value;
  // A result computed while host code ran, or with a provisional answer, is
  // not kept (`store-guard.ts`).
  if (!guard.allowsStore()) return value;
  let byOrder = cache.results.get(subKey);
  if (byOrder === undefined) {
    byOrder = new Map();
    cache.results.set(subKey, byOrder);
  }
  byOrder.set(0, {
    generation: ce._cacheGeneration(),
    any: ce._anyVersion,
    value,
    deps,
  });
  return value;
}

/**
 * The symbol nodes of `expr` other than the parameters of `expr` when it is
 * a function literal. The parameters are bound by the literal: they are not
 * a state of the engine that a cached result depends on.
 */
function freeSymbolNodes(expr: Expression | undefined): Expression[] {
  if (expr === undefined) return [];
  let body = expr;
  const params = new Set<string>();
  if (isFunction(expr, 'Function')) {
    body = expr.op1;
    for (const p of expr.ops.slice(1)) {
      const name = functionLiteralParameterName(p);
      if (name) params.add(name);
    }
  }
  const nodes: Expression[] = [];
  const visit = (e: Expression) => {
    if (isSymbol(e)) {
      if (!params.has(e.symbol)) nodes.push(e);
    } else if (isFunction(e)) e.ops.forEach(visit);
  };
  visit(body);
  return nodes;
}

/**
 * `deps`, with the version of each disposed definition read again.
 *
 * The `Derivative` handler declares the hole `_` of `compute` in a scope that
 * it discards before `compute` returns. The discard disposes the definition
 * of the hole, and that advances its `_writeVersion` after `derivative()`
 * recorded it, so the entry would never validate again. A disposed
 * definition receives no more writes, so the version it has now is the
 * version to validate by.
 */
function restampDisposed(
  deps: SymbolDependency[] | undefined
): SymbolDependency[] | undefined {
  return deps?.map(([node, def, version]) =>
    (def as { disposed?: boolean }).disposed === true
      ? [node, def, (def as { _writeVersion?: number })._writeVersion ?? 0]
      : [node, def, version]
  );
}

/**
 * The cache entry for `key`, emptied when the engine's semantic state or a
 * definition (a retype) changed.
 *
 * The versions are read at this call. In `derivative()` that is after the
 * normalization of a function symbol, which evaluates `f(_)`: the first
 * evaluation of `f(_)` can move the definition version itself (an
 * inference), and an entry stamped with the version read before it would be
 * out of date at the next request, so the cache would never be used. They
 * are read before the differentiation and its closing simplification, so a
 * declaration that the differentiation itself makes (an evaluation inside a
 * throwaway compile scope can devolve a bare builtin symbol into a variable)
 * moves the version past the entry, and the next read starts over.
 */
function derivativeChainCache(
  ce: Expression['engine'],
  key: Expression
): DerivativeChainCache {
  const version = ce._semanticVersion;
  const definitionVersion = ce._definitionVersion;
  let entry = derivativeChains.get(key);
  if (
    entry === undefined ||
    entry.semanticVersion !== version ||
    entry.definitionVersion !== definitionVersion
  ) {
    entry = {
      semanticVersion: version,
      definitionVersion,
      iterates: new Map(),
      iterateReads: new Map(),
      results: new Map(),
    };
    derivativeChains.set(key, entry);
  }
  return entry;
}

/**
 *
 * @param fn The function to differentiate, a function literal.
 * @param bodyOverHole When `fn` is a function literal, its body from
 * `literalBodyOverHoles()`: this body is differentiated in the hole `_`, and
 * the result is in terms of the holes.
 *
 * @returns a function expression representing the derivative of `fn` with
 * respect to the variables in `degrees`.
 */
export function derivative(
  fn: Expression,
  order: number,
  bodyOverHole?: Expression
): Expression | undefined {
  if (order === 0) return fn;
  const ce = fn.engine;
  // Begun before the normalization below, which evaluates `f(_)`: that
  // evaluation can run host code (a constant call `h(2)` in the body of
  // `f`), and a result that depends on it is not kept (`store-guard.ts`).
  const guard = beginStoreGuard();
  // A request that starts inside another differentiation (the evaluation of
  // a nested `Derivative`) shares the size budget of the enclosing one
  // (`isDifferentiating()`). Its decline can then come from the nodes that
  // the enclosing differentiation built, and the same request made alone
  // could close. Such a decline is not recorded: a recorded decline answers
  // later requests of this order and of every higher order.
  const nestedRequest = isDifferentiating();
  // Read the cache key from the ORIGINAL operand: the normalization below
  // rewrites a function symbol into an application of it, which is a fresh
  // expression on every call and so has no identity to key on.
  const cacheKey = derivativeChainKey(fn);
  let v = '_';
  // Whether the chain starts from an APPLICATION of the function to the hole
  // rather than from a body. See the sub-key below.
  let appliedForm = false;
  if (
    isSymbol(fn) &&
    (fn.operatorDefinition?.derivative !== undefined ||
      fn.operatorDefinition?.lazy)
  ) {
    // The `derivative` key of the definition has precedence over the body of
    // a function-literal `evaluate` handler. Differentiate the unevaluated
    // application `f(_)`: `differentiate()` then uses the key. Evaluating
    // `f(_)`, as the branch below does, would give the body of the literal.
    //
    // A LAZY operator is never evaluated on the hole either: its `evaluate`
    // handler can run statements, throw on an operand of an unexpected form,
    // or loop until the deadline (`Loop(_)`). `differentiate()` expands the
    // function literal of a lazy user operator without evaluating it, and
    // declines for any other lazy operator.
    //
    // A univariate derivative is defined only for an operator that takes one
    // argument. For an operator that needs more (`Arctan2`, or a user
    // operator with two parameters), the application `f(_)` is invalid: the
    // missing argument becomes an `Error` operand. Differentiating that
    // application gives an `Error("missing")` result (`Arctan2`), or throws
    // "Not canonical" (a user operator with an array `derivative` key).
    // There is no univariate derivative, so stay symbolic.
    fn = ce.function(fn.symbol, [ce.symbol('_')]);
    if (!fn.isValid) return undefined;
    appliedForm = true;
  } else if (isSymbol(fn) && fn.operatorDefinition) {
    // The handler of an operator that is not pure is not run: its value at
    // `_` is not its body; the literal of a user function is read for such a
    // call (`callsImpureHostOperator()`).
    if (callsImpureHostOperator(fn)) return undefined;
    // Look up a finished result BEFORE the normalization below. The
    // normalization evaluates `f(_)`, and that call declares the parameter of
    // `f` in a new activation scope. The declaration advances the engine's
    // cache generation, so a lookup made after it never matches the
    // generation that the previous call recorded, and each call does the
    // closing `simplify()` again. The sub-key of this route is `apply:_`,
    // which is the sub-key the lookup below computes, except when `f(_)`
    // evaluates to a function literal. Then this lookup finds nothing and
    // the lookup below applies.
    if (cacheKey !== undefined) {
      const earlyCache = derivativeChainCache(ce, cacheKey);
      const early = finishedDerivative(
        ce,
        earlyCache,
        derivativeSubKey('apply:_', isFoldingConstant()),
        order
      );
      if (early !== undefined) {
        earlyCache.lastFinishedGeneration = early.generation;
        earlyCache.lastFinishedAny = early.any;
        earlyCache.lastFinishedDeps = early.deps;
        earlyCache.lastFinishedDeclinedAt =
          early.value === undefined ? order : undefined;
        noteStateReads(early.deps);
        return early.value;
      }
    }
    // We have, e.g. fn = 'Sin"
    fn = apply(ce.symbol(fn.symbol), [ce.symbol('_')]);
    appliedForm = true;
  } else if (isSymbol(fn)) {
    return ce._fn('Derivative', [fn, ce.number(order)]);
  }
  if (isFunction(fn, 'Function')) {
    // We have, e.g. fn = ['Function', ['Sin', 'x'], 'x']
    // A destructuring parameter (`((p, q)) => …`) names no single variable
    // to differentiate with respect to: decline rather than differentiate
    // with respect to a placeholder the body never mentions.
    if (fn.ops[1] !== undefined && isDestructuringParameter(fn.ops[1]))
      return undefined;
    v = bodyOverHole ? '_' : functionLiteralParameterName(fn.ops[1]) || '_';
    fn = bodyOverHole ?? fn.ops[0];
  }
  const originalOrder = order;
  const cache =
    cacheKey === undefined ? undefined : derivativeChainCache(ce, cacheKey);
  // The variable is part of the sub-key: the same literal can be
  // differentiated with respect to its own parameter name (when the literal
  // itself is the operand) or with respect to the hole `_` (when a function
  // SYMBOL is, and the normalization above rewrote it to `f(_)`). The FORM
  // the chain starts from is part of it too, and the two are not redundant: a
  // literal whose parameter is spelled `_` differentiates its BODY with
  // respect to `_`, which is a different chain from the application `f(_)`
  // the symbol route builds, under the same variable name.
  // Inside a constant fold of `simplify()` (`isFoldingConstant()`) the
  // intermediate derivatives are not simplified (see the loop below), so the
  // results have another form. The `:raw` suffix keeps the two modes in
  // separate entries: the form of a result does not depend on the mode of an
  // earlier request.
  const foldMode = isFoldingConstant();
  const subKey = derivativeSubKey(
    appliedForm ? `apply:${v}` : `body:${v}`,
    foldMode
  );
  // The type of the variable at the start of this request, before a step
  // narrows it: it is recorded with the result (see
  // `finishedOverNewVariable()`).
  const variableType = variableTypeNow(ce, v);
  const finished = finishedDerivative(ce, cache, subKey, originalOrder, v);
  if (finished !== undefined) {
    cache!.lastFinishedGeneration = finished.generation;
    cache!.lastFinishedAny = finished.any;
    cache!.lastFinishedDeps = finished.deps;
    cache!.lastFinishedDeclinedAt =
      finished.value === undefined ? originalOrder : undefined;
    noteStateReads(finished.deps);
    return finished.value;
  }

  // The state that the simplifications of this request read: the
  // simplification of each intermediate derivative below, of the inner
  // derivative of a nested `D` (`differentiateNode()`), and the finished
  // results of other requests that this request uses. They are part of the
  // dependencies of the result.
  const reads: StateReads = { deps: [], complete: true };
  const outerReads = activeStateReads;
  activeStateReads = reads;
  let result: Expression | undefined;
  // The order of the step that found no derivative, when it is lower than
  // the order of this request (see the loop of the second branch below).
  let declinedAt: number | undefined;
  try {
    if (foldMode) {
      // The chain of raw iterates, extended in place: an order already
      // computed for this literal is the starting point, so `f'''` costs one
      // differentiation step once `f''` has been asked for. No iterate is
      // simplified here, but an iterate can hold the result of a nested
      // request, which depends on the state of the engine. So the state that
      // each step read is stored next to the iterate it built, and is added
      // to the reads of this request when the iterate is reused.
      // Copies of the cached arrays: they are extended below, and put back
      // only when the store guard allows it.
      const chain = [...(cache?.iterates.get(subKey) ?? [fn])];
      const chainReads: StateReads[] = [
        ...(cache?.iterateReads.get(subKey) ?? [{ deps: [], complete: true }]),
      ];
      result = order < chain.length ? chain[order] : chain[chain.length - 1];
      let step = order < chain.length ? order : chain.length - 1;
      for (let k = 1; k <= step; k++) {
        const r = chainReads[k];
        noteStateReads(r === undefined || !r.complete ? undefined : r.deps);
      }
      while (step < order && result) {
        const stepReads: StateReads = { deps: [], complete: true };
        const input: Expression = result;
        activeStateReads = stepReads;
        try {
          result = differentiate(input, v, 0, undefined, true);
          // A step that finds no derivative depends on the symbols of its
          // input, as a closed form does (see `declineReads()`).
          if (result === undefined) declineReads(input);
        } finally {
          activeStateReads = reads;
        }
        noteStateReads(stepReads.complete ? stepReads.deps : undefined);
        step += 1;
        chain[step] = result;
        chainReads[step] = stepReads;
      }
      // The step of order `step` found no derivative: see the same test in
      // the second branch below.
      if (result === undefined && step < originalOrder) declinedAt = step;
      // A chain that ends in a decline ends with `undefined`, and a later
      // request of a higher order stops there at once. A nested request does
      // not store such a chain (see `nestedRequest`).
      if (guard.allowsStore() && !(nestedRequest && result === undefined)) {
        cache?.iterates.set(subKey, chain);
        cache?.iterateReads.set(subKey, chainReads);
      }
    } else {
      // Simplify each derivative of order 1 or more before it is
      // differentiated again. The chain rule and the product rule distribute
      // each level over the result of the previous one, so a derivative that
      // is not simplified grows quickly with the order. With this step the
      // third derivative of √(x+√(x+√(x+√(x+x)))) prints 37% shorter and
      // takes about a third of the time (measured 2026-10-25: 19,919 against
      // 31,386 characters, 2.2 s against 6.0 s).
      //
      // A simplified iterate depends on the state of the engine (declared
      // types, assumptions, whether the facts are hidden): with `b` an
      // integer, `3x²·sin(πb)` simplifies to 0. So the iterates are not
      // cached. The starting point is the finished result of the highest
      // lower order that is still valid (`finishedDerivative()` checks it).
      // A finished result of order 2 or more is the simplified iterate of
      // that order, so it is not simplified again. The symbols of each
      // iterate that is simplified are recorded in `reads`, so the result
      // is not served after a write to one of them, even when the
      // simplification removed the symbol.
      //
      // When that highest valid lower order is a recorded DECLINE, this
      // order declines too, at once. Order n repeats the steps of order k
      // (k < n) in the same engine state, and the step where order k found
      // no derivative stops order n at the same place. Without this, each
      // new order differentiated the body again from order 0: for a deeply
      // nested body past the size limit (`MAX_DERIVATIVE_NODES`), each
      // order then cost about one second before the numeric fallback took
      // over (`Apply(Derivative(f, k), 0.5)` folded for k = 1, 2, 3).
      // A decline found inside another differentiation is not recorded
      // (see `nestedRequest` at the start of this function), so a recorded
      // decline is not one that the size budget of an enclosing
      // differentiation caused.
      //
      // This `simplify()` cannot recurse without end: it runs on a
      // derivative of the body, which does not contain the `Derivative`
      // expression whose evaluation started this differentiation. When that
      // evaluation is a constant fold of `simplify()` (`f'''(2)` in
      // `1 + f'''(2)`), the other branch above runs and nothing is
      // simplified, so that route adds no call to `simplify()`. Other
      // evaluations inside `simplify()` (`elementWise()` in
      // `simplify-rules.ts`, the residue-class arithmetic in
      // `simplify.ts`) are not detected; on those routes, termination
      // rests on the same fact: the simplified iterate does not contain the
      // node whose evaluation started this differentiation.
      // ROADMAP CE-332 has the measurements.
      result = fn;
      let step = 0;
      let simplified = false;
      for (let k = order - 1; k >= 1; k--) {
        const lower = finishedDerivative(ce, cache, subKey, k, v);
        if (lower === undefined) continue;
        noteStateReads(lower.deps);
        // A recorded decline of order k: this order declines too (see
        // above). The loop below then does not run.
        result = lower.value;
        step = k;
        simplified = k >= 2;
        break;
      }
      while (step < order && result) {
        let next = result;
        if (step >= 1 && !simplified) {
          next = result.simplify();
          noteStateReads(symbolDependencies(result, next));
        }
        simplified = false;
        result = differentiate(next, v, 0, undefined, true);
        if (result === undefined) declineReads(next);
        step += 1;
      }
      // The step of order `step` found no derivative, so every order from
      // `step` up declines in this engine state. That decline is recorded
      // for order `step` too, below: a later request of an order between
      // `step` and this order then finds it in the search above. The
      // derivatives of the sum `f'(a) + f''(a) + f'''(a)` are requested in
      // the order 3, 2, 1, and without this record orders 2 and 1 each
      // repeated the step of order 1 that failed.
      if (result === undefined && step < originalOrder) declinedAt = step;
    }
  } finally {
    activeStateReads = outerReads;
  }

  // The iterated product/quotient rule squares the denominator at each step,
  // so an r-th derivative can carry x^(2^r)-scale exponents (e.g. the 75th
  // derivative of sin(x)/x ends up over x^(2^75)). Left unreduced these
  // overflow on evaluation. A single simplify at the end cancels the common
  // factors back to a linear-degree denominator (x^(2^r) -> x^(r+1)); it is
  // cheap (~30ms even at order 75) precisely because it runs once, not per
  // step. The coefficients are already exact integers, so this only collapses
  // structure, it does not change values. Only needed for order >= 2 (a single
  // derivative cannot blow up), which also leaves the common case untouched.
  const raw = result;
  if (result && originalOrder >= 2) result = result.simplify();
  // The symbols the closing simplify read are those of the raw iterate; the
  // ones of the result are included in case the simplify introduced one.
  let deps = symbolDependencies(raw, result);
  if (deps !== undefined && reads.complete) deps = [...reads.deps, ...deps];
  else deps = undefined;
  noteStateReads(deps);
  // A result computed while host code ran (the evaluation of `f(_)` above,
  // or a constant call that a simplification evaluates), or with a
  // provisional answer, is not kept (`store-guard.ts`). Nor is a decline of a
  // nested request (see `nestedRequest`).
  if (
    cache !== undefined &&
    guard.allowsStore() &&
    !(nestedRequest && result === undefined)
  ) {
    let byOrder = cache.results.get(subKey);
    if (byOrder === undefined) {
      byOrder = new Map();
      cache.results.set(subKey, byOrder);
    }
    // The generation is read AFTER the simplify: that is the state the result
    // describes, and the simplify itself can advance the axis (it pushes and
    // pops scopes).
    const generation = ce._cacheGeneration();
    const any = ce._anyVersion;
    byOrder.set(originalOrder, {
      generation,
      any,
      value: result,
      deps,
      variableType,
    });
    // The steps after `declinedAt` did not run, so the state that this
    // request read is the state that the decline of order `declinedAt`
    // depends on.
    if (declinedAt !== undefined)
      byOrder.set(declinedAt, {
        generation,
        any,
        value: undefined,
        deps,
        variableType,
      });
    cache.lastFinishedDeclinedAt =
      result === undefined ? (declinedAt ?? originalOrder) : undefined;
    cache.lastFinishedGeneration = generation;
    cache.lastFinishedAny = any;
    cache.lastFinishedDeps = deps;
  }
  return result;
}

/**
 * Read the multi-index of differentiation orders from a
 * `Derivative(f, n₁, …, n_k)` expression, padded with order 0 to `arity`
 * slots.
 *
 * Each order is the number of times `f` is differentiated with respect to the
 * argument in that position. A bare `Derivative(f)` is a first derivative in
 * the first argument, as `Derivative(f, 1)` is. Returns `undefined` if any order is not
 * a non-negative integer: a symbol, a negative or a fractional order is not
 * rounded down, so `D(f^{(1.5)}(x), x)` stays inert instead of `f''(x)`, as
 * the evaluate handler of `Derivative` keeps such an order inert.
 */
function derivativeOrders(
  derivativeFn: Expression,
  arity: number
): number[] | undefined {
  if (!isFunction(derivativeFn)) return undefined;
  const raw = derivativeFn.ops.slice(1);
  // More orders than arguments name no partial derivative. Truncated, the
  // extra orders were ignored: `D(Apply(Derivative(g, 1, 1), x), x)` gave
  // `Apply(Derivative(g, 2), x)`.
  if (raw.length > arity) return undefined;
  const orders: number[] = [];
  for (let i = 0; i < arity; i++) {
    if (i < raw.length) {
      const n = raw[i].N().re;
      if (!Number.isInteger(n) || n < 0) return undefined;
      orders.push(n);
    } else {
      // No explicit order for this slot: a bare `Derivative(f)` means a first
      // derivative in the first argument; any other missing slot is order 0.
      // The first slot was order 0 when there were several arguments, so
      // `Apply(Derivative(g), x, y)` was read as `g(x, y)` itself.
      orders.push(raw.length === 0 && i === 0 ? 1 : 0);
    }
  }
  return orders;
}

/**
 * Differentiate `Apply(Derivative(fn, orders), args)` with respect to `v` by
 * the multivariate chain rule, bumping the multi-index one slot at a time:
 *
 *   Σᵢ Apply(Derivative(fn, orders + eᵢ), args) · d(argsᵢ)/dv
 *
 * Slots whose argument does not depend on `v` drop out (their partial is
 * multiplied by zero). Returns `ce.Zero` when no slot depends on `v`, or
 * `undefined` if some argument's derivative cannot be determined.
 */
function differentiateApplied(
  fn: Expression,
  orders: number[],
  args: Expression[],
  v: string,
  depth: number,
  trace?: DerivativeTrace,
  node?: Expression
): Expression | undefined {
  const ce = fn.engine;

  // A decline removes the steps recorded from here on: the chain-rule step
  // and the steps of the derivatives of the arguments are not steps of the
  // result, which is the unevaluated `D`.
  const recorded = trace?.length ?? 0;
  const decline = (): undefined => {
    if (trace) trace.length = recorded;
    return undefined;
  };

  // Record the (multivariate) chain-rule step against the original
  // expression, with each argument's derivative as a placeholder.
  if (trace && node) {
    recordD(trace, node, v, 'derivative.chain-rule', () => {
      const templateTerms: Expression[] = [];
      for (let i = 0; i < args.length; i++) {
        if (!dependsOnVariable(args[i], v)) continue;
        const nextOrders = orders.slice();
        nextOrders[i] = (nextOrders[i] ?? 0) + 1;
        const nextDeriv = ce._fn('Derivative', [
          fn,
          ...nextOrders.map((n) => ce.number(n)),
        ]);
        templateTerms.push(
          libraryFunction(ce, 'Multiply', [
            ce._fn('Apply', [nextDeriv, ...args]),
            dPlaceholder(args[i], v),
          ])
        );
      }
      if (templateTerms.length === 0) return ce.Zero;
      return libraryFunction(ce, 'Add', templateTerms);
    });
  }

  const terms: Expression[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // An argument that does not depend on `v` adds no term, as in the trace
    // above. Its derivative is not always the number 0: the derivative of
    // the list `[x ↦ x]` is a list, and the term it gave made
    // `D(Length([x ↦ x]), x)` a list, not 0.
    if (!dependsOnVariable(arg, v) || selectsConstant(arg, v)) continue;
    const argPrime =
      differentiate(arg, v, depth + 1, trace) ??
      ce._fn('D', [arg, ce.symbol(v)]);
    if (!argPrime.isValid) return undefined;
    if (argPrime.isSame(0)) continue;
    if (isPointDerivative(arg, argPrime)) return decline();
    if (isUnmappedCollectionDerivative(fn, i, node, arg, argPrime))
      return decline();
    const nextOrders = orders.slice();
    nextOrders[i] = (nextOrders[i] ?? 0) + 1;
    const nextDeriv = ce._fn('Derivative', [
      fn,
      ...nextOrders.map((n) => ce.number(n)),
    ]);
    terms.push(ce._fn('Apply', [nextDeriv, ...args]).mul(argPrime));
  }
  if (terms.length === 0) return ce.Zero;
  return simplifyDerivative(add(...terms));
}

/**
 * Calculate the partial derivative of an expression with respect to a
 * variable, `v`.
 *
 * All expressions that do not explicitly depend on `v` are taken to have zero
 * partial derivative.
 *
 * ## Recursion Safety
 *
 * This function includes a depth limit (`MAX_DIFFERENTIATION_DEPTH`) to prevent
 * stack overflow from pathological expressions. The depth is tracked internally
 * and incremented on each recursive call. If the limit is reached, the function
 * returns `undefined` rather than continuing to recurse.
 *
 * Normal differentiation (including higher-order derivatives of complex
 * expressions) should never approach this limit. Hitting the limit indicates
 * either a bug in the differentiation rules or a maliciously constructed input.
 *
 * It also includes a SIZE limit (`MAX_DERIVATIVE_NODES`): an expression can
 * blow up in width without ever getting deep, and the result is the same
 * `undefined` decline rather than a result too large to be of any use.
 * The limit applies to each element of a list (`withLimitPerElement()`).
 *
 * The result is also `undefined` when a rule needs a standard operator that a
 * library given to the constructor replaces (`withoutReplacedOperators()`):
 * the derivative of `Tan` when such a library defines `Sec` and `Cos`.
 *
 * @param expr - The expression to differentiate
 * @param v - The variable to differentiate with respect to
 * @param depth - Internal recursion depth counter (do not pass manually)
 * @param request - True for a request of the derivative itself: the
 * evaluation of `D` and of `Derivative`, which a compilation runs too for
 * the closed form. Inside a `ce.withDerivativeBudget` span, such a
 * differentiation is limited by the budget of the span and takes from it.
 * It is read only by a call that starts a differentiation: a call made
 * while another differentiation runs shares the state of that one, with
 * its budget or with none.
 * @returns The derivative expression, or `undefined` if unable to differentiate
 */
export function differentiate(
  expr: Expression,
  v: string,
  depth: number = 0,
  trace?: DerivativeTrace,
  request: boolean = false
): Expression | undefined {
  if (differentiationNesting === 0) {
    differentiationFootprint = 0;
    differentiationListAllowance = 0;
    differentiationOverBudget = false;
    nodeCountCache = new WeakMap();
    differentiationCounted = 0;
    differentiationNeeded = 0;
    differentiationOverSpanBudget = false;
    spanBudget = request ? expr.engine._deadlineFrame?.derivative : undefined;
    spanNodesLeft = Infinity;
    for (let b = spanBudget; b !== undefined; b = b.parent)
      spanNodesLeft = Math.min(spanNodesLeft, b.left);
  }
  differentiationNesting += 1;
  const callerListAllowance = differentiationListAllowance;
  differentiationListAllowance = 0;
  try {
    if (differentiationOverBudget) throw kOverBudget;
    // The test is made once, for the whole derivative: a rule that gets no
    // derivative for an operand writes an unevaluated `D` in its place.
    const recorded = trace?.length ?? 0;
    if (depth === 0) expr = foldZeroProducts(expr, [v]);
    const result =
      depth === 0
        ? withoutReplacedOperators(expr.engine, () =>
            differentiateNode(expr, v, depth, trace)
          )
        : differentiateNode(expr, v, depth, trace);
    // The steps of a derivative that is not given are not steps of the result.
    if (depth === 0 && result === undefined && trace) trace.length = recorded;
    // Guard against runaway expression GROWTH. Checked on the way out of
    // EVERY level of the recursion, not just the top: a single top-level
    // `differentiate()` call is what assembles the runaway result, so a
    // check only at depth 0 would come too late. Two ways to exceed the
    // budget: the accumulated footprint (how much has been built so far —
    // the metric that stops the work early) and the size of this level's
    // result (which catches a result whose sharing keeps the footprint
    // small but which still prints as millions of characters). The size
    // limit of the result adds the lists that this level accepted with a
    // limit for each element (`differentiationListAllowance`).
    const sizeLimit = MAX_DERIVATIVE_NODES + differentiationListAllowance;
    if (result !== undefined) {
      const size = boundedNodeCount(result, sizeLimit);
      if (size > sizeLimit || differentiationFootprint > MAX_DERIVATIVE_NODES) {
        differentiationOverBudget = true;
        throw kOverBudget;
      }
      // The budget of nodes of the span, after the limit above: a decline
      // that the limit gives with no span is a property of the expression,
      // and a memo may record it. The budget bounds what the
      // differentiation has counted, and the size of each result.
      differentiationNeeded = Math.max(
        differentiationNeeded,
        size,
        differentiationCounted
      );
      if (differentiationNeeded > spanNodesLeft) overSpanBudget();
    }
    return result;
  } catch (e) {
    if (e === kOverBudget && depth === 0) return undefined;
    throw e;
  } finally {
    // A call at depth 0 that runs inside another differentiation comes from
    // an evaluation in a rule (`D(D(…))` evaluates the inner `D`). The rule
    // differentiates that value again, or checks it, so the lists of the
    // value do not raise the limit of the caller.
    if (depth === 0) differentiationListAllowance = callerListAllowance;
    else differentiationListAllowance += callerListAllowance;
    differentiationNesting -= 1;
    if (differentiationNesting === 0 && spanBudget !== undefined)
      chargeSpanBudget();
  }
}

/**
 * The operators that select elements of an indexed collection by their
 * positions and do not compute with the values of the elements, with the
 * smallest and the largest number of operands of each. The first operand
 * is the collection; the other operands (a count, an index, a span) say
 * which positions are selected.
 *
 * When the selection operands do not change with the variable, the result
 * is a linear function of the collection: the same positions of the
 * derivative of the collection are the derivative of the result
 * (`d/du Last(h(u)) = Last(h′(u))`). The derivative of a collection has the
 * same length as the collection, so a selection out of range is out of
 * range in the derivative too, and gives the same absence or error.
 *
 * Not in this table: the operators whose selection depends on the values
 * of the elements (`Sort`, `Filter`, `Unique`, `Dedup`, `TakeWhile`,
 * `DropWhile`, `MaxBy`, `MinBy`, `Position`), and the operators that add
 * values to the collection or group its elements (`Insert`, `ReplaceAt`,
 * `Append`, `Join`, `Chunk`, `Partition`, `Cycle`, `Repeat`).
 */
const ELEMENT_SELECTOR_ARITY: Record<string, [number, number]> = {
  At: [2, Infinity],
  First: [1, 1],
  Second: [1, 1],
  Third: [1, 1],
  Last: [1, 1],
  Rest: [1, 1],
  Most: [1, 1],
  Reverse: [1, 1],
  Take: [2, 2],
  Drop: [2, 2],
  DeleteAt: [2, 2],
  RotateLeft: [1, 2],
  RotateRight: [1, 2],
  Slice: [2, 3],
};

/**
 * How the selection of `expr` changes with `v`:
 *
 * - `'linear'`: `expr` is a point accessor (`PointX`, `PointY`, `PointZ`
 *   with one operand) or an element selector (`ELEMENT_SELECTOR_ARITY`)
 *   whose selection operands are constant for a derivative with respect to
 *   `v` (`isConstantIndex()`). It is linear in its first operand.
 * - `'variable'`: `expr` is an element selector and a selection operand
 *   changes with `v` (`Take(L, u)`, `At(L, u)`). A count, an index or a
 *   span is an integer, so its value cannot change continuously, and the
 *   derivative has no closed form.
 * - `'keyed'`: `expr` is `At` of a dictionary or a record, or `At` with a
 *   string key (`At({"a": u, "b": u²}, "b")`). Its elements are not
 *   positions of an indexed collection: the derivative of a constant one
 *   is `At` of the zero of the value, and the others decline.
 * - `undefined`: `expr` is not a selector, or has a number of operands that
 *   the selector does not take.
 */
function selectorKind(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number
): 'linear' | 'variable' | 'keyed' | undefined {
  if (POINT_ACCESSOR_SLOT[expr.operator] !== undefined)
    return expr.nops === 1 ? 'linear' : undefined;
  const arity = ELEMENT_SELECTOR_ARITY[expr.operator];
  if (arity === undefined) return undefined;
  if (expr.nops < arity[0] || expr.nops > arity[1]) return undefined;
  // Only `At` reads by a key. The other selectors read by position also
  // when the type of the container can be a dictionary
  // (`list<number> | dictionary<number>`): `accessorOfContainerDerivative()`
  // then requires a written-out list.
  if (
    expr.operator === 'At' &&
    (mayBeKeyedCollectionType(expr.op1.type.type) ||
      expr.ops.slice(1).some((op) => isString(op)))
  )
    return 'keyed';
  return expr.ops.slice(1).every((op) => isConstantIndex(op, v, depth))
    ? 'linear'
    : 'variable';
}

/** Whether a value of type `t` can be a dictionary or a record (`t`, or an
 * arm of `t` when it is a union, is one), a collection read by keys. */
function mayBeKeyedCollectionType(
  t: Type,
  seen: AliasDescent = undefined
): boolean {
  // A self-referential alias is unfolded once per path of the walk
  // (`unfoldAliasOnDescent()`): `type alias cyc = cyc | list<number>`
  // reaches itself through a union arm.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (r === 'dictionary' || r === 'record') return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'dictionary' || r.kind === 'record') return true;
  if (r.kind === 'union')
    return r.types.some((arm) => mayBeKeyedCollectionType(arm, unfolded.seen));
  return false;
}

/** `PointX`, `PointY`, `PointZ` or `At` over a zipped `PointList`. */
function isAccessorOfZippedPointList(
  expr: Expression
): expr is Expression & { op1: Expression; ops: Expression[] } {
  if (!isFunction(expr)) return false;
  const accessor =
    (POINT_ACCESSOR_SLOT[expr.operator] !== undefined && expr.nops === 1) ||
    (expr.operator === 'At' && expr.nops === 2);
  return accessor && isZippedPointList(expr.op1);
}

/**
 * Whether `arg`, an argument of a call, is an accessor that selects an
 * element that does not depend on `v`, from a literal container that can
 * depend on it (`At([w, [v, 1]], 1)`). The argument is then constant and adds
 * no term to the chain rule. Its derivative does not always show it: for a
 * list `w`, it is a list of zeros and not the scalar 0.
 */
function selectsConstant(arg: Expression, v: string): boolean {
  if (!isFunction(arg) || shadowsLibraryOperator(arg, { calculus: true }))
    return false;
  const selected = selectedOperand(arg);
  return selected !== undefined && !dependsOnVariable(selected, v);
}

/**
 * Whether the index `index` of an `At` is constant for a derivative with
 * respect to `v`: it does not depend on `v`, or it is pure and its
 * derivative is `0`. The second case is an index such as `⌈u⌉`, which jumps
 * at each integer and is constant between the jumps (`D(⌈u⌉) = 0`).
 */
function isConstantIndex(index: Expression, v: string, depth: number): boolean {
  if (!dependsOnVariable(index, v)) return true;
  if (!index.isPure) return false;
  return differentiate(index, v, depth + 1)?.isSame(0) === true;
}

/**
 * Whether the list of shape `dims` (the lengths, outermost first) whose
 * cells are `cell` has at most `MAX_DERIVATIVE_NODES` nodes. The count
 * starts at the innermost length, as `zeroList()` builds the list: each
 * level has one node for the list and its length times the nodes of one
 * element (`[2, 10000]` of numbers is 2 × (10000 + 1) + 1 = 20003 nodes).
 */
function zeroListFitsBudget(cell: Expression, dims: number[]): boolean {
  let nodes = isFunction(cell) ? cell.nops + 1 : 1;
  for (let i = dims.length - 1; i >= 0; i--) {
    nodes = nodes * dims[i] + 1;
    if (nodes > MAX_DERIVATIVE_NODES) return false;
  }
  return true;
}

/**
 * The list of shape `dims` (the lengths, outermost first) whose cells are
 * `cell`. The number of nodes is checked against the size limit of a
 * differentiation (`MAX_DERIVATIVE_NODES`) BEFORE the list is built: a
 * declared length can be very large (`vector<integer^100000000>`), and the
 * check of the result in `differentiate()` runs only after the result is
 * built. A list over the limit stops the differentiation, which declines,
 * as for any other result over the limit.
 */
function zeroList(cell: Expression, dims: number[]): Expression {
  if (!zeroListFitsBudget(cell, dims)) {
    differentiationOverBudget = true;
    throw kOverBudget;
  }
  const ce = cell.engine;
  let zero = cell;
  for (const n of [...dims].reverse()) {
    const element = zero;
    zero = ce.function(
      'List',
      Array.from({ length: n }, () => element)
    );
  }
  return zero;
}

/**
 * The zero of a value of type `t`: `0` for a number, the point
 * `(0, …, 0)` for a point of known arity whose coordinates can be numbers
 * (a tuple, or a union of tuples of the same arity), a list of zeros for a
 * list whose lengths are all known and whose cells have a zero
 * (`vector<integer^2>` gives `[0, 0]`, `list<tuple<integer, integer>^2>`
 * gives `[(0, 0), (0, 0)]`), `undefined` for any other type.
 */
function zeroOfType(
  ce: Expression['engine'],
  t: Type,
  seen: AliasDescent = undefined
): Expression | undefined {
  if (isSubtype(t, 'number')) return ce.Zero;
  // A self-referential alias is unfolded once per path of the walk
  // (`unfoldAliasOnDescent()`): `type alias cyc = cyc | list<number>`
  // reaches itself.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return undefined;
  const r = unfolded.type;
  if (typeof r === 'string') return undefined;
  if (r.kind === 'list') {
    // A plain list (no `dimensions`) and a tensor of unknown rank (`null`)
    // have no known length. A length of `-1` is an open length.
    const dims = r.dimensions;
    if (!dims || dims.some((n) => !Number.isInteger(n) || n < 0))
      return undefined;
    const cell = zeroOfType(ce, r.elements, unfolded.seen);
    if (cell === undefined) return undefined;
    return zeroList(cell, dims);
  }
  const arms = r.kind === 'union' ? r.types.map(resolveTypeAlias) : [r];
  let arity: number | undefined;
  for (const arm of arms) {
    if (typeof arm === 'string' || arm.kind !== 'tuple') return undefined;
    const elements = arm.elements;
    if (elements === undefined) return undefined;
    // A coordinate typed `unknown` (a function whose parameter has no
    // inferred type yet) can hold a number.
    if (
      !elements.every(
        (x) => isSubtype(x.type, 'number') || isSubtype('number', x.type)
      )
    )
      return undefined;
    if (arity !== undefined && arity !== elements.length) return undefined;
    arity = elements.length;
  }
  if (arity === undefined) return undefined;
  return ce.function(
    'Tuple',
    Array.from({ length: arity }, () => ce.Zero)
  );
}

/**
 * `d`, the derivative of `op`, an element of a written-out collection or a
 * value arm of a piecewise expression. When `d` is the scalar `0` and the
 * type of `op` is a point or a list of known lengths, the result is the
 * zero of that type (`zeroOfType()`): the derivative of the constant point
 * `Q := (1, 2)` in `[(t, t²), Q]` is the point `(0, 0)`, so the derivative
 * of the list is `[(1, 2t), (0, 0)]` and not `[(1, 2t), 0]`, a list that
 * mixes a point and a number. A number keeps the scalar `0`. When the type
 * of `op` has no zero here (a list of unknown length, a type that is not
 * known), `d` stays the scalar `0`.
 *
 * When the type of `op` says that it can be absent (it has a `missing`
 * arm, as `missing | tuple<integer, integer>`), a zero built from the type
 * would turn an absent value into a present point. The zero is then built
 * from the VALUE of `op` when `op` does not depend on `v` and its value is
 * known (`zeroOfConstantContainerValue()`): `Missing` stays `Missing`, and
 * `(1, 2)` gives `(0, 0)`. Otherwise `d` stays the scalar `0`, and a
 * selector that reads the list declines (`withZeroPoints()`).
 */
function withZeroOfShape(op: Expression, d: Expression, v: string): Expression {
  if (!d.isSame(0)) return d;
  if (typeContainsMissing(op.type.type)) {
    if (dependsOnVariable(op, v)) return d;
    return zeroOfConstantContainerValue(op) ?? d;
  }
  return zeroOfType(d.engine, op.type.type) ?? d;
}

/**
 * The derivative of `expr`, a symbol that is not the variable and is not a
 * user function: the zero of its shape when that zero holds a point, and
 * the scalar `0` otherwise.
 *
 * The scalar `0` is a zero for a number, and for a list or a matrix of
 * numbers, because `0` adds to them and multiplies them element by element.
 * It is not a zero for a point: `Add` of a point and a number is a type
 * error. So with `p := (1, 2)`, the sum rule for `p + (sin u, u²)` needs
 * `(0, 0) + (cos u, 2u)`, and the product rule for `u²·p` needs
 * `2u·p + u²·(0, 0)`.
 *
 * The zero is built from the value of the symbol when it is known
 * (`zeroOfConstantContainerValue()`, which keeps an absent element absent:
 * `[(1, 2), Missing]` gives `[(0, 0), Missing]`), and otherwise from its
 * type (`zeroOfConstantValue()`: `tuple<real, real>` gives `(0, 0)`, a list
 * of points of unknown length gives `Map(x ↦ (0, 0), S)`). A zero built
 * from a type whose lengths are known and larger than the size limit of a
 * differentiation stops the differentiation (`zeroList()`).
 *
 * A symbol whose type cannot hold a point (`typeMayHoldPoint()`: a number,
 * a list of numbers, a string) is not evaluated, and no zero is built for
 * it: `vector<real^30000>` gives the scalar `0`.
 *
 * When the type names a point but gives no zero of one shape
 * (`typeNamesPoint()`: `number | tuple<real, real>`,
 * `broadcastable<tuple<real, real>>`), the scalar `0` is not a zero for each
 * of its values, and the value decides, also when the evaluation of `D`
 * hides it (`zeroOfHiddenValue()`). `undefined`, and the derivative
 * declines, when the value does not decide either.
 */
function zeroOfConstantSymbol(expr: Expression): Expression | undefined {
  const ce = expr.engine;
  if (!typeMayHoldPoint(expr.type.type)) return ce.Zero;
  // A symbol is always pure, but its stored value need not be (a `Block`
  // that assigns a variable): such a value is not evaluated here, and the
  // zero is built from the type.
  const value = expr.value;
  const zero =
    (value?.isPure ? zeroOfConstantContainerValue(value) : undefined) ??
    zeroOfConstantValue(expr, true);
  if (zero !== undefined && containsTuple(zero)) return zero;
  return typeNamesPoint(expr.type.type) ? zeroOfHiddenValue(expr) : ce.Zero;
}

/**
 * The zero of the value of the symbol `expr`, read outside the shield that
 * hides the values of the coefficients of a formula (`inFormulaCaller()`):
 * the coefficient stays a symbol in the derivative, and only the shape of
 * its zero is read. A local with the inferred type `number | tuple` that
 * holds `4` or `m + 1` has the zero `0`, and one that holds `(1, 2)` has the
 * zero `(0, 0)`.
 *
 * `undefined` when the symbol has no value, when the value, or a value that
 * it reads, is not pure (it is not evaluated here), and when the type of
 * the value names a point and gives no zero of one shape.
 */
function zeroOfHiddenValue(expr: Expression): Expression | undefined {
  noteHiddenValueRead();
  return inFormulaCaller(() => {
    const value = expr.value;
    if (value === undefined || !isTransitivelyPure(value)) return undefined;
    const known = zeroOfConstantContainerValue(value);
    if (known !== undefined) return known;
    const zero = zeroOfConstantValue(value, true);
    if (zero !== undefined && containsTuple(zero)) return zero;
    return typeNamesPoint(value.type.type) ? undefined : expr.engine.Zero;
  });
}

/** The most elements of a constant collection whose sum is computed to read the
 * shape of its derivative. The exact sum of a long list of rationals is slow, and
 * the derivative does not need its value. */
const MAX_REDUCTION_ELEMENTS = 1000;

/**
 * The zero of the shape of `reduction`, the `Sum` or the `Product` of the
 * elements of a collection that does not depend on the variable: `[0, 0]` for
 * the sum of `[[1, 2], [3, 4]]`, and `(0, 0)` for a list of points.
 *
 * The shape is the one of the value, read outside the shield that hides the
 * values of the coefficients (`inFormulaCaller()`). The type does not give it:
 * the type of `sum(2p)` is `number` for a parameter `p` with no declared type,
 * which can hold a list of rows. `undefined` when the value is not known, and
 * when the collection has more than `MAX_REDUCTION_ELEMENTS` elements or an
 * unknown number of them.
 */
function zeroOfConstantReduction(
  reduction: Expression & FunctionInterface
): Expression | undefined {
  noteHiddenValueRead();
  return inFormulaCaller(() => {
    if (!isTransitivelyPure(reduction)) return undefined;
    const count = reduction.op1.evaluate().count;
    if (count === undefined || !(count <= MAX_REDUCTION_ELEMENTS))
      return undefined;
    const value = reduction.evaluate();
    if (
      !value.isValid ||
      containsOperator(value, 'Sum') ||
      containsOperator(value, 'Product') ||
      containsOperator(value, 'Reduce')
    )
      return undefined;
    if (isNumber(value))
      return value.isFinite ? reduction.engine.Zero : undefined;
    const zero =
      zeroOfConstantContainerValue(value) ??
      zeroOfType(reduction.engine, value.type.type);
    if (zero !== undefined && !zero.isSame(0)) return zero;
    return isSubtype(value.type.type, 'number')
      ? reduction.engine.Zero
      : undefined;
  });
}

/**
 * The type `t` without the ranges of its numbers, also inside a transparent
 * alias (`stripNumericRanges()` keeps a reference as it is): the derivative
 * of a point of type `tuple<real<1..>, real<1..>>`, or of an alias of it, is
 * `(0, 0)`, outside those ranges. An alias whose definition has no range is
 * kept, so the type still prints its name. An alias met again inside itself
 * gives `unknown`.
 */
export function stripNumericRangesThroughAliases(
  t: Type,
  seen: AliasDescent = undefined
): Type {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return 'unknown';
  const r = unfolded.type;
  const inner = (x: Type) => stripNumericRangesThroughAliases(x, unfolded.seen);
  let stripped: Type;
  if (typeof r === 'string') stripped = r;
  else if (r.kind === 'union') {
    const types = r.types.map(inner);
    stripped = types.every((x, i) => x === r.types[i])
      ? r
      : stripNumericRanges({ ...r, types });
  } else if (
    r.kind === 'list' ||
    r.kind === 'set' ||
    r.kind === 'collection' ||
    r.kind === 'indexed_collection' ||
    r.kind === 'broadcastable'
  ) {
    const elements = inner(r.elements);
    stripped = elements === r.elements ? r : { ...r, elements };
  } else if (r.kind === 'tuple') {
    const elements = r.elements.map((el) => {
      const type = inner(el.type);
      return type === el.type ? el : { ...el, type };
    });
    stripped = elements.every((el, i) => el === r.elements[i])
      ? r
      : { ...r, elements };
  } else if (r.kind === 'intersection') {
    // `stripNumericRanges()` keeps the first member that is a numeric tier,
    // so a member that is an alias is unfolded first, also an alias without
    // a range (`Scalar & !0` with `Scalar = real` gives `real`).
    const types = r.types.map((m) => inner(resolveTypeAlias(m)));
    stripped = stripNumericRanges(
      types.every((x, i) => x === r.types[i]) ? r : { ...r, types }
    );
  } else stripped = stripNumericRanges(r);
  return stripped === r ? t : stripped;
}

/**
 * The type of the derivative of a symbol of type `t` that is not the
 * variable, as `zeroOfConstantSymbol()` builds it: `number` for a type
 * that cannot hold a point (the scalar `0`, also for a list of numbers),
 * `t` for a type that names a point (its zero point, or an unevaluated
 * derivative), and `number | t` for a type that can hold a point without
 * naming one (`list<any>`: the scalar `0`, or a zero built from a value).
 */
export function constantSymbolDerivativeType(t: Type): Type {
  if (!typeMayHoldPoint(t)) return 'number';
  if (typeNamesPoint(t)) return t;
  return widen('number', t);
}

/**
 * Whether the type `t` names a point at some level: a tuple, or a union, a
 * `broadcastable<T>` or a collection with a part that names one. `false`
 * for `unknown` and `any`, which name no shape.
 */
function typeNamesPoint(t: Type, seen: AliasDescent = undefined): boolean {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r === 'string') return r === 'tuple';
  if (r.kind === 'tuple') return true;
  if (r.kind === 'union')
    return r.types.some((arm) => typeNamesPoint(arm, unfolded.seen));
  if (
    r.kind === 'broadcastable' ||
    r.kind === 'list' ||
    r.kind === 'set' ||
    r.kind === 'collection' ||
    r.kind === 'indexed_collection'
  )
    return typeNamesPoint(r.elements, unfolded.seen);
  return false;
}

/**
 * Whether a value of type `t` can be a point or hold a point at some level.
 * `false` for a number, a string, a boolean, and a list, a set or a
 * collection whose elements cannot hold a point. `true` for a tuple, for a
 * union with an arm that can hold a point, and for every other type
 * (`unknown`, `any`, a dictionary), whose values are not known from the type.
 */
function typeMayHoldPoint(t: Type, seen: AliasDescent = undefined): boolean {
  if (isSubtype(t, 'number')) return false;
  // A self-referential alias is unfolded once per path of the walk
  // (`unfoldAliasOnDescent()`).
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (r === 'range') return false;
  if (typeof r === 'string')
    return !isSubtype(r, 'string') && !isSubtype(r, 'boolean');
  if (r.kind === 'tuple') return true;
  if (r.kind === 'union')
    return r.types.some((arm) => typeMayHoldPoint(arm, unfolded.seen));
  if (
    r.kind === 'list' ||
    r.kind === 'set' ||
    r.kind === 'collection' ||
    r.kind === 'indexed_collection'
  )
    return typeMayHoldPoint(r.elements, unfolded.seen);
  return true;
}

/**
 * Whether `arg`, an argument of a call, or `argPrime`, its derivative, is a
 * point or holds a point: then the chain rule `F′(g)·g′` has no correct
 * form, and the derivative of the call declines.
 *
 * A partial derivative `F′(g)` with respect to an argument that is a point
 * is a gradient, and its product with the derivative of the point is a dot
 * product. The `Multiply` of the chain rule multiplies each coordinate
 * instead: with `p := (1, 2)`, it would give the point
 * `(-cos u·Norm′(…), -Norm′(…))` for the derivative of the number
 * `Norm(p - (sin u, u))`.
 *
 * The test reads the types, not the structure: the derivative of `u·p` is
 * the symbol `p`, which has no `Tuple` node, and the derivative of a number
 * `h(u, (1, 2))` holds a `Tuple` as a constant argument of `h′`.
 */
function isPointDerivative(arg: Expression, argPrime: Expression): boolean {
  return isPointValued(arg) || isPointValued(argPrime);
}

/**
 * Whether `call`, a call of `fn` with the argument `arg` at slot `slot`, is
 * not known to apply `fn` to each element of `arg` while `arg`, or
 * `argPrime`, the derivative of `arg`, can be a collection: then the chain
 * rule `F′(g)·g′` has no correct form, and the derivative of the call
 * declines, as for a point argument (`isPointDerivative()`).
 *
 * The `Multiply` of the chain rule multiplies each element of `g′`. That is
 * correct only when the call is the list of the calls on the elements: its
 * type is a collection and the slot maps to the cells (`mappedSlots()`:
 * `Sin`, a function with a `broadcastable<number>` parameter). For any
 * other call, the product has the wrong shape:
 * - A call that reduces the collection to one number (`Min`, `Norm`, a
 *   function declared `(list<number>) -> number`) has a gradient as its
 *   partial derivative, and the product with `g′` is a dot product: the
 *   `Multiply` gives the list `[2x·Min′(…), (2x - 2)·Min′(…)]` for the
 *   derivative of the number `Min([x^2, (x - 1)^2])`.
 * - A call whose type is a union or `expression` (`MatrixMultiply(L, L)`,
 *   `CharacteristicPolynomial(M)` inside `D`), a tuple (`Quartiles(L)`) or a
 *   collection that is not the list of the element calls (`Sort(L)`, a
 *   function declared `(list<number>) -> list<number>`).
 *
 * An argument can be a collection when its type is a collection or a union
 * with a collection member (`x·U`, with `U: number | list<number>`).
 */
function isUnmappedCollectionDerivative(
  fn: Expression,
  slot: number,
  call: Expression | undefined,
  arg: Expression,
  argPrime: Expression
): boolean {
  if (!canBeCollection(arg.type.type) && !canBeCollection(argPrime.type.type))
    return false;
  if (call === undefined || !call.type.matches('collection')) return true;
  return mappedSlots(fn)?.(slot) !== 'cells';
}

/** Whether a value of type `t` can be a number, and each of its values is a
 * number or a tensor of numbers (`broadcastable<number>`,
 * `number | list<number>`). An operator that maps over a tensor (`Abs`)
 * then has the derivative of its scalar rule, cell by cell. A type that is
 * a collection (`list<number>`, a tuple) is not read here. */
function mapsAsScalar(t: Type): boolean {
  return isSubtype(t, BROADCASTABLE_NUMBER) && !isSubtype(t, 'collection');
}

const BROADCASTABLE_NUMBER = parseType('broadcastable<number>');

/** Whether `t` is a collection type or a union with a collection member.
 * A string is not a collection here, as in `differentiateMappedCall()`, and
 * neither is `never`. A transparent alias is unfolded
 * (`unfoldAliasOnDescent()`), once per path of the walk; a nominal
 * reference stays folded. */
function canBeCollection(t: Type, seen: AliasDescent = undefined): boolean {
  if (t === 'never' || isSubtype(t, 'string')) return false;
  if (isSubtype(t, 'collection')) return true;
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r !== 'object' || r.kind !== 'union') return false;
  return r.types.some((arm) => canBeCollection(arm, unfolded.seen));
}

/** Whether the type of `expr` is a point or a list of points. */
function isPointValued(expr: Expression): boolean {
  return expr.type.matches('tuple') || expr.type.matches('list<tuple>');
}

/** Whether the component `c` of a `PointList` can be a number: its type is a
 * number type, or an open type that does not exclude a number
 * (`broadcastable<number>`, the type of `PointX(P)` for a `P` with no type).
 * When the value of such a component is a list, the `PointList` is a list of
 * points, and the derivative of its norm is the list of the derivatives. A
 * component whose type is a collection is not read here. */
function mayBeCoordinate(c: Expression): boolean {
  return typeMayHoldNumber(c) && !isSubtype(c.type.type, 'collection');
}

/** Whether the product of the component `c` of a point and its derivative
 * `cPrime` with respect to `v` can be a matrix product, which is not the
 * product cell by cell: both can be a matrix (`W·x` and `W`, with `W`
 * declared `broadcastable<number>`). The variable `v` is a number, also when
 * its type is `broadcastable<number>`. */
function mayBeMatrixProduct(
  c: Expression,
  cPrime: Expression,
  v: string
): boolean {
  const atNumber = { [v]: c.engine.One };
  return (
    mayBeMatrixValued(cPrime) &&
    mayBeMatrixValued(c) &&
    mayBeMatrixValued(cPrime.subs(atNumber)) &&
    mayBeMatrixValued(c.subs(atNumber))
  );
}

/**
 * The components of `vec`, the operand of a norm `|vec|`, or `null` when
 * they are not known statically.
 *
 * A `Tuple` has its operands as components, and so does a `PointList` whose
 * operands can all be numbers (`mayBeCoordinate()`). A call that has such a
 * value is expanded, and the expansion gives the components: the call of a user
 * function that is not recursive (`userFunctionBody()`: the arguments in
 * place of the parameters of its literal, or, with no literal, the
 * evaluation of the call over wildcards), the application of a function
 * literal (its body, not evaluated), and the application of the derivative
 * of such a function, `Apply(Derivative(f, n), t)`, whose function literal
 * is the value of the evaluated `Derivative`. The norm
 * of a point-valued function that a document declares `function` and then
 * assigns, `t ↦ |f′(t)|`, has a derivative this way. When a function is
 * defined with no declaration, the evaluation of its body over holes
 * (`derivative()`) gives a `Sqrt` of the components instead.
 *
 * An expansion is expanded again, at most `depth` times.
 */
function normComponents(
  vec: Expression,
  variable: string,
  depth = 4
): ReadonlyArray<Expression> | null {
  if (isFunction(vec, 'Tuple')) return vec.ops;
  if (isFunction(vec, 'PointList'))
    return vec.ops.every(mayBeCoordinate) ? vec.ops : null;
  if (depth === 0 || !isFunction(vec)) return null;
  const ce = vec.engine;
  let expanded: Expression | undefined;
  if (vec.operator === 'Apply') {
    let fn = vec.op1;
    const args = vec.ops.slice(1);
    if (isFunction(fn, 'Derivative')) {
      const f = fn.op1;
      if (isSymbol(f) && isRecursiveUserFunction(f)) return null;
      fn = fn.evaluate();
    }
    if (isFunction(fn, 'Function'))
      expanded = partialFromFunctionLiteral(ce, fn, args, variable);
  } else {
    const opSym = withCallableBinding(vec, () => ce.symbol(vec.operator));
    if (isUserFunction(opSym) && !isRecursiveUserFunction(opSym))
      expanded = withCallableBinding(vec, () =>
        userFunctionBody(opSym, vec.ops, variable)
      );
  }
  if (expanded === undefined || containsSame(expanded, vec)) return null;
  return normComponents(expanded, variable, depth - 1);
}

/** Whether `expr` is a `Tuple` or has a `Tuple` among its subexpressions. */
function containsTuple(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  return expr.operator === 'Tuple' || expr.ops.some(containsTuple);
}

/**
 * Whether `expr` is a zero that `zeroOfConstantValue()` or `zeroOfType()`
 * builds: the scalar `0`, a tuple or a list whose elements are zeros, or
 * `Map(x ↦ z, xs)` where `z` is a zero. The derivative of a container
 * that is such a zero says that the container is constant.
 */
function isZeroValue(expr: Expression): boolean {
  if (expr.isSame(0)) return true;
  if (isFunction(expr, 'Tuple') || isFunction(expr, 'List'))
    return expr.ops.every(isZeroValue);
  // The canonical form of a function literal holds its body in a `Block`.
  if (isFunction(expr, 'Block') && expr.nops === 1)
    return isZeroValue(expr.op1);
  if (isFunction(expr, 'Map') && expr.nops === 2) {
    const fn = expr.op1;
    return isFunction(fn, 'Function') && isZeroValue(fn.op1);
  }
  return false;
}

/**
 * The zero of the VALUE of `container`, an expression that does not depend
 * on the variable: each number is `0`, each absence marker (`Missing`,
 * `NaN`) stays as it is, and the tuples, lists and
 * dictionaries keep their structure (`[(1, 2), Missing]` gives
 * `[(0, 0), Missing]`). A selector applied to this zero gives an absent
 * value where the selector applied to the container does.
 *
 * `undefined` when the value is not known (a symbol with no value, an
 * expression that is not pure), is not written out (a lazy collection), or
 * has more nodes than the size limit of a differentiation.
 */
function zeroOfConstantContainerValue(
  container: Expression
): Expression | undefined {
  if (!container.isPure) return undefined;
  const count = container.count;
  if (typeof count === 'number' && count > MAX_DERIVATIVE_NODES)
    return undefined;
  const ce = container.engine;
  let nodes = 0;
  const zero = (e: Expression): Expression | undefined => {
    nodes += 1;
    if (nodes > MAX_DERIVATIVE_NODES) return undefined;
    if (isAbsentSymbol(e)) return e;
    if (isNumber(e)) return e.isNaN ? e : ce.Zero;
    if (isFunction(e, 'Tuple') || isFunction(e, 'List')) {
      const ops: Expression[] = [];
      for (const op of e.ops) {
        const z = zero(op);
        if (z === undefined) return undefined;
        ops.push(z);
      }
      return ce.function(e.operator, ops);
    }
    if (isDictionary(e)) {
      const entries: Expression[] = [];
      for (const [key, value] of e.entries) {
        const z = zero(value);
        if (z === undefined) return undefined;
        entries.push(ce.function('KeyValuePair', [ce.string(key), z]));
      }
      return ce.function('Dictionary', entries);
    }
    return undefined;
  };
  return zero(container.evaluate());
}

/**
 * The derivative of `expr`, a value that is constant (or constant between
 * its jumps): the zero of its shape.
 *
 * - The type of `expr` gives the shape (`zeroOfType()`): `Last(P)` for a
 *   list of points `P` gives `(0, 0)`.
 * - A list whose type has no length and whose elements have a zero gives
 *   a list of zeros as long as `expr`: when `readCount` is true and the
 *   number of elements of `expr` is known and the list is within the size
 *   limit (`zeroListFitsBudget()`), the list itself (`[1, 2, 3]` gives
 *   `[0, 0, 0]`), otherwise `Map(x ↦ 0, expr)` (`Take(P, ⌈u⌉)` gives
 *   `Map(x ↦ (0, 0), Take(P, ⌈u⌉))`). The number of elements is read only
 *   for a value that does not depend on the variable.
 * - The scalar `0` when the shape is not known.
 *
 * `undefined` when the type of `expr` has a `missing` arm at any level: the
 * value, or one of its elements, can be absent, and a zero built from the
 * type would turn that absence into a present zero (`Last(P)` is
 * `Missing` when `P` is `[(1, 2), Missing]`). Use the value of a constant
 * then (`zeroOfConstantContainerValue()`).
 */
function zeroOfConstantValue(
  expr: Expression,
  readCount: boolean
): Expression | undefined {
  const ce = expr.engine;
  if (typeContainsMissing(expr.type.type)) return undefined;
  const type = stripMissingFromType(expr.type.type);
  const zero = zeroOfType(ce, type);
  if (zero !== undefined) return zero;
  if (!isSubtype(type, 'list')) return ce.Zero;
  const element = collectionElementType(type);
  const cell =
    element === undefined
      ? undefined
      : zeroOfType(ce, stripMissingFromType(element));
  if (cell === undefined) return ce.Zero;
  const count = readCount ? expr.count : undefined;
  if (
    typeof count === 'number' &&
    Number.isInteger(count) &&
    count >= 0 &&
    zeroListFitsBudget(cell, [count])
  )
    return zeroList(cell, [count]);
  return ce.function('Map', [
    ce.function('Function', [cell, ce.symbol('x')]),
    expr,
  ]);
}

/**
 * `terms`, the derivatives of the terms of the sum `sum`, with a list of zeros
 * for a term that is a list of numbers and does not depend on `v`. The sum of
 * a list and a number is a list, so the derivative of `|[1, 2]| + v` is
 * `[0, 0] + 1 = [1, 1]`, and `0 + 1` is not.
 *
 * The scalar `0` is kept when it is enough: the derivative of another term is
 * a collection with as many levels, and no element of the constant list can
 * be absent.
 *
 * It is also used, in place of a list of zeros too, when the derivative of
 * another term can be a list that its type does not show (a parameter `u`
 * with no declared type): `add()` reads such a term as a number, and
 * `[0, 0] + u` would be `[u, u]`, a list whose elements each hold the list
 * `u`. The result then has the shape of `u` only: the levels of a constant
 * matrix and an absent element of the constant list are lost. A symbol with no
 * value whose type is a number is read as a number. When a conditional hides
 * the list, one branch can be a list and another a number, and `terms` is not
 * changed.
 *
 * A sum that does not depend on `v` is not changed.
 */
function withZerosOfListTerms(
  sum: Expression & FunctionInterface,
  terms: Expression[],
  v: string
): Expression[] {
  const isConstantList = sum.ops.map((op) => {
    const type = stripMissingFromType(op.type.type);
    return (
      isSubtype(type, 'indexed_collection') &&
      !isSubtype(type, 'tuple | string') &&
      !typeMayHoldPoint(type) &&
      !dependsOnVariable(op, v)
    );
  });
  if (!isConstantList.includes(true) || !dependsOnVariable(sum, v))
    return terms;
  // The number of elements of a list can come from the value of a symbol.
  noteHiddenValueRead();
  const others = terms.filter((_, i) => !isConstantList[i]);
  if (inFormulaCaller(() => others.some((x) => mayHideList(x, v)))) {
    if (others.some((x) => CONDITIONALS.some((op) => containsOperator(x, op))))
      return terms;
    return terms.map((term, i) => (isConstantList[i] ? sum.engine.Zero : term));
  }
  const levels = Math.max(...others.map((x) => collectionLevels(x.type.type)));
  return terms.map((term, i) => {
    if (!isConstantList[i]) return term;
    const isZero = term.isSame(0);
    if (!isZero && isZeroValue(term)) return term;
    const type = sum.ops[i].type.type;
    if (
      isZero &&
      !typeContainsMissing(type) &&
      collectionLevels(type) <= levels
    )
      return term;
    return zeroOfNumericCollection(sum.ops[i]) ?? term;
  });
}

/** The number of nested levels of a value of type `t`: 0 for a number, 1 for a
 * list of numbers, 2 for a matrix. A level that can be a number or a list
 * (the elements of a tensor of unknown rank) is not counted. */
function collectionLevels(t: Type): number {
  let levels = 0;
  let type: Type | undefined = stripMissingFromType(t);
  while (
    type !== undefined &&
    isSubtype(type, 'collection') &&
    !isSubtype(type, 'string')
  ) {
    levels += 1;
    type = collectionElementType(type);
  }
  return levels;
}

/** The operators that read a part of a collection, which can be a list. */
const PART_READERS: ReadonlySet<string> = new Set([
  'At',
  'First',
  'Last',
  'Field',
]);

/** The operators whose value is the value of one of their operands. */
const CONDITIONALS: readonly string[] = ['If', 'Which', 'When'];

/**
 * Whether the value of `expr` can be a list that its type does not show: a
 * symbol holds a list, or `expr` maps over the elements of an operand that
 * holds one, or has such an operand as a branch. A type that shows a possible
 * list (`number | list<number>`, `broadcastable<number>`) hides nothing:
 * `add()` keeps the sum `u + [0, 0]` for it, which is right for a number and
 * for a list. The value of a symbol, and
 * of a part of a collection that does not depend on `v`, is read, so the caller
 * sets aside the shield of the coefficients (`inFormulaCaller()`). A function
 * that reduces a list to a number (`Max(w)`, `Length(w)`) is not read.
 */
function mayHideList(expr: Expression, v: string): boolean {
  const t = resolveTypeAlias(expr.type.type);
  if (canBeCollection(t)) return false;
  if (typeof t === 'object' && t.kind === 'broadcastable') return false;
  if (isSymbol(expr)) {
    const value = expr.value;
    return value !== undefined && canBeCollection(value.type.type);
  }
  if (!isFunction(expr)) return false;
  if (PART_READERS.has(expr.operator))
    return (
      !dependsOnVariable(expr, v) &&
      isTransitivelyPure(expr) &&
      canBeCollection(expr.evaluate().type.type)
    );
  if (CONDITIONALS.includes(expr.operator))
    return expr.ops.some((op) => mayHideList(op, v));
  const opSym = expr.engine.symbol(expr.operator);
  // `mappedSlots()` does not read the variadic operators (`Add`, `Multiply`).
  const mapsAll = opSym.operatorDefinition?._mapsEveryOperand === true;
  const slotAt = mappedSlots(opSym);
  return expr.ops.some(
    (op, i) => (mapsAll || slotAt?.(i) !== undefined) && mayHideList(op, v)
  );
}

/**
 * The zeros of the shape of `expr`, a collection of numbers that does not
 * depend on the variable. The value of `expr` gives the shape when it is
 * known (an absent element stays absent), then the lengths of its type, then
 * its number of elements. When none of them is known, or when the list is
 * over the size limit (`zeroListFitsBudget()`), the result is `0 · expr`,
 * which the other terms of the sum do not enter: a `Map` would take them into
 * its function, and the sum would have no second derivative.
 * An infinite element that `expr` receives later then gives `NaN`.
 *
 * `undefined` when an element can be absent and the value is not known.
 */
function zeroOfNumericCollection(expr: Expression): Expression | undefined {
  const ce = expr.engine;
  return inFormulaCaller(() => {
    const known = isTransitivelyPure(expr)
      ? zeroOfConstantContainerValue(expr)
      : undefined;
    if (known !== undefined && !known.isSame(0)) return known;
    const t = expr.type.type;
    if (typeContainsMissing(t)) return undefined;
    const type = resolveTypeAlias(t);
    if (typeof type === 'object' && type.kind === 'list') {
      const dims = type.dimensions;
      if (dims?.every((n) => n >= 0) && zeroListFitsBudget(ce.Zero, dims)) {
        const zero = zeroOfType(ce, type);
        if (zero !== undefined) return zero;
      }
    }
    const element = collectionElementType(type);
    const count = expr.count;
    if (
      element !== undefined &&
      isSubtype(element, 'number') &&
      typeof count === 'number' &&
      Number.isInteger(count) &&
      zeroListFitsBudget(ce.Zero, [count])
    )
      return zeroList(ce.Zero, [count]);
    return ce.Zero.mul(expr);
  });
}

/**
 * `d`, the derivative of a value of type `t`, with each scalar `0` that
 * stands for a point replaced by the zero point (`zeroOfType()`), or
 * `undefined` when that cannot be decided.
 *
 * The elementwise rule and the piecewise rule give the zero of its shape
 * for a constant element or arm whose own type is a point
 * (`withZeroOfShape()`), and a derivative that is the scalar `0` as a
 * whole is read before this function (the selector rule of
 * `differentiateNode()`). One case remains, which this function repairs or
 * declines: an element or an arm whose own type did not give a shape (a
 * list of unknown length, a type that is not known) and that stayed the
 * scalar `0`, while the type of the container says that it is a point. An
 * accessor applied to a list that mixes points and scalars gives a wrong
 * value (`PointY([(1, 2t), 0])` is `[2t, Missing]`). The type of the ORIGINAL container says which elements
 * are points: a list of points is read element by element, a point is
 * kept, and the value arms of a piecewise derivative (`If`, `Which`) are
 * read with the same type. A derivative that is not a written-out list has
 * elements that cannot be read here, so it is accepted only when its
 * elements are numbers.
 */
function withZeroPoints(d: Expression, t: Type): Expression | undefined {
  const ce = d.engine;
  const type = stripMissingFromType(t);
  // A scalar `0` for a number is kept as it is. For a point or a list that
  // can be absent (`missing | tuple<…>`) it is not repaired: the zero point
  // would turn an absent value into a present one.
  if (d.isSame(0)) {
    if (isSubtype(type, 'number')) return d;
    return typeContainsMissing(t) ? undefined : zeroOfType(ce, type);
  }
  if (isFunction(d, 'If') || isFunction(d, 'Which')) {
    const isWhich = d.operator === 'Which';
    if (isWhich && d.nops % 2 !== 0) return undefined;
    const ops: Expression[] = [];
    for (const [i, op] of d.ops.entries()) {
      const isValueArm = isWhich ? i % 2 === 1 : i > 0;
      const arm = isValueArm ? withZeroPoints(op, t) : op;
      if (arm === undefined) return undefined;
      ops.push(arm);
    }
    return ce.function(d.operator, ops);
  }
  if (isSubtype(type, 'number') || isPointElementType(type)) return d;
  // A selection of a collection (`Take(xs′, 2)`, the derivative of
  // `Take(h(u), 2)`) gives elements of its collection. A selection that
  // this differentiator built has a collection that was repaired when the
  // selection was built (`accessorOfContainerDerivative()`), and any other
  // selection reads elements of a value, not zeros that stand for points.
  if (isFunction(d) && ELEMENT_SELECTOR_ARITY[d.operator] !== undefined)
    return d;
  // A list of zeros as long as a value (`Map(x ↦ (0, 0), Take(P, ⌈u⌉))`,
  // built by `zeroOfConstantValue()` from the type of its elements).
  if (isFunction(d, 'Map') && isZeroValue(d)) return d;
  // The elements are read with the type of the container WITHOUT its own
  // `missing` arm only: `stripMissingFromType()` also removes the `missing`
  // arm of the elements, which says that an element can be absent.
  const element =
    collectionElementType(withoutAbsentArm(t)) ?? collectionElementType(type);
  if (element === undefined) return undefined;
  if (isFunction(d, 'List')) {
    const ops: Expression[] = [];
    for (const op of d.ops) {
      const repaired = withZeroPoints(op, element);
      if (repaired === undefined) return undefined;
      ops.push(repaired);
    }
    return ce.function('List', ops);
  }
  // The derivative of a `Join` is the `Join` of the derivatives of its
  // operands. An operand that is a list contributes its elements, and is
  // repaired as a list of the type `t`; any other operand (a point) is one
  // element, and is repaired as an element. The derivative of a `ListJoin`
  // is read in the same way.
  if (isFunction(d, 'Join') || isFunction(d, 'ListJoin')) {
    const ops: Expression[] = [];
    for (const op of d.ops) {
      const repaired = withZeroPoints(
        op,
        op.type.matches('list') ? t : element
      );
      if (repaired === undefined) return undefined;
      ops.push(repaired);
    }
    return ce.function(d.operator, ops);
  }
  return isSubtype(stripMissingFromType(element), 'number') ? d : undefined;
}

/** The type `t` without its top-level `missing` arm (`missing | list<T>`
 * gives `list<T>`). The arms of the parts of `t` are kept. */
function withoutAbsentArm(t: Type): Type {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'union') return r;
  const arms = r.types.filter((arm) => arm !== 'missing');
  return arms.length === 1 ? arms[0] : { kind: 'union', types: arms };
}

/**
 * Whether the join of `d`, the derivative of an operand of a `Join`, would lose
 * its elements: a derivative that is not known is in it, outside the elements of
 * a written-out list. This is a `D` (`D(Sort([x, 2]), x)`), or a partial
 * derivative in a view of a collection (`Take(Apply(Derivative(g, 1), x), 2)`
 * for a `g` with no body). A partial derivative elsewhere
 * (`2 Apply(Derivative(g, 1), x)`) stays an operand of the join.
 */
function holdsUnreadableDerivative(d: Expression, inView = false): boolean {
  if (!isFunction(d) || d.operator === 'List' || d.operator === 'Tuple')
    return false;
  if (d.operator === 'D' || (inView && d.operator === 'Derivative'))
    return true;
  const view = inView || d.isLazyCollection;
  return d.ops.some((x) => holdsUnreadableDerivative(x, view));
}

/**
 * The list of the elements of `op`, a list operand of a `Join`, computed with
 * the variable `v` as a symbol: `[x, y]` for `Take([x, y], 2)`. `undefined` when
 * the elements are not known, or are more than the size limit of a
 * differentiation.
 */
function joinedOperandWrittenOut(
  op: Expression,
  v: string
): Expression | undefined {
  if (!op.type.matches('list')) return undefined;
  // The elements can depend on values that the dependencies of the derivative
  // do not record (the count of `Take(xs, n)`).
  noteHiddenValueRead();
  noteStateReads(undefined);
  // The evaluation of `D` hides the values of the coefficients, and the count
  // of `Take(xs, n)` is one of them.
  const elements = inFormulaCaller(() =>
    spreadArguments(op, [v], MAX_DERIVATIVE_NODES)
  );
  return elements && op.engine.function('List', [...elements]);
}

/**
 * The derivative of the accessor `expr` (`PointX`, `PointY`, `PointZ`, or
 * an element selector with constant selection operands, see
 * `selectorKind()`) from the derivative `dContainer` of its
 * container: the accessor of `dContainer`, after the scalar zeros that
 * stand for points are replaced by zero points (`withZeroPoints()`, which
 * reads the type of the ORIGINAL container: the derivative does not say
 * whether a list of two numbers is one point or two coordinates).
 * `undefined` when the reading cannot be decided or the result is not
 * valid.
 *
 * With `isExactZero`, `dContainer` is a zero built from the value or from
 * the type of the container (`zeroOfConstantContainerValue()`,
 * `zeroOfConstantValue()`). Each of its elements has the shape of the
 * element it stands for, so it is used as it is.
 *
 * A `PointList` derivative is used as it is: it is the `PointList` of the
 * derivatives of the components (the elementwise rule), which zips as the
 * differentiated `PointList` does. A scalar `0` component is repeated by
 * the zip, which is correct only for a component that is a number: the
 * elementwise rule gives a constant collection component a list of zeros
 * of the same length. When the container is a written-out `PointList`, a
 * scalar `0` component whose original component is not a number is
 * checked here too, and the derivative declines.
 */
function accessorOfContainerDerivative(
  expr: Expression & FunctionInterface,
  dContainer: Expression,
  isExactZero = false
): Expression | undefined {
  // A container whose type can be a dictionary or a record
  // (`list<number> | dictionary<number>`) is read by position only when the
  // zero or the derivative is a written-out list or tuple.
  if (
    mayBeKeyedCollectionType(expr.op1.type.type) &&
    !isFunction(dContainer, 'List') &&
    !isFunction(dContainer, 'Tuple')
  )
    return undefined;
  let repaired: Expression | undefined;
  if (isExactZero) repaired = dContainer;
  else if (isFunction(dContainer, 'PointList')) {
    const container = expr.op1;
    if (
      isFunction(container, 'PointList') &&
      (container.nops !== dContainer.nops ||
        dContainer.ops.some(
          (d, i) =>
            d.isSame(0) && !isSubtype(container.ops[i].type.type, 'number')
        ))
    )
      return undefined;
    repaired = dContainer;
  } else repaired = withZeroPoints(dContainer, expr.op1.type.type);
  if (repaired === undefined) return undefined;
  const accessed = expr.engine.function(expr.operator, [
    repaired,
    ...expr.ops.slice(1),
  ]);
  return accessed.isValid ? accessed : undefined;
}

/** The operators whose derivative rule multiplies their operands, and so merges
 * the factors of a product among them. */
const MERGES_FACTORS: ReadonlySet<string> = new Set([
  'Multiply',
  'Divide',
  'Negate',
  'Power',
]);

/** The operators that `isElementwiseMatrixCall()` does not read: `Add`,
 * `Negate`, `Multiply` and the powers of a matrix have rules that are correct
 * for a matrix, and `Abs` of a row is not known to be the list of the absolute
 * values. */
const NOT_ELEMENTWISE: ReadonlySet<string> = new Set([
  'Abs',
  'Add',
  'Negate',
  'Subtract',
  'Multiply',
]);

/** Whether the value of `x` is known to be a matrix, or a list of lists. An
 * operand whose type only admits a matrix (`broadcastable<number>`, `list`,
 * `unknown`) is `false`. */
function isMatrixValued(x: Expression): boolean {
  if (isFunction(x, 'Matrix') || x.type.facts.matrix === true) return true;
  // The type of a product cell by cell is `matrix | vector` when the type of
  // an operand is `list<list<number>>`.
  if (isFunction(x, 'HadamardProduct')) return x.ops.some(isMatrixValued);
  if (isFunction(x, 'List') && x.nops === 0) return false;
  return x.type.matches(LIST_OF_LISTS);
}

const LIST_OF_LISTS = parseType('list<list>');

/**
 * Whether `expr` is a call of a library operator that applies the operator
 * to each cell of a matrix operand: `Sin(M)`, `BesselJ(2, M)`, `2^M`, `1/M`.
 *
 * The rules that build the derivative of such a call multiply `f′(g)` by
 * `g′`, and some formulas hold a power of `g` (`1/(1 + g²)`). For a matrix
 * `g`, these are matrix products and matrix powers, not the products cell
 * by cell that the derivative needs.
 *
 * A quotient of a matrix by a number is `false`: the quotient rule then has
 * only products of a matrix and a number. A power of a matrix is `true` only
 * for an exponent that is a list, or that depends on the variable: a
 * constant exponent has a rule of its own.
 */
function isElementwiseMatrixCall(
  expr: Expression & FunctionInterface,
  v: string
): boolean {
  const op = expr.operator;
  if (NOT_ELEMENTWISE.has(op) || !expr.ops.some(isMatrixValued)) return false;
  if (op === 'Divide' || op === 'Power') {
    if (canBeCollection(expr.op2.type.type)) return true;
    return op === 'Power' && dependsOnVariable(expr.op2, v);
  }
  const def = expr.operatorDefinition;
  if (def === undefined || def.isUserFunctionDefinition) return false;
  if (def._mapsEveryOperand === true) return expr.type.matches('list');
  const slots = broadcastableParamSlots(def);
  return expr.ops.some((x, i) => isMatrixValued(x) && slots?.at(i).mappable);
}

/**
 * The matrix `arg`, an operand of a call that is differentiated with respect
 * to `v`, as a `List` of lists: the body of a user function, and the value of
 * a sum or a product of literal matrices (`t·[[1, 2], [3, 5]]`).
 * `undefined` when the cells are not known. A name that has a value stays a
 * name in a derivative, so an operand that reads one is not evaluated.
 */
function matrixWrittenOut(
  arg: Expression,
  v: string,
  depth = 4
): (Expression & FunctionInterface) | undefined {
  if (isFunction(arg, 'List')) return arg;
  if (isFunction(arg, 'Matrix'))
    return isFunction(arg.op1, 'List') ? arg.op1 : undefined;
  if (depth === 0 || !isFunction(arg) || !isMatrixValued(arg)) return undefined;
  const ce = arg.engine;
  const opSym = withCallableBinding(arg, () => ce.symbol(arg.operator));
  if (isUserFunction(opSym)) {
    if (isRecursiveUserFunction(opSym)) return undefined;
    // A function with a `broadcastable<T>` parameter is called for each cell:
    // its body does not hold the whole matrix.
    const slotAt = mappedSlots(opSym);
    const maps = (x: Expression, i: number): boolean =>
      slotAt?.(i) !== undefined && canBeCollection(x.type.type);
    if (arg.ops.some(maps)) {
      if (arg.ops.some((x, i) => maps(x, i) && slotAt!(i) !== 'cells'))
        return undefined;
      const written = arg.ops.map((x, i) =>
        maps(x, i) ? matrixWrittenOut(x, v, depth - 1) : x
      );
      if (!written.every((x): x is Expression => x !== undefined))
        return undefined;
      const mapped = arg.ops.flatMap((x, i) => (maps(x, i) ? [i] : []));
      const cells = callOnEachCell(
        mapped.map((i) => written[i]),
        (xs) => {
          const args = [...written];
          mapped.forEach((i, k) => (args[i] = xs[k]));
          return withCallableBinding(arg, () =>
            ce.function(arg.operator, args)
          );
        }
      );
      return cells !== undefined && isFunction(cells, 'List')
        ? cells
        : undefined;
    }
    const body = withCallableBinding(arg, () =>
      userFunctionBody(opSym, arg.ops, v)
    );
    if (body === undefined || containsSame(body, arg)) return undefined;
    return matrixWrittenOut(body, v, depth - 1);
  }
  const bound = collectBinderNames(arg);
  const readsValue = arg.symbols.some((name) => {
    if (name === v || bound.has(name)) return false;
    const s = ce.symbol(name);
    return !isLibraryConstant(s, name) && s.value !== undefined;
  });
  if (readsValue || !isTransitivelyPure(arg)) return undefined;
  const value = withValueShield(ce, [v], () => arg.evaluate());
  noteStateReads(symbolDependencies(arg, value));
  return isFunction(value, 'List') ? value : undefined;
}

/** The calls `call(a₁, a₂, …)` on the cells of the operands `ops`, in lists of
 * the shape of the matrix operands. An operand that is not a list is repeated
 * for each cell, as the evaluation does. `undefined` when two lists have
 * different lengths, or when an operand that is another collection (the name
 * of a list) would have to be paired with a list. */
function callOnEachCell(
  ops: ReadonlyArray<Expression>,
  call: (ops: Expression[]) => Expression
): Expression | undefined {
  const lists = ops.filter((x) => isFunction(x, 'List'));
  if (lists.length === 0) return call([...ops]);
  const length = lists[0].nops;
  if (lists.some((x) => x.nops !== length)) return undefined;
  if (ops.some((x) => !isFunction(x, 'List') && canBeCollection(x.type.type)))
    return undefined;
  const elements: Expression[] = [];
  for (let k = 0; k < length; k++) {
    const element = callOnEachCell(
      ops.map((x) => (isFunction(x, 'List') ? x.ops[k] : x)),
      call
    );
    if (element === undefined) return undefined;
    elements.push(element);
  }
  return ops[0].engine.function('List', elements);
}

/**
 * The derivative of `expr`, a call for which `isElementwiseMatrixCall()` is
 * true, as the matrix of the derivatives of the calls on the cells:
 * `D(sin([[t, 2t]]), t)` is `[[cos(t), 2cos(2t)]]`.
 *
 * Returns `null` when the caller can continue with its other rules: the call
 * does not depend on `v`, or its cells are not known and the chain rule gives
 * a product that `chainRuleProduct()` can write. Returns `undefined` (the
 * derivative stays unevaluated) for every other call whose cells are not known.
 */
function differentiateElementwiseMatrixCall(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined | null {
  if (!dependsOnVariable(expr, v)) return null;
  const ce = expr.engine;
  const ops = expr.ops.map((x) =>
    isMatrixValued(x) ? matrixWrittenOut(x, v) : x
  );
  if (ops.every((x): x is Expression => x !== undefined)) {
    const cells = callOnEachCell(ops, (xs) =>
      libraryFunction(ce, expr.operator, xs)
    );
    if (cells === undefined) return undefined;
    recordD(trace, expr, v, 'derivative.rewrite', () => dPlaceholder(cells, v));
    return differentiate(cells, v, depth + 1, trace);
  }
  if (expr.operator === 'Power')
    return canBeCollection(expr.op1.type.type) || dependsOnVariable(expr.op1, v)
      ? undefined
      : null;
  return expr.nops === 1 &&
    derivativeTableEntry(ce, expr.operator) !== undefined
    ? null
    : undefined;
}

/**
 * Apply f′(g)·g′ to each cell. Keep the usual scalar and matrix forms
 * where their operations are certain. A list of lists can have unequal
 * row lengths now or after assignment, so its type alone cannot justify
 * HadamardProduct.
 */
function chainRuleProduct(
  outer: Expression,
  g: Expression,
  gPrime: Expression,
  v: string,
  trace: DerivativeTrace | undefined,
  recorded: number,
  table?: { operator: string; formula: ExpressionInput }
): Expression | undefined {
  if (gPrime.isSame(0)) return outer.mul(gPrime);
  const matrix = isMatrixValued(g);
  if (!matrix && !mayBeMatrixProduct(g, gPrime, v)) return outer.mul(gPrime);
  if (matrix && isMatrixValued(gPrime) && isZeroValue(gPrime)) return gPrime;

  // The explanation must apply the same scalar rule to its placeholder.
  const product = (build: (prime: Expression) => Expression) => {
    const result = build(gPrime);
    if (!result.isValid) {
      if (trace) trace.length = recorded;
      return undefined;
    }
    if (trace?.[recorded])
      trace[recorded].template = build(dPlaceholder(g, v));
    return result;
  };

  const unsafeOuter = matrix && holdsMatrixProduct(outer);
  if (matrix && !unsafeOuter && !canBeCollection(gPrime.type.type))
    return outer.mul(gPrime);
  if (containsOperator(gPrime, 'D') || (unsafeOuter && !table)) {
    if (trace) trace.length = recorded;
    return undefined;
  }
  if (
    matrix &&
    !unsafeOuter &&
    gPrime.type.facts.matrix &&
    isMatrixValued(outer)
  )
    return product((prime) =>
      libraryFunction(g.engine, 'HadamardProduct', [outer, prime])
    );

  // Apply the entire scalar formula to each pair. The square in
  // 1/(1+g²), for instance, has to be cellwise too.
  const factor = table ? nameArgument(table.formula, 'a') : 'a';
  const cell = libraryExpr(g.engine, [
    'Function',
    ['Multiply', factor, 'b'],
    ['Typed', 'a', "'broadcastable<number>'"],
    ['Typed', 'b', "'broadcastable<number>'"],
  ]);
  return product((prime) => {
    const result = libraryFunction(g.engine, 'Apply', [
      cell,
      table ? g : outer,
      prime,
    ]);
    return table ? scaleForAngularUnit(result, table.operator) : result;
  });
}

/** Whether `expr` holds a product of two matrices, or a power of a matrix that
 * is not known to be taken cell by cell. */
function holdsMatrixProduct(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  const op = expr.operator;
  if (op === 'Inverse' || op === 'MatrixPower') return true;
  if (op === 'Multiply' && expr.ops.filter(isMatrixValued).length > 1)
    return true;
  if (
    (op === 'Power' || op === 'Square') &&
    isMatrixValued(expr.op1) &&
    !(op === 'Power' && isNumber(expr.op2) && expr.op2.isInteger === false)
  )
    return true;
  return expr.ops.some(holdsMatrixProduct);
}

/** The differentiation rules themselves. Always reached through
 * `differentiate()`, which applies the depth and size guards. */
function differentiateNode(
  expr: Expression,
  v: string,
  depth: number,
  trace?: DerivativeTrace
): Expression | undefined {
  // Guard against runaway recursion
  if (depth > MAX_DIFFERENTIATION_DEPTH) {
    console.assert(
      false,
      `Differentiation depth limit (${MAX_DIFFERENTIATION_DEPTH}) exceeded`
    );
    return undefined;
  }

  // Differentiation can blow up in WIDTH, not just depth: the product and
  // chain rules square the expression size at each order, so an r-th
  // symbolic derivative (of LambertW, for example) can allocate gigabytes
  // building one expression while staying well under
  // MAX_DIFFERENTIATION_DEPTH. So check the engine deadline every 256 calls.
  checkDeadlineEvery(expr.engine._deadlineFrame, 0xff);

  const ce = expr.engine;

  // A few easy ones...
  if (isString(expr)) return undefined;
  if (isAbsentSymbol(expr)) return expr;
  if (isNumber(expr)) return expr.isNaN ? expr : expr.engine.Zero;
  if (isSymbol(expr)) {
    if (isVariable(expr, v)) return expr.engine.One;

    // Resolve user-defined functions: e.g. f where f(x) := 2x
    if (isUserFunction(expr) && !isRecursiveUserFunction(expr)) {
      const ce = expr.engine;
      const bodyWithV = userFunctionBody(expr, [ce.symbol(v)], v);
      // If the body resolved (is not just the same function call), differentiate it
      if (bodyWithV !== undefined) {
        // The node (a bare function symbol) does not contain `v`, so record
        // this bridging step directly rather than through `recordD`.
        trace?.push({
          node: expr,
          id: 'derivative.expand-definition',
          template: dPlaceholder(bodyWithV, v),
        });
        return differentiate(bodyWithV, v, depth + 1, trace);
      }
    }

    return zeroOfConstantSymbol(expr);
  }
  if (!expr.operator || !isFunction(expr)) return undefined;

  // From here on, expr is narrowed to Expression & FunctionInterface

  // The variable is the function of this application (`f(x)` with respect
  // to `f`). There is no closed form for a derivative with respect to a
  // function. `expr.has(v)` does not see the operator name, so without this
  // test the rules below took `f(x)` as a constant and returned 0: `D(f(x),
  // f)` was 0, and `Derivative(Apply, 1, 0)` was `(x_1, x_2) ↦ 0`.
  if (expr.operator === v) return undefined;

  // The rules read the arguments of a call by position, so a spread argument is
  // written out first. The elements can depend on values that the
  // dependencies of `expr` do not record (the count of `take(xs, n)`).
  // An operand is read too, because a product merges the factors of a product
  // in it.
  const inBinder = holdsSpreadInBinder(expr);
  if (
    inBinder ||
    holdsSpreadArgument(expr) ||
    expr.ops.some(holdsSpreadArgument)
  ) {
    noteHiddenValueRead();
    noteStateReads(undefined);
    const written = withSpreadsWrittenOut(expr, [v]);
    if (written !== expr) {
      recordD(trace, expr, v, 'derivative.rewrite', () =>
        dPlaceholder(written, v)
      );
      return differentiate(written, v, depth + 1, trace);
    }
    if (
      inBinder ||
      holdsSpreadArgument(expr) ||
      (MERGES_FACTORS.has(expr.operator) && expr.ops.some(isSpreadArithmetic))
    )
      // The derivative of a point has as many components as the point.
      return expr.operator === 'Tuple' ||
        expr.operator === 'PointList' ||
        dependsOnVariable(expr, v)
        ? undefined
        : ce.Zero;
  }

  // The rules below select an operator by its NAME. A user definition that
  // shadows a library operator (`Sinh(x) := 3x`), or a caller library that
  // defines a standard name, has another meaning: differentiate it as a user
  // function, as `evaluate()` does, never with the library operator's rule.
  // The test reads the definition of the call, so a call made in a scope
  // that is popped keeps the meaning it had there.
  if (shadowsLibraryOperator(expr, { calculus: true }))
    return differentiateUnknownApplication(expr, v, depth, trace);

  // A call of the library operator is not differentiated when the current
  // scope shadows its name: the `D` stays unevaluated. The rules of this
  // module build their calls of OTHER library operators as library calls
  // (`libraryFunction()`, `libraryExpr()`), but some rules rebuild the
  // operator of the call by its name in the current scope: the inert partial
  // `Apply(Derivative(Zeta, 1), x)` of a function with no closed form, and
  // the recurrence of the Bessel functions (`ce._fn(op, …)`). With a user
  // `Zeta`, the partial would be evaluated with the user function. An
  // unevaluated `D` keeps the library call, which is differentiated when it
  // is evaluated where its name reads the library. A call whose operands do
  // not depend on `v` has the derivative 0 for any definition, so it is not
  // left unevaluated. While the `evaluate` handler of `D` runs with the
  // library definition of the name (`withLibraryBindings()`), this test
  // passes and the rules run: a call that they rebuild by name reads the
  // library. A partial `Derivative(Zeta, 1)` still reads `Zeta` by name when
  // it is evaluated, after the handler returns, so the handler leaves the
  // `D` unevaluated when its value holds one (`calculusEvaluation()`,
  // `calculus-formulas.ts`).
  if (libraryRuleBlocked(expr, isApplicableDef, { calculus: true }))
    return dependsOnVariable(expr, v) ? undefined : ce.Zero;

  // The derivative of a constant call needs no formula. The rules below build
  // the formula first, and one that needs an operator that a library replaces
  // would leave the derivative unevaluated.
  if (
    ce._replacedLibraryNames.size > 0 &&
    expr.type.matches('number') &&
    !dependsOnVariable(expr, v)
  )
    return ce.Zero;

  if (isElementwiseMatrixCall(expr, v)) {
    const cells = differentiateElementwiseMatrixCall(expr, v, depth, trace);
    if (cells !== null) return cells;
  }

  if (expr.operator === 'Negate') {
    recordD(trace, expr, v, 'derivative.constant-multiple', () =>
      dPlaceholder(expr.op1, v).neg()
    );
    const gPrime = differentiate(expr.op1, v, depth + 1, trace);
    if (gPrime) return gPrime.neg();
    return ce._fn('D', [expr.op1, ce.symbol(v)]).neg();
  }

  // Block - differentiate its value. A block of one statement has the value
  // of that statement. A block of several statements has the value of the
  // last one, but the statements before it can assign the local variables it
  // reads (`Block(a := 2, a·x)`), so the last statement alone is not its
  // value: `blockValue()` substitutes the assigned values first, and the
  // derivative stays unevaluated when the block is not a plain sequence of
  // local declarations and assignments.
  if (expr.operator === 'Block') {
    const reduced = blockValue(ce, expr, v, [v]);
    if (reduced === undefined) return undefined;
    // The scope of the block binds its free symbols. The value leaves that
    // scope, and its symbols must denote the symbols of the caller, or the
    // result does not combine with them (`y + 2y`).
    const value = expr.localScope
      ? rebindEscaping(reduced, expr.localScope)
      : reduced;
    recordD(trace, expr, v, 'derivative.rewrite', () => dPlaceholder(value, v));
    return differentiate(value, v, depth + 1, trace);
  }

  // List/Tuple (vector/matrix/point literal): these are containers, not
  // functions of their elements, so they have no chain-rule semantics.
  // Differentiate elementwise, preserving both shape and the container head
  // (recursively for nested containers — matrices are lists of lists). Only
  // literal operands broadcast this way; a symbol declared as a matrix/vector
  // has no visible elements and never reaches this branch.
  //
  // `Tuple` is the parse of a parenthesized vector `(f(t), g(t))`, so this is
  // the branch that gives a tuple-valued space curve the standard
  // vector-calculus rule d/dt (fₓ, f_y, f_z) = (fₓ', f_y', f_z'). Without it a
  // `Tuple` fell through to the generic chain rule below and differentiated the
  // `Tuple` OPERATOR, leaving inert `Apply(Derivative("Tuple", …), …)` nodes
  // (reported by the Tycho team as item 174; a Frenet-frame document built on
  // `f'(t)/|f'(t)|` never closed and drew nothing).
  //
  // `PointList` belongs here too: it is the explicit point-container head that
  // importers emit, and evaluating it yields a `Tuple` (scalar components) or a
  // `List` of tuples (one or more collection components, which it zips). Either
  // way d/dt acts componentwise on the operands, and zipping commutes with it,
  // so differentiating the operands and keeping the `PointList` head gives the
  // same answer as differentiating the evaluated form. Keeping the head matters
  // because `PointList` is load-bearing downstream (plot lowering). Without
  // this case a `PointList` body reached the generic chain rule and produced
  // inert `Apply(Derivative("PointList", …), …)` nodes — the same failure as
  // item 174, resurfacing for `PointList` as Tycho item 192(a). It only bit the
  // route that differentiates an UNEVALUATED body: a function literal stored as
  // a symbol's VALUE (`p` assigned `Function(PointList(…), t)`, reached via
  // `Derivative(p, 1)`), whereas an operator definition (`g(t) := …`) is
  // resolved by applying and EVALUATING it, which had already turned the
  // `PointList` into a `Tuple`.
  //
  // An element that does not depend on `v` has the derivative `0`. When the
  // element is a point or a list of known lengths, that derivative is the
  // zero of its shape (`withZeroOfShape()`): with `Q := (1, 2)`, the
  // derivative of `[(t, t²), Q]` is `[(1, 2t), (0, 0)]`. It was
  // `[(1, 2t), 0]`, a list that mixes a point and a number.
  //
  // A component of a `PointList` that is a constant collection must stay a
  // collection of the same length: the zip repeats a scalar component for
  // every point, but a collection component sets the number of points (the
  // zip stops at the shortest component). When its type gives no zero (a
  // list of unknown length), the zero is a list of zeros as long as the
  // component (`zeroOfConstantValue()`). With `c := [5, 6]`, the
  // derivative of `PointList(u, c)` is `PointList(1, [0, 0])`, the points
  // `[(1, 0), (1, 0)]`; the scalar `0` gave the single point `(1, 0)`. A
  // component whose zero cannot be built stays the scalar `0`, and a
  // selector of the `PointList` declines (`accessorOfContainerDerivative()`).
  //
  // Each element of a `List` has its own size limit
  // (`withLimitPerElement()`): a list of many small pieces is
  // differentiated when each piece is. A `Tuple` or a `PointList` has one
  // operand per coordinate, and keeps one limit for all its operands.
  if (
    expr.operator === 'List' ||
    expr.operator === 'Tuple' ||
    expr.operator === 'PointList'
  ) {
    const isPointList = expr.operator === 'PointList';
    const differentiateElement = (op: Expression): Expression => {
      const d = withZeroOfShape(
        op,
        differentiate(op, v, depth + 1, trace) ??
          ce._fn('D', [op, ce.symbol(v)]),
        v
      );
      if (isPointList && d.isSame(0) && op.type.matches('collection'))
        return (
          (dependsOnVariable(op, v)
            ? undefined
            : zeroOfConstantContainerValue(op)) ??
          zeroOfConstantValue(op, false) ??
          d
        );
      return d;
    };
    // An element that is not valid gives `undefined` to
    // `withLimitPerElement()`, so that the list adds no allowance.
    const elements =
      expr.operator === 'List'
        ? withLimitPerElement(expr.ops, (op) => {
            const d = differentiateElement(op);
            return d.isValid ? d : undefined;
          })
        : expr.ops.map(differentiateElement);
    if (elements === undefined || elements.some((e) => !e.isValid))
      return undefined;
    return ce.function(expr.operator, elements);
  }

  // A `Join` whose result is a list concatenates its operands, which is
  // linear, so its derivative is the `Join` of the derivatives of its
  // operands: `d/du Join((u, u²), [u, 1])` is `Join((1, 2u), [1, 0])`. A
  // tuple operand is one element of the result and its derivative is one
  // tuple (`withZeroOfShape()` gives a constant point the zero point). The
  // derivative of a collection operand must stay a collection: when it is
  // the scalar `0` (a constant list whose length the type does not give),
  // the `Join` would read it as one element, so the rule declines. A list
  // operand whose derivative is not known (`Take([x, y], 2)` when `x` and `y`
  // have no known type) is differentiated element by element, and the rule
  // declines when its elements are not known. Each operand has its own size
  // limit, as each element of a `List` has (`withLimitPerElement()`).
  //
  // `ListJoin`, the canonical form of a list literal with a spread
  // (`[...a, 0]`), joins its operands in the same way, and its result is
  // always a list: `d/du ListJoin((u, u²), [(u, u³)])` is
  // `ListJoin((1, 2u), [(1, 3u²)])`. Its operand can also be a set (whose
  // elements come in the iteration order of the set) or a string (whose
  // characters are the elements). The derivative of a set does not keep
  // the order or the number of its elements (`Set(u, u + 1)` has two
  // elements, the derivatives `1` and `1` are one element of a set), so
  // the derivative of a `ListJoin` declines unless each operand is a list,
  // a tuple or a number. (The canonical form puts a scalar operand in a
  // `List`, so only a `ListJoin` that is not canonical has a number
  // operand.) It does not go on to the generic chain rule below,
  // which reads `ListJoin` as an unknown function of its operands and gives
  // a product of a point and an unknown partial derivative.
  if (
    expr.operator === 'ListJoin' &&
    !expr.ops.every(
      (op) =>
        op.type.matches('list') ||
        op.type.matches('tuple') ||
        op.type.matches('number')
    )
  )
    return undefined;
  if (
    (expr.operator === 'Join' && expr.type.matches('list')) ||
    expr.operator === 'ListJoin'
  ) {
    const parts = withLimitPerElement(expr.ops, (op) => {
      let derived =
        differentiate(op, v, depth + 1, trace) ??
        ce._fn('D', [op, ce.symbol(v)]);
      // The elements of a list whose derivative is not known cannot be joined.
      if (!op.type.matches('number') && holdsUnreadableDerivative(derived)) {
        const written = joinedOperandWrittenOut(op, v);
        const d = written && differentiate(written, v, depth + 1, trace);
        if (d === undefined) return undefined;
        derived = d;
      }
      const d = withZeroOfShape(op, derived, v);
      if (!d.isValid) return undefined;
      if (d.isSame(0) && !op.type.matches('number')) return undefined;
      return d;
    });
    if (parts === undefined) return undefined;
    return ce.function(expr.operator, parts);
  }

  // An accessor of a literal container selects one of its operands, so its
  // derivative is that operand's: `PointX`, `PointY`, `PointZ` of a `Tuple`
  // or a `PointList`, and `First`, `Second`, `Third`, `Last` and `At` with
  // literal integer indexes, of a `Tuple`, a `PointList` or a `List`, also
  // one inside the other. Without this rule the accessor fell through to
  // the generic chain rule below, which read it as an unknown function of
  // the whole container and gave `PointList(2, 0) · Apply(Derivative("PointX",
  // 1), …)`, a product of a point and a number that is a type error; the
  // Jacobian of `FindRoot` over `PointX(PointList(2a, 2)) = 4` was then NaN
  // and the solver stopped at its start (Tycho row 415).
  //
  // The element is read here, not from the derivative of its container: when
  // the elements of `[x, y]` have no known type, the `0` in its derivative
  // `[0, 1]` can stand for a number or for a point, and the derivative
  // declines (`withZeroPoints()`). The accessor of a slot that a container
  // does not have is the accessor of the derivative of the container
  // (`accessorOfContainerDerivative()`), which reads the same absent slot and
  // gives the same absence or error.
  {
    const selected = selectedOperand(expr);
    if (selected !== undefined) {
      recordD(trace, expr, v, 'derivative.rewrite', () =>
        dPlaceholder(selected, v)
      );
      const d = differentiate(selected, v, depth + 1, trace);
      if (!d?.isSame(0)) return d;
      // The derivative of a constant point is the zero point, and the one of
      // a constant list is a list of zeros of the same length, not the
      // scalar 0. A tuple is not a `collection`.
      if (!selected.type.matches('collection'))
        return withZeroOfShape(selected, d, v);
      const zero = dependsOnVariable(selected, v)
        ? zeroOfConstantValue(selected, false)
        : (zeroOfConstantContainerValue(selected) ??
          zeroOfConstantValue(selected, true));
      return zero?.isSame(0) ? undefined : zero;
    }
  }

  // The same accessors over a `PointList` that zips (a component is a
  // collection): the zip and the projection are linear in the components
  // and commute with differentiation, so the derivative is the accessor of
  // the differentiated `PointList` (the elementwise rule above):
  // `d/da At(PointList([a, 2a], 5), 1)` is `At(PointList([1, 2], 0), 1)`,
  // the point `(1, 0)`, and `PointY(PointList([1, 2, 3], 2a))` gives
  // `[2, 2, 2]`, truncated to the shortest component as the zip is.
  if (isAccessorOfZippedPointList(expr)) {
    const dContainer = differentiate(expr.op1, v, depth + 1, trace);
    if (dContainer === undefined || !dContainer.isValid) return undefined;
    return ce.function(expr.operator, [dContainer, ...expr.ops.slice(1)]);
  }

  // The same accessors over a container that is not written out: a call of
  // a function that gives a point or a list of points (`PointY(h(u))`), or
  // any other expression. An accessor reads one coordinate of each point,
  // and `At` with an index that does not depend on `v` reads one element.
  // Both are linear, so the derivative is the accessor of the derivative of
  // the container: with `g := t ↦ (t, t²)`, `d/du PointY(g(u))` is
  // `PointY((1, 2u))`, which is `2u`. Without this rule the accessor fell
  // through to the generic chain rule below, which read it as an unknown
  // scalar function of the container. It gave the wrong tuple
  // `(PointY′(g(u)), 2u·PointY′(g(u)))`, and for a container that is a long
  // list of points it built a product of the list with the unknown partial
  // derivative, larger than the size limit, and declined after about 0.5 s
  // (Tycho ledger row 424).
  //
  // An index that depends on `v` but whose derivative is `0` (`⌈u⌉`, an
  // integer that jumps at each integer and is constant between the jumps)
  // is a constant index between its jumps, the convention of `D(⌈u⌉) = 0`:
  // `d/du At(L(u), ⌈u⌉)` is `At(L′(u), ⌈u⌉)`.
  //
  // The other operators that select elements by position (`First`, `Last`,
  // `Take`, `Drop`, `Rest`, `Most`, `Slice`, `Reverse`, …; see
  // `ELEMENT_SELECTOR_ARITY`) are linear for the same reason when their
  // count, index or span is constant: `d/du Last(h(u))` is `Last(h′(u))`.
  // They also fell through to the generic chain rule, which gave a product
  // of the derivative of the container with an unknown partial derivative
  // (`[Last′(L(u)), 2u·Last′(L(u)), …]`), and declined after about 1.1 s for
  // the long list of points of Tycho ledger row 424.
  //
  // A selector whose count, index or span changes with `v` (`Take(L(u), u)`,
  // `At(P, u)`) has no closed form, and the derivative declines. The generic
  // chain rule gave unknown partial derivatives of the selector with
  // respect to the selection operand (`Apply(Derivative("At", 0, 1), P, u)`).
  //
  // A selector with a constant selection of a container that does not
  // depend on `v` is a constant, and its derivative is the zero of its shape
  // (`zeroOfConstantValue()`): `D(Take([1, 2, 3], 2), u)` is `[0, 0]`,
  // and `D(Last(P), u)` is `(0, 0)` for a list of points `P`. The generic
  // chain rule multiplied an unknown partial derivative by the derivative
  // of the container, and gave a list as long as the container:
  // `D(First([1, 2]), u)` was `[0, 0]`.
  //
  // The zero is the selector applied to the zero of the CONTAINER, so that
  // a selection out of range stays out of range: `D(Third([1, 2]), u)` is
  // `Third([0, 0])`, which is `NaN` as `Third([1, 2])` is. Only when the
  // shape of a constant container is not known is the zero read from the
  // type of the selection.
  //
  // A container whose derivative is the scalar `0` (a selection that is
  // constant between its jumps, `Take(P, ⌈u⌉)`) is read the same way: its
  // zero is built from its own type and value (`zeroOfConstantValue()`,
  // `Map(x ↦ (0, 0), Take(P, ⌈u⌉))`), and the selector is applied to it.
  // `D(At([⌈u⌉], 2), u)` is `At([0], 2)`, out of range as `At([⌈u⌉], 2)`
  // is. Read through the zero repair (`withZeroPoints()`), the scalar `0` of
  // a list of unknown length had no zero, and an outer selector declined
  // (`D(PointY(Take(P, ⌈u⌉)), u)`).
  //
  // `At` of a dictionary or a record by a key that depends on `v` declines:
  // the generic chain rule gave unknown partial derivatives of `At` (with a
  // record, an `Error`). A constant one is `At` of the zero of the value of
  // the dictionary (`zeroOfConstantContainerValue()`): a key that is absent
  // stays absent.
  //
  // A constant container is read by its VALUE when it is known
  // (`zeroOfConstantContainerValue()`), so that an absent element stays
  // absent: with `P := [(1, 2), Missing]`, `D(Last(P), u)` is
  // `Last([(0, 0), Missing])`, which is `Missing`. When the value is not
  // known, the zero is built from the type, and the derivative declines if
  // the type says that a value can be absent.
  const selection = selectorKind(expr, v, depth);
  if (selection === 'variable') return undefined;
  if (selection === 'keyed') {
    if (dependsOnVariable(expr, v)) return undefined;
    const zero = zeroOfConstantContainerValue(expr.op1);
    if (zero === undefined) return undefined;
    return ce.function('At', [zero, ...expr.ops.slice(1)]);
  }
  if (selection === 'linear' && !dependsOnVariable(expr.op1, v)) {
    const zero =
      zeroOfConstantContainerValue(expr.op1) ??
      zeroOfConstantValue(expr.op1, true);
    if (zero === undefined) return undefined;
    if (zero.isSame(0))
      return zeroOfConstantValue(expr, !dependsOnVariable(expr, v));
    return accessorOfContainerDerivative(expr, zero, true);
  }
  if (selection === 'linear') {
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      ce.function(expr.operator, [
        dPlaceholder(expr.op1, v),
        ...expr.ops.slice(1),
      ])
    );
    const dContainer = differentiate(expr.op1, v, depth + 1, trace);
    if (dContainer === undefined || !dContainer.isValid) return undefined;
    if (dContainer.isSame(0)) {
      const zero = zeroOfConstantValue(expr.op1, false);
      if (zero === undefined) return undefined;
      return accessorOfContainerDerivative(expr, zero, true);
    }
    return accessorOfContainerDerivative(expr, dContainer);
  }

  // `Min` or `Max` of one list of numbers is the element at the position
  // of the smallest or the largest element, so its derivative is the
  // derivative of that element:
  //
  //     d/dv Min(L) = At(L′, ArgMin(L))
  //     d/dv Max(L) = At(L′, ArgMax(L))
  //
  // The position is an integer, constant between the points where two
  // elements cross. At such a point the derivative does not exist, and this
  // form gives the derivative of the first of the equal elements, as the
  // derivative of a `Which` gives a value at the boundary of two regions.
  //
  // The evaluation of `D` writes out the two lists of this form, element by
  // element, so the rule declines when that value is large:
  // - A list written with a function (`Apply(k ↦ …, d)`, `Map`) has one
  //   copy of the body of the function for each element. Its size is known
  //   only once it is evaluated, which can take long, so the rule declines
  //   for it with no evaluation. `Min(Apply(k ↦ Which(k = Min(d), 10^9,
  //   True, k), d))` over 64 distances has 94,000 nodes.
  // - For any other list, the rule declines when the value of the form has
  //   more than `MAX_SELECTED_ELEMENT_NODES` nodes.
  //
  // The form is built by name in the current scope. Where `ArgMin`,
  // `ArgMax` or `At` reads a user definition there, the form would call
  // that definition, so the rule declines (`libraryRuleBlocked()`), as the
  // rules above do for the operator of the call itself.
  //
  // A decline removes the steps recorded for the explanation, as in
  // `differentiateApplied()`.
  //
  // The generic chain rule has no correct form for a list argument
  // (`isUnmappedCollectionDerivative()`). `Min` or `Max` with several
  // arguments is left to it: it declines when one of them is a list.
  if (
    (expr.operator === 'Min' || expr.operator === 'Max') &&
    expr.nops === 1 &&
    expr.op1.type.matches('list<number>')
  ) {
    const list = expr.op1;
    if (!dependsOnVariable(list, v)) return ce.Zero;
    if (!list.isPure || list.getSubexpressions('Function').length > 0)
      return undefined;
    const selector = expr.operator === 'Min' ? 'ArgMin' : 'ArgMax';
    const position = ce.function(selector, [list]);
    if (
      !isFunction(position, selector) ||
      libraryRuleBlocked(position, isApplicableDef, { calculus: true })
    )
      return undefined;
    const recorded = trace?.length ?? 0;
    const decline = (): undefined => {
      if (trace) trace.length = recorded;
      return undefined;
    };
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      ce.function('At', [dPlaceholder(list, v), position])
    );
    const dList = differentiate(list, v, depth + 1, trace);
    if (dList === undefined || !dList.isValid) return decline();
    if (dList.isSame(0)) {
      decline();
      return ce.Zero;
    }
    if (!dList.type.matches('list<number>')) return decline();
    const result = ce.function('At', [dList, position]);
    if (
      !isFunction(result, 'At') ||
      libraryRuleBlocked(result, isApplicableDef, { calculus: true })
    )
      return decline();
    const written = result.evaluate();
    if (
      boundedNodeCount(written, MAX_SELECTED_ELEMENT_NODES) >
      MAX_SELECTED_ELEMENT_NODES
    )
      return decline();
    return result;
  }

  // The position of the smallest or the largest element of a list
  // (`ArgMin(L)`, `ArgMax(L)`) is an integer: it is constant between its
  // jumps, and its derivative is 0, as for `Floor`. The form with a function
  // and a domain (`ArgMin(f, D)`) is a point of the domain, not a position.
  if (
    (expr.operator === 'ArgMin' || expr.operator === 'ArgMax') &&
    expr.nops === 1 &&
    expr.op1.type.matches('list<number>')
  )
    return ce.Zero;

  // Piecewise definitions (`Which`, and its two-branch form `If`): each value
  // arm holds on its own region, so the derivative is the piecewise function
  // of the arms' derivatives, with the conditions carried over unchanged:
  //
  //     d/dv Which(c₁, u₁, …, cₙ, uₙ) = Which(c₁, u₁′, …, cₙ, uₙ′)
  //     d/dv If(c, a, b)              = If(c, a′, b′)
  //
  // The jump at a region boundary is NOT represented — a piecewise function
  // that is discontinuous there has no derivative at that point, and the
  // answer above is the derivative on the interior of every region. That is
  // the convention every CAS uses for a piecewise derivative.
  //
  // Without this arm the lazy-operator decline further down left `D` inert,
  // which reached ordinary user input through the distributions: a CDF or PDF
  // evaluates to a closed form written as a `Which`
  // (`CDF(ExponentialDistribution(2), x)` is
  // `Which(x < 0, 0, True, 1 - e^(-2x))`), so differentiating an evaluated CDF
  // answered nothing instead of the density.
  //
  // The conditions are held operands and are never differentiated: they are
  // boolean, not values. The arms may still be UNBOUND on the box and parse
  // routes, because a lazy operator holds its operands, so canonicalize each
  // arm before differentiating it (`.canonical` binds structure without
  // substituting assigned symbol values).
  //
  // An arm that does not depend on `v` and is a point (or a list of known
  // lengths) has the zero of its shape as its derivative, as an element of
  // a written-out list has (`withZeroOfShape()`): the derivative of
  // `If(0 < u, (u, 1), Q)` is `If(0 < u, (1, 0), (0, 0))`, not
  // `If(0 < u, (1, 0), 0)`.
  if (expr.operator === 'Which' || expr.operator === 'If') {
    // `Which` operands are strictly paired `(condition, value)`; an odd count
    // is a malformed call that the `Which` canonical handler reports as an
    // error, so decline rather than guess how to pair them.
    const isWhich = expr.operator === 'Which';
    if (isWhich && expr.nops % 2 !== 0) return undefined;
    // A value arm sits at every odd position of a `Which`, and at every
    // position but the first (the condition) of an `If`.
    const isValueArm = (i: number) => (isWhich ? i % 2 === 1 : i > 0);
    const ops = expr.ops.map((op, i) => {
      if (!isValueArm(i)) return op;
      const arm = op.canonical;
      return withZeroOfShape(
        arm,
        differentiate(arm, v, depth + 1, trace) ??
          ce._fn('D', [arm, ce.symbol(v)]),
        v
      );
    });
    if (ops.some((e) => !e.isValid)) return undefined;
    recordD(trace, expr, v, 'derivative.piecewise-rule', () =>
      ce.function(
        expr.operator,
        expr.ops.map((op, i) =>
          isValueArm(i) ? dPlaceholder(op.canonical, v) : op
        )
      )
    );
    return ce.function(expr.operator, ops);
  }

  // Big operators: a `Sum` is differentiated term by term, a `Product` with a
  // small finite range is expanded first. See `differentiateBigOp()`.
  if (expr.operator === 'Sum' || expr.operator === 'Product')
    return differentiateBigOp(expr, v, depth, trace);

  // The value of an antiderivative at a name is the integral in that name.
  const formula = formulaOfApplication(expr);
  if (formula) {
    const first = trace?.length ?? 0;
    const d = differentiateNode(formula, v, depth, trace);
    // The first step is for the node as written.
    if (trace?.[first]) trace[first] = { ...trace[first], node: expr };
    return d;
  }

  // An integral: through its closed form, or under the integral sign; an
  // indefinite integral in its own variable gives its integrand. See
  // `differentiateIntegral()`.
  if (expr.operator === 'Integrate') {
    const integral = inFormulaCaller(() =>
      withValueShield(expr.engine, [v], () => bindNestedIntegral(expr))
    );
    // The prepared integral may no longer mention the stored name.
    if (integral !== expr) noteStateReads(symbolDependencies(expr, integral));
    // A prepared scalar name can remain a symbol. In that case use
    // the integral's closed form, as for a literal body below.
    if (
      integral !== expr &&
      isFunction(integral, 'Integrate') &&
      isSymbol(integral.op1)
    ) {
      const closed = integral.evaluate();
      noteStateReads(symbolDependencies(expr, closed));
      if (
        closed.isValid &&
        !containsOperator(closed, 'Integrate') &&
        !hasNonFiniteNumber(closed)
      )
        return differentiate(closed, v, depth + 1, trace);
    }
    return isFunction(integral, 'Integrate')
      ? differentiateIntegral(integral, v, depth, trace)
      : undefined;
  }

  // Limit - the value of the limit is a function of the other names of its
  // formula: `D(Limit(q·x, q, 2), x)` is the derivative of `2x`. With no closed
  // form, the derivative stays unevaluated: the limit of the derivatives can be
  // another value.
  if (isLibraryOperator(expr, 'Limit')) {
    const closed = inFormulaCaller(() =>
      withValueShield(expr.engine, [v], () => expr.evaluate())
    );
    noteStateReads(symbolDependencies(expr, closed));
    if (
      !closed.isValid ||
      containsOperator(closed, 'Limit') ||
      hasNonFiniteNumber(closed)
    )
      return undefined;
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      dPlaceholder(closed, v)
    );
    return differentiate(closed, v, depth + 1, trace);
  }

  // D - evaluate the derivative first, then differentiate the result
  // (`D(e, x)`, or the value of `D(f)` at a point)
  const applied = isFunction(expr, 'Apply') && isFunction(expr.op1, 'D');
  if (expr.operator === 'D' || applied) {
    const evaluated = expr.evaluate();
    // Avoid infinite recursion if D doesn't simplify
    if (evaluated.operator === 'D' || evaluated.isSame(expr)) return undefined;
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      dPlaceholder(evaluated, v)
    );
    // Simplify the inner derivative before it is differentiated again. The
    // chain rule distributes the outer derivative over every term of the
    // inner one, so an inner derivative that is not simplified makes the
    // result grow quickly with the number of nested `D`.
    //
    // This `simplify()` cannot recurse without end: it runs on the evaluated
    // inner derivative, which has no `D` at its root (the test above returns
    // first) and does not contain the `D` node whose evaluation started this
    // differentiation. Inside a constant fold of `simplify()`
    // (`isFoldingConstant()`) the step is skipped, so that route adds no
    // call to `simplify()`. Other evaluations inside `simplify()`
    // (`elementWise()` in `simplify-rules.ts`, the residue-class arithmetic
    // in `simplify.ts`) are not detected; on those routes, termination rests
    // on the same fact.
    //
    // The simplified form depends on the state of the engine (with `b` an
    // integer, `3x²·sin(πb)` simplifies to 0), so the symbols it read are
    // added to the dependencies of the request of `derivative()` that runs
    // now, if any (`noteStateReads()`).
    if (isFoldingConstant())
      return differentiate(evaluated, v, depth + 1, trace);
    const simplified = evaluated.simplify();
    noteStateReads(symbolDependencies(evaluated, simplified));
    return differentiate(simplified, v, depth + 1, trace);
  }

  // EvaluateAt - the value of a function at a point: evaluate it first, then
  // differentiate the value. `subs()` of the variable of a `D`, a `Series` or
  // an indefinite `Integrate` gives such a form (`D(x^3, x)` with `x`
  // replaced by `y` is `EvaluateAt(Function(D(x^3, x), x), y)`, whose value
  // is `3y^2`), so without this rule the derivative of a substituted
  // expression stayed unevaluated. A value that is still an `EvaluateAt`
  // has no closed form: its derivative is 0 when it does not read the variable,
  // and otherwise it stays unevaluated too. The value of a `JacobianMatrix` is the
  // list of its derivatives.
  if (expr.operator === 'EvaluateAt' || expr.operator === 'JacobianMatrix') {
    const evaluated = expr.evaluate();
    if (evaluated.operator === expr.operator)
      return isFunction(evaluated, 'EvaluateAt') &&
        !dependsOnVariable(evaluated, v)
        ? zeroOfConstantValue(evaluated, true)
        : undefined;
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      dPlaceholder(evaluated, v)
    );
    return differentiate(evaluated, v, depth + 1, trace);
  }

  // Differentiate an already-symbolic partial derivative, applying the chain
  // rule and bumping the multi-index:
  //
  //   d/dv Apply(Derivative(f, α), g₁,…,g_k)
  //     = Σᵢ Apply(Derivative(f, α+eᵢ), g₁,…,g_k) · gᵢ'
  //
  // For a univariate f this reduces to the familiar
  //   d/dv Apply(Derivative(f, n), g) = Apply(Derivative(f, n+1), g) · g'.
  if (expr.operator === 'Apply' && isFunction(expr.op1, 'Derivative')) {
    const derivativeFn = expr.op1;
    const fn = derivativeFn.op1;
    const args = expr.ops.slice(1);
    if (!fn || args.length === 0) return undefined;

    const orders = derivativeOrders(derivativeFn, args.length);
    if (!orders) return undefined;
    // The chain rule has no term for the `v` that the body of `fn` reads.
    if (callsRecursiveReader(fn, [v, ...enclosingVariableNames(ce)]))
      return undefined;

    return differentiateApplied(fn, orders, args, v, depth, trace, expr);
  }

  // The application of a function literal, `Apply(t ↦ t·x, k)`, is the body
  // of the literal with the arguments in place of its parameters, `k·x`.
  // Without this rule, the chain rule below took `Apply` for an unknown
  // function of the literal and of the arguments, and gave a result with the
  // parameter `t` free in it.
  if (expr.operator === 'Apply' && isFunction(expr.op1, 'Function')) {
    const body = partialFromFunctionLiteral(ce, expr.op1, expr.ops.slice(1), v);
    // A literal applied to itself (`Apply(L, L, x)` with
    // `L := (p, a) ↦ p(p, a)`) gives the same application back.
    if (body === undefined || containsSame(body, expr)) return undefined;
    // A variable of an enclosing derivative is a name in this one too.
    if (callsRecursiveReader(body, [v, ...enclosingVariableNames(ce)]))
      return differentiateRecursiveCall(
        expr,
        expr.op1,
        expr.ops.slice(1),
        v,
        depth,
        trace
      );
    recordD(trace, expr, v, 'derivative.expand-definition', () =>
      dPlaceholder(body, v)
    );
    return differentiate(body, v, depth + 1, trace);
  }

  // Sum rule
  if (expr.operator === 'Add') {
    recordD(trace, expr, v, 'derivative.sum-rule', () =>
      libraryFunction(
        ce,
        'Add',
        expr.ops.map((op) => dPlaceholder(op, v))
      )
    );
    const terms = expr.ops.map((op) => {
      const term = differentiate(op, v, depth + 1, trace);
      if (term) return term;
      if (!dependsOnVariable(op, v)) return ce.Zero;
      return ce._fn('D', [op, ce.symbol(v)]);
    });
    if (terms.some((term) => !term.isValid)) return undefined;
    return simplifyDerivative(add(...withZerosOfListTerms(expr, terms, v)));
  }

  // Product rule
  if (expr.operator === 'Multiply') {
    // The product of two matrices does not commute, so the derivative of
    // each factor replaces that factor IN PLACE: (f·g)' is f'·g + f·g', not
    // f'·g + g'·f. A product with no factor that may be a matrix keeps the
    // derivative first, as before.
    const ordered = expr.ops.some(mayBeMatrixValued);
    recordD(trace, expr, v, 'derivative.product-rule', () => {
      const terms: Expression[] = [];
      expr.ops.forEach((op, i) => {
        const ph = dPlaceholder(op, v);
        if (ph.isSame(0)) return; // constant factor: term drops
        const others = expr.ops.slice();
        if (ordered) {
          others[i] = ph;
          terms.push(libraryFunction(ce, 'Multiply', others));
          return;
        }
        others.splice(i, 1);
        terms.push(
          ph.isSame(1)
            ? libraryFunction(ce, 'Multiply', others)
            : libraryFunction(ce, 'Multiply', [ph, ...others])
        );
      });
      return terms.length === 0 ? ce.Zero : libraryFunction(ce, 'Add', terms);
    });
    const gPrimes = expr.ops.map(
      (op) =>
        differentiate(op, v, depth + 1, trace) ??
        ce._fn('D', [op, ce.symbol(v)])
    );
    // A factor whose derivative is a zero point or a zero list (the
    // derivative of a constant point `p`, `(0, 0)`) adds a zero term, and
    // `add()` keeps such a term: `D(u²·p, u)` would be `2u·p + (0, 0)`. The
    // term is left out when the derivative of another factor is not a zero.
    // Each term holds every other factor, so the term of that factor has the
    // shape of the product. When every derivative is a zero (`D(2·p, u)`),
    // all the terms are kept: the zero point gives the result its shape.
    const isZeroOfShape = (d: Expression) => !d.isSame(0) && isZeroValue(d);
    const keepAll = gPrimes.every((d) => isZeroValue(d));
    const terms = expr.ops.flatMap((_, i) => {
      const gPrime = gPrimes[i];
      if (!keepAll && isZeroOfShape(gPrime)) return [];
      if (ordered) return [productWithFactorReplaced(ce, expr.ops, i, gPrime)];
      const otherTerms = expr.ops.slice();
      otherTerms.splice(i, 1);
      const otherProduct = mul(...otherTerms);
      return [gPrime.mul(otherProduct)];
    });
    if (terms.some((term) => term === undefined)) return undefined;
    return simplifyDerivative(add(...(terms as Expression[])));
  }

  // Root rule: Root(base, n) = base^(1/n)
  if (expr.operator === 'Root') {
    const [base, n] = expr.ops;
    // The powers below are built in the structural form, by name.
    noteLibraryNameUse(ce, 'Power');

    // If the degree depends on v, the constant-degree power rule below is
    // invalid — it drops the ∂/∂n contribution (e.g. d/dx Root(x, x) would
    // lose the (1 - ln x) factor, and Root(2, x) = 2^(1/x) would wrongly be
    // 0). Differentiate the equivalent Power(base, 1/n) instead, whose rule
    // handles dependence in both the base and the exponent.
    if (dependsOnVariable(n, v)) {
      const power = ce.function('Power', [base, ce.One.div(n)], {
        form: 'structural',
      });
      recordD(trace, expr, v, 'derivative.rewrite', () =>
        dPlaceholder(power, v)
      );
      return differentiate(power, v, depth + 1, trace);
    }

    if (!dependsOnVariable(base, v)) return ce.Zero;

    // Constant degree: d/dx base^(1/n) = (1/n) * base^((1/n) - 1) * base'
    const exponent = ce.One.div(n); // 1/n
    const newExponent = exponent.sub(ce.One); // (1/n) - 1 = (1-n)/n

    // Create Power expression as structural (bound but not canonicalized) to avoid Root conversion
    const power = ce.function('Power', [base, newExponent], {
      form: 'structural',
    });

    recordD(trace, expr, v, 'derivative.power-rule', () =>
      libraryFunction(ce, 'Multiply', [exponent, power, dPlaceholder(base, v)])
    );
    const basePrime =
      differentiate(base, v, depth + 1, trace) ??
      ce._fn('D', [base, ce.symbol(v)]);

    return simplifyDerivative(exponent.mul(power).mul(basePrime));
  }

  // The inverse of a matrix function, `Inverse(f)`: with g = f^-1,
  // g' = -g·f'·g. `f^-1` canonicalizes to `Inverse(f)` when `f` is typed as
  // a matrix (`arithmetic-power.ts`), so the rule for a negative power below
  // does not see it: with `f: (real) -> tensor<number>` and
  // `f := x ↦ [[1, x], [x, 2]]`, the call `f(x)` is typed `matrix<real^(2x2)>`
  // and `D(f(x)^-1, x)` stayed an unevaluated derivative of `Inverse`.
  if (
    expr.operator === 'Inverse' &&
    isFunction(expr) &&
    expr.nops === 1 &&
    dependsOnVariable(expr.op1, v)
  ) {
    const f = expr.op1;
    const g = libraryFunction(ce, 'Inverse', [f]);
    recordD(trace, expr, v, 'derivative.product-rule', () =>
      libraryFunction(ce, 'Multiply', [
        ce.NegativeOne,
        g,
        dPlaceholder(f, v),
        g,
      ])
    );
    const fPrime =
      differentiate(f, v, depth + 1, trace) ?? ce._fn('D', [f, ce.symbol(v)]);
    return simplifyDerivative(
      libraryFunction(ce, 'Multiply', [ce.NegativeOne, g, fPrime, g])
    );
  }

  // A positive integer power of a base that may be a matrix, `f^n`, is the
  // product of `n` copies of `f`, and the product rule applies: (f^2)' is
  // f'·f + f·f', not 2f·f' (the matrix product does not commute).
  if (
    (expr.operator === 'Power' || expr.operator === 'MatrixPower') &&
    isFunction(expr) &&
    mayBeMatrixValued(expr.op1) &&
    dependsOnVariable(expr.op1, v) &&
    !dependsOnVariable(expr.op2, v)
  ) {
    // Only an EXACT integer exponent is the matrix power. A float exponent
    // (`f^2.0`) is the entry-wise power, which `D` leaves unevaluated here.
    const n =
      isNumber(expr.op2) && expr.op2.isExact ? asSmallInteger(expr.op2) : null;
    // f^0 is the identity (constant) and f^1 is f.
    if (n === 0) return ce.Zero;
    if (n === 1) return differentiate(expr.op1, v, depth + 1, trace);
    // A negative integer power: with g = f^-1, g' = -g·f'·g, and the product
    // rule over the m = |n| copies of g gives
    // (f^-m)' = -Σ f^-(i+1)·f'·f^-(m-i), i = 0..m-1.
    if (n !== null && n <= -1 && n >= -8) {
      const f = expr.op1;
      const m = -n;
      const inv = (k: number): Expression =>
        libraryFunction(ce, 'Power', [f, ce.number(-k)]);
      const terms = (middle: Expression): Expression[] =>
        Array.from({ length: m }, (_, i) =>
          libraryFunction(ce, 'Multiply', [
            ce.NegativeOne,
            inv(i + 1),
            middle,
            inv(m - i),
          ])
        );
      recordD(trace, expr, v, 'derivative.product-rule', () =>
        libraryFunction(ce, 'Add', terms(dPlaceholder(f, v)))
      );
      const fPrime =
        differentiate(f, v, depth + 1, trace) ?? ce._fn('D', [f, ce.symbol(v)]);
      return simplifyDerivative(add(...terms(fPrime)));
    }
    // Any other exponent (a non-integer, or an integer of large size): the
    // scalar power rule does not hold for a matrix, so `D` stays unevaluated.
    if (n === null || n < -8 || n > 8) return undefined;
    if (n >= 2 && n <= 8) {
      const f = expr.op1;
      const fPlaceholder = dPlaceholder(f, v);
      const power = (k: number): Expression[] =>
        k === 0
          ? []
          : [k === 1 ? f : libraryFunction(ce, 'Power', [f, ce.number(k)])];
      recordD(trace, expr, v, 'derivative.product-rule', () =>
        libraryFunction(
          ce,
          'Add',
          Array.from({ length: n }, (_, i) =>
            libraryFunction(ce, 'Multiply', [
              ...power(i),
              fPlaceholder,
              ...power(n - 1 - i),
            ])
          )
        )
      );
      const fPrime =
        differentiate(f, v, depth + 1, trace) ?? ce._fn('D', [f, ce.symbol(v)]);
      return simplifyDerivative(
        add(
          ...Array.from({ length: n }, (_, i) =>
            libraryFunction(ce, 'Multiply', [
              ...power(i),
              fPrime,
              ...power(n - 1 - i),
            ])
          )
        )
      );
    }
  }

  // Power rule
  if (expr.operator === 'Power') {
    const [base, exponent] = expr.ops;
    const baseHasV = dependsOnVariable(base, v);
    const expHasV = dependsOnVariable(exponent, v);

    if (!baseHasV && !expHasV) {
      // Neither depends on v - derivative is 0
      return ce.Zero;
    }

    if (baseHasV && !expHasV) {
      // Only base depends on v: d/dx f(x)^n = n * f(x)^(n-1) * f'(x)
      recordD(trace, expr, v, 'derivative.power-rule', () =>
        libraryFunction(ce, 'Multiply', [
          exponent,
          base.pow(exponent.add(ce.NegativeOne)),
          dPlaceholder(base, v),
        ])
      );
      const fPrime =
        differentiate(base, v, depth + 1, trace) ??
        ce._fn('D', [base, ce.symbol(v)]);
      return simplifyDerivative(
        exponent.mul(base.pow(exponent.add(ce.NegativeOne))).mul(fPrime)
      );
    }

    if (!baseHasV && expHasV) {
      // Only exponent depends on v: d/dx a^g(x) = a^g(x) * ln(a) * g'(x)
      // Use libraryFn(ce, 'Ln',...) instead of base.ln() to keep ln symbolic
      // (base.ln() evaluates to a numeric value).
      const recorded = trace?.length ?? 0;
      recordD(trace, expr, v, 'derivative.exponential-rule', () =>
        // For base e, ln(e) = 1 — show the textbook (eᵘ)′ = eᵘ·u′
        isLibraryConstant(base, 'ExponentialE')
          ? libraryFunction(ce, 'Multiply', [expr, dPlaceholder(exponent, v)])
          : libraryFunction(ce, 'Multiply', [
              expr,
              libraryFn(ce, 'Ln', [base]),
              dPlaceholder(exponent, v),
            ])
      );
      const gPrime =
        differentiate(exponent, v, depth + 1, trace) ??
        ce._fn('D', [exponent, ce.symbol(v)]);
      // For base e, the factor ln(e) is 1. `Ln(ExponentialE)` does not fold
      // at canonicalization, and a first derivative is not simplified, so
      // without this test `Derivative(Exp)` evaluated to `x ↦ ln(e)·e^x`.
      const lnBase = isLibraryConstant(base, 'ExponentialE')
        ? ce.One
        : libraryFn(ce, 'Ln', [base]);
      const outer = expr.mul(lnBase);
      const product = chainRuleProduct(
        outer, exponent, gPrime, v, trace, recorded
      );
      return product && simplifyDerivative(product);
    }

    // Both depend on v: d/dx f(x)^g(x) = f(x)^g(x) * (g'(x) * ln(f(x)) + g(x) * f'(x) / f(x))
    const f = base;
    const g = exponent;
    recordD(trace, expr, v, 'derivative.general-power-rule', () =>
      libraryFunction(ce, 'Multiply', [
        expr,
        libraryFunction(ce, 'Add', [
          libraryFunction(ce, 'Multiply', [
            dPlaceholder(g, v),
            libraryFn(ce, 'Ln', [f]),
          ]),
          libraryFunction(ce, 'Divide', [
            libraryFunction(ce, 'Multiply', [g, dPlaceholder(f, v)]),
            f,
          ]),
        ]),
      ])
    );
    const fPrime =
      differentiate(f, v, depth + 1, trace) ?? ce._fn('D', [f, ce.symbol(v)]);
    const gPrime =
      differentiate(g, v, depth + 1, trace) ?? ce._fn('D', [g, ce.symbol(v)]);
    // Use libraryFn(ce, 'Ln',...) instead of f.ln() to keep ln symbolic
    // (f.ln() evaluates to a numeric value when f is a constant).
    const lnF = libraryFn(ce, 'Ln', [f]);
    const term1 = gPrime.mul(lnF);
    const term2 = g.mul(fPrime).div(f);
    return simplifyDerivative(expr.mul(term1.add(term2)));
  }

  // Quotient rule
  if (expr.operator === 'Divide') {
    const [numerator, denominator] = expr.ops;
    recordD(trace, expr, v, 'derivative.quotient-rule', () =>
      libraryFunction(ce, 'Divide', [
        libraryFunction(ce, 'Add', [
          libraryFunction(ce, 'Multiply', [
            dPlaceholder(numerator, v),
            denominator,
          ]),
          libraryFunction(ce, 'Multiply', [
            dPlaceholder(denominator, v),
            numerator,
          ]).neg(),
        ]),
        denominator.pow(2),
      ])
    );
    const gPrime =
      differentiate(numerator, v, depth + 1, trace) ??
      ce._fn('D', [numerator, ce.symbol(v)]);
    const hPrime =
      differentiate(denominator, v, depth + 1, trace) ??
      ce._fn('D', [denominator, ce.symbol(v)]);
    return simplifyDerivative(
      gPrime.mul(denominator).sub(hPrime.mul(numerator)).div(denominator.pow(2))
    );
  }

  // Log(x, base) - logarithm with custom base
  // d/dx log_b(x) = 1/(x·ln(b)) when only x depends on v
  // If both x and base depend on v, use quotient rule on ln(x)/ln(base)
  if (expr.operator === 'Log' && expr.nops === 2) {
    const [x, base] = expr.ops;
    const xHasV = dependsOnVariable(x, v);
    const baseHasV = dependsOnVariable(base, v);

    if (!xHasV && !baseHasV) {
      // Neither depends on v - derivative is 0
      return ce.Zero;
    }

    if (xHasV && !baseHasV) {
      // Only x depends on v: d/dx log_b(x) = 1/(x·ln(b)) * x'
      recordD(trace, expr, v, 'derivative.known-derivative', () =>
        libraryFunction(ce, 'Divide', [
          dPlaceholder(x, v),
          libraryFunction(ce, 'Multiply', [x, libraryFn(ce, 'Ln', [base])]),
        ])
      );
      const xPrime =
        differentiate(x, v, depth + 1, trace) ?? ce._fn('D', [x, ce.symbol(v)]);
      const lnBase = libraryFn(ce, 'Ln', [base]);
      return simplifyDerivative(xPrime.div(x.mul(lnBase)));
    }

    // If base depends on v, convert to ln(x)/ln(base) and differentiate
    // d/dx (ln(x)/ln(base)) uses quotient rule
    const lnX = libraryFn(ce, 'Ln', [x]);
    const lnBase = libraryFn(ce, 'Ln', [base]);
    const rewritten = lnX.div(lnBase);
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      dPlaceholder(rewritten, v)
    );
    return differentiate(rewritten, v, depth + 1, trace);
  }

  // `Mod(u, c, d)` (offset `d`) stays symbolic: the jumps sit where
  // `(u − d)/c` is an integer, which the rule below does not account for.
  if (expr.operator === 'Mod' && expr.nops === 3) {
    if (!expr.ops.some((o) => dependsOnVariable(o, v))) return ce.Zero;
    return ce._fn('D', [expr, ce.symbol(v)]);
  }

  // Mod(u, c): CE's Mod is the FLOORED remainder, the real sawtooth
  // ((u mod c) + c) mod c, whose result has the sign of c:
  //
  //     Mod(u, c) = u − c·floor(u/c)
  //
  // Between two jumps (where u/c is not an integer) floor(u/c) is constant,
  // so the derivative there is
  //
  //     d/dv Mod(u, c) = u′ − floor(u/c)·c′
  //
  // This holds also when the jump locations move with v: the formula is the
  // derivative at every point that is not on a jump. At a jump Mod has no
  // derivative. The result is u′ when c does not depend on v, and
  // −floor(u/c)·c′ when u does not depend on v.
  if (expr.operator === 'Mod' && expr.nops === 2) {
    const [u, c] = expr.ops;
    const uHasV = dependsOnVariable(u, v);
    const cHasV = dependsOnVariable(c, v);
    if (!uHasV && !cHasV) return ce.Zero;
    const floorQ = libraryFunction(ce, 'Floor', [
      libraryFunction(ce, 'Divide', [u, c]),
    ]);
    recordD(trace, expr, v, 'derivative.known-derivative', () => {
      const terms: Expression[] = [];
      if (uHasV) terms.push(dPlaceholder(u, v));
      if (cHasV)
        terms.push(
          libraryFunction(ce, 'Negate', [
            libraryFunction(ce, 'Multiply', [floorQ, dPlaceholder(c, v)]),
          ])
        );
      return terms.length === 1 ? terms[0] : libraryFunction(ce, 'Add', terms);
    });
    const terms: Expression[] = [];
    if (uHasV)
      terms.push(
        differentiate(u, v, depth + 1, trace) ?? ce._fn('D', [u, ce.symbol(v)])
      );
    if (cHasV) {
      const cPrime =
        differentiate(c, v, depth + 1, trace) ?? ce._fn('D', [c, ce.symbol(v)]);
      terms.push(floorQ.mul(cPrime).neg());
    }
    return simplifyDerivative(add(...terms));
  }

  // Discrete functions: GCD, LCM, and the integer-valued counts `Length`
  // and `Count`. These are step functions with derivative 0 almost
  // everywhere (undefined at discontinuities, but we return 0 as a useful
  // approximation). The length of a list literal does not change with the
  // values of its elements at all: `D(Length([x]), x)` is 0; it was the
  // list `[Apply(Derivative("Length", 1), [x])]` from the generic chain
  // rule, which broadcast over the list operand.
  if (['GCD', 'LCM', 'Length', 'Count'].includes(expr.operator)) {
    recordD(trace, expr, v, 'derivative.zero', () => ce.Zero);
    return ce.Zero;
  }

  // The step forms `Round(u, a)`, `Floor(u, a)`, `Ceil(u, a)` and
  // `Truncate(u, a)` round u to a multiple of the step a: a step function of
  // u, so the derivative in u is 0 almost everywhere, as for the
  // one-argument forms of the table. As a function of the step, the result
  // `k·|a|` is not constant (its derivative is `±k` between the jumps): if
  // the step depends on v, stay symbolic.
  if (
    (expr.operator === 'Round' ||
      expr.operator === 'Floor' ||
      expr.operator === 'Ceil' ||
      expr.operator === 'Truncate') &&
    expr.nops === 2
  ) {
    const [u, n] = expr.ops;
    if (dependsOnVariable(n, v)) return ce._fn('D', [expr, ce.symbol(v)]);
    if (dependsOnVariable(u, v))
      recordD(trace, expr, v, 'derivative.zero', () => ce.Zero);
    return ce.Zero;
  }

  // Gamma(s, z) is the upper incomplete gamma function ∫_z^∞ tˢ⁻¹ e⁻ᵗ dt.
  // Its partial derivative in z is −z^(s−1)·e^(−z) (the fundamental theorem
  // of calculus). Its partial derivative in s has no elementary closed form:
  // keep it symbolic as Apply(Derivative(Gamma, 1, 0), s, z), times s′.
  if (expr.operator === 'Gamma' && expr.nops === 2) {
    const [s, z] = expr.ops;
    const sHasV = dependsOnVariable(s, v);
    const zHasV = dependsOnVariable(z, v);
    if (!sHasV && !zHasV) return ce.Zero;
    const dz = libraryFunction(ce, 'Multiply', [
      libraryFunction(ce, 'Power', [
        z,
        libraryFunction(ce, 'Subtract', [s, ce.One]),
      ]),
      libraryFunction(ce, 'Exp', [libraryFunction(ce, 'Negate', [z])]),
    ]).neg();
    const dsApplied = ce._fn('Apply', [
      ce._fn('Derivative', [ce.symbol('Gamma'), ce.One, ce.Zero]),
      s,
      z,
    ]);
    recordD(trace, expr, v, 'derivative.known-derivative', () => {
      const terms: Expression[] = [];
      if (sHasV)
        terms.push(
          libraryFunction(ce, 'Multiply', [dsApplied, dPlaceholder(s, v)])
        );
      if (zHasV)
        terms.push(libraryFunction(ce, 'Multiply', [dz, dPlaceholder(z, v)]));
      return terms.length === 1 ? terms[0] : libraryFunction(ce, 'Add', terms);
    });
    const terms: Expression[] = [];
    if (sHasV) {
      const sPrime =
        differentiate(s, v, depth + 1, trace) ?? ce._fn('D', [s, ce.symbol(v)]);
      terms.push(dsApplied.mul(sPrime));
    }
    if (zHasV) {
      const zPrime =
        differentiate(z, v, depth + 1, trace) ?? ce._fn('D', [z, ce.symbol(v)]);
      terms.push(dz.mul(zPrime));
    }
    return simplifyDerivative(add(...terms));
  }

  // PolyLog(s, z) is the polylogarithm Li_s(z) = Σ_{k≥1} z^k/k^s. Its partial
  // derivative in z is Li_{s−1}(z)/z: term by term, z·d/dz (z^k/k^s) is
  // z^k/k^(s−1). The analytic continuation outside the unit disk keeps this
  // identity. Li_{s−1} then reduces where the engine has a closed form:
  // s = 2 gives −ln(1 − z)/z, and s = 1 gives Li_0(z)/z = 1/(1 − z). The
  // partial derivative in s has no closed form: keep it symbolic as
  // Apply(Derivative(PolyLog, 1, 0), s, z), times s′.
  if (expr.operator === 'PolyLog' && expr.nops === 2) {
    const [s, z] = expr.ops;
    const sHasV = dependsOnVariable(s, v);
    const zHasV = dependsOnVariable(z, v);
    if (!sHasV && !zHasV) return ce.Zero;
    const dz = libraryFunction(ce, 'Divide', [
      libraryFunction(ce, 'PolyLog', [
        libraryFunction(ce, 'Subtract', [s, ce.One]),
        z,
      ]),
      z,
    ]);
    const dsApplied = ce._fn('Apply', [
      ce._fn('Derivative', [ce.symbol('PolyLog'), ce.One, ce.Zero]),
      s,
      z,
    ]);
    recordD(trace, expr, v, 'derivative.known-derivative', () => {
      const terms: Expression[] = [];
      if (sHasV)
        terms.push(
          libraryFunction(ce, 'Multiply', [dsApplied, dPlaceholder(s, v)])
        );
      if (zHasV)
        terms.push(libraryFunction(ce, 'Multiply', [dz, dPlaceholder(z, v)]));
      return terms.length === 1 ? terms[0] : libraryFunction(ce, 'Add', terms);
    });
    const terms: Expression[] = [];
    if (sHasV) {
      const sPrime =
        differentiate(s, v, depth + 1, trace) ?? ce._fn('D', [s, ce.symbol(v)]);
      terms.push(dsApplied.mul(sPrime));
    }
    if (zHasV) {
      const zPrime =
        differentiate(z, v, depth + 1, trace) ?? ce._fn('D', [z, ce.symbol(v)]);
      terms.push(dz.mul(zPrime));
    }
    return simplifyDerivative(add(...terms));
  }

  // PolyGamma(m, u): d/du ψ⁽ᵐ⁾(u) = ψ⁽ᵐ⁺¹⁾(u), so the derivative climbs the
  // order ladder. Only ∂/∂u is elementary; an order that depends on v has no
  // closed form — stay symbolic (inert rather than wrong).
  if (expr.operator === 'PolyGamma' && expr.nops === 2) {
    const [m, u] = expr.ops;
    if (dependsOnVariable(m, v)) return ce._fn('D', [expr, ce.symbol(v)]);
    if (!dependsOnVariable(u, v)) return ce.Zero;
    const next = libraryFn(ce, 'PolyGamma', [
      libraryFunction(ce, 'Add', [m, ce.One]),
      u,
    ]);
    recordD(trace, expr, v, 'derivative.known-derivative', () =>
      libraryFunction(ce, 'Multiply', [next, dPlaceholder(u, v)])
    );
    const uPrime =
      differentiate(u, v, depth + 1, trace) ?? ce._fn('D', [u, ce.symbol(v)]);
    return simplifyDerivative(next.mul(uPrime));
  }

  // Lambert W, 2-argument form W(z, k) — the branch index k is the SECOND
  // argument. Every fixed branch satisfies the same functional equation, so
  // d/dz W(z, k) = W(z, k)/(z·(1+W(z, k))) on any branch, away from the
  // branch points (z = −1/e, and z = 0 for k ≠ 0). The branch index is a
  // discrete parameter: if k depends on v there is no derivative — stay
  // symbolic (inert rather than wrong).
  if (expr.operator === 'LambertW' && expr.nops === 2) {
    const [z, k] = expr.ops;
    if (dependsOnVariable(k, v)) return ce._fn('D', [expr, ce.symbol(v)]);
    if (!dependsOnVariable(z, v)) return ce.Zero;
    const w = expr; // W(z, k), branch preserved
    recordD(trace, expr, v, 'derivative.known-derivative', () =>
      libraryFunction(ce, 'Multiply', [
        libraryFunction(ce, 'Divide', [
          w,
          libraryFunction(ce, 'Multiply', [
            z,
            libraryFunction(ce, 'Add', [ce.One, w]),
          ]),
        ]),
        dPlaceholder(z, v),
      ])
    );
    const zPrime =
      differentiate(z, v, depth + 1, trace) ?? ce._fn('D', [z, ce.symbol(v)]);
    return simplifyDerivative(w.div(z.mul(w.add(ce.One))).mul(zPrime));
  }

  // Bessel function derivatives
  // BesselJ, BesselY, BesselI, BesselK have signature (order, x)
  // d/dx J_n(x) = (J_{n-1}(x) - J_{n+1}(x))/2
  // d/dx Y_n(x) = (Y_{n-1}(x) - Y_{n+1}(x))/2
  // d/dx I_n(x) = (I_{n-1}(x) + I_{n+1}(x))/2
  // d/dx K_n(x) = -(K_{n-1}(x) + K_{n+1}(x))/2
  if (
    ['BesselJ', 'BesselY', 'BesselI', 'BesselK'].includes(expr.operator) &&
    expr.nops === 2
  ) {
    const [order, x] = expr.ops;
    const xHasV = dependsOnVariable(x, v);
    const orderHasV = dependsOnVariable(order, v);

    if (!xHasV && !orderHasV) {
      // Neither depends on v - derivative is 0
      return ce.Zero;
    }

    const op = expr.operator;
    const terms: Expression[] = [];

    // Record the recurrence-formula step (only in the pure ∂/∂x case; an
    // order that depends on v has no elementary form and stays symbolic).
    if (xHasV && !orderHasV) {
      recordD(trace, expr, v, 'derivative.known-derivative', () => {
        const fNMinus1 = ce._fn(op, [order.sub(ce.One), x]);
        const fNPlus1 = ce._fn(op, [order.add(ce.One), x]);
        let argDeriv: Expression;
        if (op === 'BesselJ' || op === 'BesselY')
          argDeriv = fNMinus1.sub(fNPlus1).div(2);
        else if (op === 'BesselI') argDeriv = fNMinus1.add(fNPlus1).div(2);
        else argDeriv = fNMinus1.add(fNPlus1).div(2).neg();
        return libraryFunction(ce, 'Multiply', [argDeriv, dPlaceholder(x, v)]);
      });
    }

    // ∂/∂x contribution: the standard recurrence formula, times x'.
    if (xHasV) {
      const xPrime =
        differentiate(x, v, depth + 1, trace) ?? ce._fn('D', [x, ce.symbol(v)]);
      const nMinus1 = order.sub(ce.One);
      const nPlus1 = order.add(ce.One);
      const fNMinus1 = ce._fn(op, [nMinus1, x]);
      const fNPlus1 = ce._fn(op, [nPlus1, x]);
      let argDeriv: Expression;
      if (op === 'BesselJ' || op === 'BesselY') {
        // d/dx J_n(x) = (J_{n-1}(x) - J_{n+1}(x))/2 (same for Y)
        argDeriv = fNMinus1.sub(fNPlus1).div(2);
      } else if (op === 'BesselI') {
        // d/dx I_n(x) = (I_{n-1}(x) + I_{n+1}(x))/2
        argDeriv = fNMinus1.add(fNPlus1).div(2);
      } else {
        // BesselK: d/dx K_n(x) = -(K_{n-1}(x) + K_{n+1}(x))/2
        argDeriv = fNMinus1.add(fNPlus1).div(2).neg();
      }
      terms.push(argDeriv.mul(xPrime));
    }

    // ∂/∂order contribution: the derivative with respect to the order has no
    // elementary closed form, so keep it symbolic as the multi-index
    // Apply(Derivative(op, 1, 0), order, x), times order'.
    if (orderHasV) {
      const orderPrime =
        differentiate(order, v, depth + 1, trace) ??
        ce._fn('D', [order, ce.symbol(v)]);
      const dOrder = ce._fn('Derivative', [ce.symbol(op), ce.One, ce.Zero]);
      terms.push(ce._fn('Apply', [dOrder, order, x]).mul(orderPrime));
    }

    return simplifyDerivative(add(...terms));
  }

  // `Abs` of a NON-NUMBER operand is the Euclidean norm, not a scalar
  // absolute value: `|(x, y, z)| = √(|x|² + |y|² + |z|²)`. The table's entry
  // (`Abs: ['Sign', '_']`) is the scalar rule and is wrong for that operand —
  // applied through the chain rule below it produced
  // `Sign((cos t, 1)) · (−sin t, 0)`, a tuple multiplied by a tuple, which
  // surfaced either as a nonsense value or as an `incompatible-type`
  // tuple/number error depending on what enclosed it. The norm's derivative
  // is the projection of the component velocities onto the unit vector:
  //
  //     d|v|/dt = (Σᵢ vᵢ · vᵢ′) / |v|
  //
  // That is the REAL Euclidean form. The norm also accepts COMPLEX
  // components, where the correct numerator is `Re(Σ conj(vᵢ)·vᵢ′)` — for
  // `|(t + i, 2)|` the real form answers `0.667 + 0.333i` at t = 2 where the
  // derivative is the real `0.667`, a right real part with a spurious
  // imaginary one. So a component that is provably NON-real declines here
  // rather than taking the real form. (The Hermitian numerator is not emitted
  // instead because neither `Re` nor `Conjugate` folds away for a
  // provably-real argument: emitting them would leave
  // `Re(-(sin t · Conjugate(cos t)))` in ordinary real output and evaluate to
  // NaN. Supporting complex components properly needs those two to reduce
  // first, which is a separate piece of work.) A component whose realness is
  // merely UNKNOWN — `cos(t)` for a free `t` — takes the real form, the same
  // assumption the scalar rules in the table make.
  //
  // Undefined at `v = 0`, exactly as the scalar rule is undefined at 0.
  // Verified numerically against a central difference, including a complex
  // component, before landing.
  //
  // An operand that may be a number and whose every value is a number or a
  // tensor of numbers (type `broadcastable<number>`, not a collection) is
  // not a norm: `Abs` maps over a tensor, so the scalar rule below applies
  // to each cell. Inside `D(u(x), x)`, with `u` declared
  // `(broadcastable<number>) -> number`, the variable `x` has that type.
  if (
    expr.operator === 'Abs' &&
    expr.nops === 1 &&
    expr.op1.isNumber !== true &&
    !mapsAsScalar(expr.op1.type.type)
  ) {
    // A norm that does not mention `v` is constant in `v`, whatever its
    // components are — including an opaque operand this rule cannot take
    // apart. Answering `0` here matters because it is what the code did
    // BEFORE this branch existed: the scalar rule composed with `D(V, v) = 0`
    // gave `Sign(V)·0 = 0`, so declining instead would REGRESS
    // `D(|V|, t)` for a `V: list<number>` from `0` to inert.
    if (!dependsOnVariable(expr, v)) return ce.Zero;

    const vec = expr.op1;
    const comps = normComponents(vec, v);
    // The norm of an empty vector is `0` for every norm type (see `Norm` in
    // `library/linear-algebra.ts`), and `|()|` already evaluates to `0`, so
    // its derivative is `0` rather than a decline.
    if (comps?.length === 0) return ce.Zero;
    // Beyond that, only a tuple, a point, or a call that expands to one
    // (`normComponents()`) has statically-known components to
    // differentiate. Any other non-number operand that DOES mention `v` (an
    // opaque collection, a symbol typed `list<…>` with a `v`-dependent
    // binding) declines, leaving `D` inert rather than guessing — a decline
    // is a correct answer there, a scalar rule is not.
    if (!comps) return undefined;

    // `Real(Conjugate(vᵢ) · vᵢ′)` rather than the bare product, because the
    // operand's components may be complex. The two forms agree whenever the
    // component is real, and the bare product is worth keeping there: it is
    // the form that COLLAPSES. `d/dt |(cos t, −sin t, 1)|` is `0` as a bare
    // product and a 112-character non-reducing expression as a Hermitian one
    // (`Real`/`Conjugate` do not fold away over a symbolic argument), which
    // matters to a caller that re-serializes derivatives inside a size-capped
    // expansion loop — it spends budget rather than failing, so the loss is
    // silent.
    //
    // `isExtendedReal === true` means PROVABLY real, so the bare product is
    // taken only where realness is established and the Hermitian form is the
    // conservative default. Note what this does NOT buy, because the obvious
    // reading is wrong: `D` BINDS its variable, so inside the differentiation
    // the variable is a bound symbol typed `unknown` no matter what the
    // enclosing scope declared — with `t` declared `real`,
    // `D(|(t, 2)|, t)` still takes the Hermitian branch, because `t` is not
    // that `t` here. The guard therefore fires for components that are real
    // WITHOUT depending on the bound variable (literals: `D(|(1, 2)|, t)`
    // collapses to `0`), and not for the `cos(t)` shapes where the collapse
    // would matter most. Recovering those needs the bound variable to carry
    // the declared type — separate work, not a tweak to this guard.
    const numeratorTerm = (c: Expression, cPrime: Expression): Expression =>
      c.isExtendedReal === true && cPrime.isExtendedReal === true
        ? libraryFunction(ce, 'Multiply', [c, cPrime])
        : libraryFunction(ce, 'Real', [
            libraryFunction(ce, 'Multiply', [
              libraryFunction(ce, 'Conjugate', [c]),
              cPrime,
            ]),
          ]);

    const terms: Expression[] = [];
    for (const c of comps) {
      const cPrime = differentiate(c, v, depth + 1, trace);
      if (cPrime === undefined) return undefined;
      if (mayBeMatrixProduct(c, cPrime, v)) return undefined;
      terms.push(numeratorTerm(c, cPrime));
    }
    recordD(trace, expr, v, 'derivative.tuple-norm', () =>
      libraryFunction(ce, 'Divide', [
        add(...comps.map((c) => numeratorTerm(c, dPlaceholder(c, v)))),
        expr,
      ])
    );
    return simplifyDerivative(
      libraryFunction(ce, 'Divide', [add(...terms), expr]) as Expression
    );
  }

  // The table rule of a scalar `Abs`, `Sign(g) · g′`, holds only for a real
  // `g`. An argument with a part that is provably not real
  // (`|sin(x) + i|`, `|z·x|` with `z` declared `complex`) declines: its
  // derivative stays unevaluated. An argument that does not mention `v` is
  // constant, so its derivative is `0` whatever its value (`D(|z|, x)`). An
  // argument whose realness is unknown (`|sin(x)|`, where `D` binds `x` as
  // `unknown`) takes the real rule.
  if (expr.operator === 'Abs' && expr.nops === 1 && hasNonRealPart(expr.op1))
    return dependsOnVariable(expr.op1, v) ? undefined : ce.Zero;

  // The parameter lists are constant in this derivative. Differentiating
  // each series term shifts every parameter by one.
  if (expr.operator === 'HypergeometricPFQ' && expr.nops === 3) {
    const [a, b, z] = expr.ops;
    if (
      !isFunction(a, 'List') ||
      !isFunction(b, 'List') ||
      dependsOnVariable(a, v) ||
      dependsOnVariable(b, v)
    )
      return undefined;
    const dz = differentiate(z, v, depth + 1, trace);
    if (!dz) return undefined;
    const product = (params: readonly Expression[]) =>
      params.length === 0 ? ce.One : libraryFunction(ce, 'Multiply', params);
    const shifted = (params: readonly Expression[]) =>
      ce.function(
        'List',
        params.map((x) => x.add(ce.One))
      );
    const result = ce
      .function('HypergeometricPFQ', [shifted(a.ops), shifted(b.ops), z])
      .mul(product(a.ops))
      .div(product(b.ops))
      .mul(dz);
    recordD(trace, expr, v, 'derivative.known-derivative', () => result);
    return simplifyDerivative(result);
  }

  // An orthogonal polynomial of a literal degree is its polynomial
  // (`ChebyshevT(3, g)` is `4g³ − 3g`), which differentiates by the chain rule.
  const polynomial = dependsOnVariable(expr, v)
    ? expandOrthogonalPolynomial(expr)
    : undefined;
  if (polynomial !== undefined)
    return differentiate(polynomial, v, depth + 1, trace);

  // The special functions of `SPECIAL_FUNCTION_PARTIALS`: the chain rule over
  // the operands, each partial a closed form or, where none exists, the inert
  // `Apply(Derivative(f, eᵢ), …)` of that slot.
  const partials = SPECIAL_FUNCTION_PARTIALS[expr.operator]?.(ce, expr.ops);
  if (partials !== undefined) {
    const terms: Expression[] = [];
    for (let i = 0; i < expr.nops; i++) {
      const arg = expr.ops[i];
      if (!dependsOnVariable(arg, v)) continue;
      const partial =
        partials[i] ??
        ce._fn('Apply', [
          ce._fn('Derivative', [
            ce.symbol(expr.operator),
            ...expr.ops.map((_, j) => (j === i ? ce.One : ce.Zero)),
          ]),
          ...expr.ops,
        ]);
      const argPrime =
        differentiate(arg, v, depth + 1, trace) ??
        ce._fn('D', [arg, ce.symbol(v)]);
      terms.push(partial.mul(argPrime));
    }
    if (terms.length === 0) return ce.Zero;
    recordD(trace, expr, v, 'derivative.known-derivative', () => add(...terms));
    return simplifyDerivative(add(...terms));
  }

  const h = derivativeTableEntry(ce, expr.operator);
  if (h === undefined)
    return differentiateUnknownApplication(expr, v, depth, trace);

  // Apply the chain rule:
  // d/dx f(g(x)) = f'(g(x)) * g'(x)
  if (expr.nops > 1) return ce._fn('D', [expr, ce.symbol(v)]);
  const g = expr.ops[0];
  // Put the argument into the derivative formula. The formula is not applied:
  // that would evaluate it, which would convert a symbolic transcendental such
  // as ln(10) to a numeric value.
  const derivFormula = scaleForAngularUnit(
    tableFormula(ce, h, g),
    expr.operator
  );
  // A bare `f(x)` is a table lookup; a composite `f(g(x))` is the chain rule.
  const recorded = trace?.length ?? 0;
  recordD(
    trace,
    expr,
    v,
    isVariable(g, v) ? 'derivative.known-derivative' : 'derivative.chain-rule',
    () =>
      isVariable(g, v)
        ? derivFormula
        : libraryFunction(ce, 'Multiply', [derivFormula, dPlaceholder(g, v)])
  );
  const gPrime =
    differentiate(g, v, depth + 1, trace) ?? ce._fn('D', [g, ce.symbol(v)]);
  const product = chainRuleProduct(derivFormula, g, gPrime, v, trace, recorded, {
    operator: expr.operator,
    formula: h,
  });
  return product && simplifyDerivative(product);
}

/**
 * The largest number of factors a `Product` is expanded to before it is
 * differentiated (see `differentiateBigOp()`). The product rule writes one
 * term per factor, and each term repeats the other factors, so the size of
 * the derivative grows with the square of this number.
 */
const MAX_EXPANDED_PRODUCT_FACTORS = 24;

/**
 * Whether an indexing set of a `Sum` has infinitely many values: a `Limits`
 * clause with an infinite bound or with no bounds (`\sum_k f` runs over
 * `1..+∞`), or an `Element` clause whose collection is not known to be
 * finite (`k ∈ ℕ`).
 *
 * `D` hides the values of the names of its formula. Whether a collection is
 * finite is a condition of the term-by-term rule, not a part of the formula,
 * so it is read with these values: with `L := [1, 2, 3]`, `k ∈ L` is finite.
 * A name with no value (`k ∈ L`, `L` free) is taken to be finite, as the
 * bound `n` of `Σ_{k=1}^{n}` is.
 */
function isInfiniteIndexingSet(set: Expression): boolean {
  if (isFunction(set, 'Limits')) {
    if (isSymbol(set.op2, 'Nothing') && isSymbol(set.op3, 'Nothing'))
      return true;
    return set.op2.isInfinity === true || set.op3.isInfinity === true;
  }
  if (isFunction(set, 'Element')) {
    const domain = set.op2;
    return inFormulaCaller(() => {
      const finite = domain.isFiniteCollection;
      if (finite !== undefined) return !finite;
      return !isSymbol(domain) || domain.value !== undefined;
    });
  }
  return false;
}

/**
 * Whether `expr` has a subexpression whose value is provably not real: a
 * number literal with an imaginary part (`i`, `1 + 2i`), or an expression
 * whose type is complex and excludes every real value (a symbol declared
 * `complex` or `imaginary`, `√(-2)`). A subexpression that is provably real
 * (`Re(z)`, `|z|`) is not searched. An unknown realness gives `false`. A
 * value that is not a number (the list of `Sum([sin(x), cos(x)])`) is not
 * real, but it is a non-real part only when its type is a collection of
 * non-real numbers (`L` declared `list<complex>`); otherwise only its
 * elements are searched.
 */
function hasNonRealPart(expr: Expression): boolean {
  if (expr.isNumber === true) {
    if (expr.isExtendedReal === true) return false;
    if (expr.isExtendedReal === false) return true;
  }
  if (isNonRealType(expr.type.type)) return true;
  return isFunction(expr) && expr.ops.some(hasNonRealPart);
}

/**
 * Whether `t` is a complex type that is not a subtype of the reals
 * (`complex`, `imaginary`), or a collection whose elements have such a type,
 * at any depth (`list<complex>`, `list<list<imaginary>>`), or a union whose
 * arms all are such types (`list<complex> | complex`). A union with another
 * arm is not: the type `number` is the union `complex | infinity`.
 */
function isNonRealType(t: Type): boolean {
  if (isSubtype(t, 'complex')) return !isSubtype(t, 'real | signed_infinity');
  if (typeof t === 'object' && t.kind === 'union')
    return t.types.every(isNonRealType);
  // A `broadcastable<T>` and a tensor are read by their cells `T`: their
  // element type is `T | tensor<T>`, and the walk of that union would not
  // end.
  if (
    typeof t === 'object' &&
    (t.kind === 'broadcastable' ||
      (t.kind === 'list' && t.dimensions !== undefined))
  )
    return isNonRealType(t.elements);
  const element = collectionElementType(t);
  return element !== undefined && isNonRealType(element);
}

/** Whether `expr` has a subexpression with the operator `op`. */
function containsOperator(expr: Expression, op: string): boolean {
  if (!isFunction(expr)) return false;
  return expr.operator === op || expr.ops.some((x) => containsOperator(x, op));
}

/**
 * Whether `expr` can call the user function `name`: it names `name`, as the
 * operator of a call or as a symbol (a function passed as an argument,
 * `G(f, x)`), or it names a user function whose literal can call `name`, at
 * any depth (`f` calls `g`, which calls `f`). Each function literal is
 * walked once.
 */
function reachesUserFunction(expr: Expression, name: string): boolean {
  return reaches(
    expr,
    (e) => (isFunction(e) ? e.operator : sym(e)) === name,
    (callee) => callee.symbol === name
  );
}

/** Whether `test` accepts a node of `expr`, or of the literal of a user function
 * that `expr` names, at any depth, or whether `testCallee` accepts the symbol of
 * a function that is called there. */
function reaches(
  expr: Expression,
  test: (node: Expression) => boolean,
  testCallee?: (callee: Expression & SymbolInterface) => boolean
): boolean {
  const ce = expr.engine;
  // The functions whose body is walked already, keyed by their definition:
  // two calls of one name can denote two different functions (a call made
  // before a scope that declares another function of that name was pushed,
  // and a call made in that scope). For a recursion, a call of the function
  // itself counts whatever its definition: the test is by name, which can only
  // answer `true` more often.
  const followed = new Set<unknown>();
  const visited = new Set<Expression>();
  const pending: Expression[] = [expr];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (visited.has(e)) continue;
    visited.add(e);
    if (test(e)) return true;
    let callee: Expression | undefined;
    if (isSymbol(e)) callee = e;
    else if (isFunction(e)) {
      if (e._numericStore === undefined) pending.push(...e.ops);
      // The callee is the binding the call was made with, not the binding
      // of the name in the current scope (`withCallableBinding()`).
      callee = withCallableBinding(e, () => ce.symbol(e.operator));
    }
    // The attributes of a `Declare` hold the initial value of a local function.
    else if (isDictionary(e)) pending.push(...e.values);
    if (callee === undefined || !isSymbol(callee)) continue;
    if (testCallee?.(callee)) return true;
    const definition =
      callee.operatorDefinition ?? callee.valueDefinition ?? callee.symbol;
    if (followed.has(definition)) continue;
    followed.add(definition);
    if (!isUserFunction(callee)) continue;
    const literal = userFunctionLiteral(callee);
    if (literal !== undefined && isFunction(literal)) pending.push(literal.op1);
  }
  return false;
}

/**
 * Whether `expr` can depend on the variable `v`.
 *
 * `expr.has(v)` sees only the names written in `expr`. A call of a user
 * function also depends on `v` when the body of the function reads `v`: with
 * `g := a ↦ a·x`, `g(k)` depends on `x`, and the derivative of the call,
 * which expands the body (`differentiateUnknownApplication()`), is `k`. So a
 * call is followed into the body of its function, and into the calls that
 * this body makes. A function with no known body depends on `v` only through
 * its arguments, as the chain rule reads it.
 *
 * Every rule of `differentiateNode()` that answers 0 for an operand that
 * does not depend on `v` uses this test, not `has(v)`: the body of a user
 * function is differentiated as it is written (`userFunctionBody()`), so it
 * can hold a call such as `g(k)` in `g(k)²`, with `g := t ↦ t·x`, whose
 * derivative is not 0. A function that is being
 * followed already (a recursive definition) adds nothing new when it is met
 * again, so it is not followed a second time.
 *
 * A bare symbol that names a user function (`h` in `G(h, k)`, where `h` is
 * passed to `G` as an argument) is followed too, as `differentiate()` expands
 * it: its body is the function applied to the wildcard `_`.
 *
 * The body of a function is found with wildcards in place of its parameters
 * (`userFunctionBody()`): from its literal when it has one, otherwise by
 * evaluating the function applied to the wildcards. A function that is not
 * pure (its body draws a random number, or writes a variable) is not
 * followed: the evaluation would run these effects. Such a function may
 * depend on `v`, so the answer is then `true`, and a bound that calls it
 * keeps the derivative unevaluated.
 *
 * The expression is walked once: each node is visited once, also when it is
 * shared, and the body of each function (its definition and its number of
 * arguments) is followed once. The names written in the expression are
 * tested before any body is followed.
 *
 * With `calledOnly`, a name written in `expr` itself does not count, only a
 * name written in the body of a function that `expr` calls.
 */
function dependsOnVariable(
  expr: Expression,
  v: string,
  calledOnly = false
): boolean {
  const ce = expr.engine;
  // The nodes already walked, in `expr` and in the bodies followed.
  const visited = new Set<Expression>();
  // For each function followed (keyed by its definition and its number of
  // arguments), whether its body depends on `v`. The entry is `false` while
  // the body is being walked, so that a recursive definition that meets the
  // function again does not follow it a second time. The key is the
  // definition, not the name: two calls of `g` can denote two different
  // functions (a call made before a scope that declares another `g` was
  // pushed, and a call made in that scope), and the answer for one is not
  // the answer for the other.
  const followed = new Map<unknown, Map<number, boolean>>();

  const follow = (
    name: string,
    nargs: number,
    fn?: Expression,
    call?: Expression
  ): boolean => {
    // The function of a call is the binding the call was made with, not the
    // binding of the name in the current scope: the name resolves to it
    // while the symbol is made and while the body is found
    // (`withCallableBinding()`).
    if (call !== undefined)
      return withCallableBinding(call, () =>
        followName(name, nargs, fn ?? ce.symbol(name))
      );
    return followName(name, nargs, fn ?? ce.symbol(name));
  };

  const followName = (name: string, nargs: number, fn: Expression): boolean => {
    const definition = fn.operatorDefinition ?? fn.valueDefinition ?? name;
    let byArity = followed.get(definition);
    if (byArity === undefined) followed.set(definition, (byArity = new Map()));
    const known = byArity.get(nargs);
    if (known !== undefined) return known;
    byArity.set(nargs, false);
    if (!isUserFunction(fn)) return false;
    const wildcards =
      nargs === 1
        ? [ce.symbol('_')]
        : Array.from({ length: nargs }, (_, i) => ce.symbol(`_${i + 1}`));
    // A function with effects is not followed to find its body: it may
    // depend on `v`. The body of a literal is walked as it is written, with
    // its parameter names: the arguments of each call are walked at the
    // call. A function with no literal is applied to wildcards and
    // evaluated (`userFunctionBody()`). A body that is not valid is not
    // known: the evaluation can give an `Error` (a wildcard is not a
    // function), which no longer holds the names of the body.
    let result = true;
    if (ce.function(name, wildcards).isPure) {
      const holdLiteral = holdFunctionLiteral(fn);
      const written = userFunctionLiteral(fn) ?? holdLiteral;
      const literal = written && functionWithReachableNames(written);
      let body: Expression | undefined;
      if (literal !== undefined && isFunction(literal, 'Function')) {
        body = literal.op1;
        if (isFunction(body, 'Block')) body = blockValue(ce, body);
        // At wildcards, a held operand is not the formula that the body reads.
        if (holdLiteral !== undefined) body ??= literal.op1;
        // A parameter with the name of the variable (`q(x) := x²`) is not
        // the variable: it is replaced by a wildcard before the walk.
        const params = literal.ops
          .slice(1)
          .map((p) => functionLiteralParameterName(p));
        if (body !== undefined && params.includes(v))
          body = body.subs({ [v]: ce.symbol('_') });
      }
      body ??= userFunctionBody(fn, wildcards, v);
      // The body of a local function that calls itself cannot be written here.
      result =
        body !== undefined
          ? !body.isValid || walk(body)
          : namesReadByCalledFunctions(ce.function(name, wildcards)).has(v);
    }
    byArity.set(nargs, result);
    return result;
  };

  const walk = (root: Expression, writtenCounts = true): boolean => {
    // The functions to follow once the names written in `root` are tested.
    const calls: {
      name: string;
      nargs: number;
      fn?: Expression;
      call?: Expression;
    }[] = [];
    const pending: Expression[] = [root];
    while (pending.length > 0) {
      const e = pending.pop()!;
      // A symbol that does not count is not marked as visited: the body of a
      // called function can hold the same node, and there it counts.
      if (!writtenCounts && isSymbol(e)) {
        calls.push({ name: e.symbol, nargs: 1, fn: e });
        continue;
      }
      if (visited.has(e)) continue;
      visited.add(e);
      if (isSymbol(e)) {
        if (isVariable(e, v)) return true;
        calls.push({ name: e.symbol, nargs: 1, fn: e });
        continue;
      }
      // A dictionary is not a function: its values are not operands. Its
      // `has()` tests whether a KEY is present (`DictionaryInterface`), not
      // whether a symbol occurs in it, so its values are walked.
      if (isDictionary(e)) {
        for (const value of e.values) pending.push(value);
        continue;
      }
      if (!isFunction(e)) {
        if (writtenCounts && e.has(v)) return true;
        continue;
      }
      if (writtenCounts && e.operator === v) return true;
      calls.push({ name: e.operator, nargs: e.nops, call: e });
      // A store-backed list has only number operands, which never depend on
      // `v`, so it is not walked (and its elements are not boxed).
      if (e._numericStore !== undefined) continue;
      // A function literal with a parameter named `v` (`x ↦ x` in
      // `Length([x ↦ x])`) binds each `v` that it holds: the literal is a
      // function, the same function for every value of `v`.
      if (
        e.operator === 'Function' &&
        e.ops.slice(1).some((p) => functionLiteralParameterName(p) === v)
      )
        continue;
      for (const op of e.ops) pending.push(op);
    }
    return calls.some(({ name, nargs, fn, call }) =>
      follow(name, nargs, fn, call)
    );
  };

  return walk(expr, !calledOnly);
}

/**
 * Whether a bound of a big operator that depends on `v` is constant between
 * its jumps: its derivative in `v` is 0. The derivative of a step function
 * is 0 away from its jumps (`D(⌊x⌋)` is `0`), so `⌊x⌋`, `⌈x/2⌉`,
 * `round(2x)` and `x − (x mod 1)` qualify, and `x` or `x/2` do not. Only
 * a step that the derivative reduces to 0 qualifies: `Floor`, `Ceil`,
 * `Round`, `Truncate` and `Sign` of the variable; a step whose derivative
 * stays symbolic (`Heaviside`, `If(1 < x, 3, 5)`) does not, and the sum
 * keeps its `D`. The
 * derivative is computed with no trace: it is a test, not a step of the
 * result. A bound that is not pure does not qualify: a call of a function
 * whose body draws a random number has a derivative of 0 because the body
 * does not mention `v`, but its value changes from one evaluation to the
 * next.
 */
function isStepBound(bound: Expression, v: string, depth: number): boolean {
  if (!bound.isPure) return false;
  const d = differentiate(bound, v, depth + 1);
  return d !== undefined && d.isValid && d.isSame(0);
}

/**
 * The derivative of a `Sum` or a `Product` with respect to `v`.
 *
 * The derivative is computed only when every indexing set is a `Limits`
 * clause (or, for a `Sum`, an `Element` clause) whose bounds, collection and
 * condition do not depend on `v`, also through a call of a user function
 * whose body reads `v` (`dependsOnVariable()`). A bound that depends on `v` changes the set
 * of terms with `v`, and a clause with one `Nothing` (absent) bound gives no
 * definite set of terms: the derivative then stays unevaluated
 * (`undefined`). A `Limits` clause with no bounds at all runs over
 * `1..+∞`, as an explicit infinite range does.
 *
 * One exception, for a `Sum`: a `Limits` bound that depends on `v` only
 * through a step (`⌊x⌋`, `⌈x⌉`, `round(2x)`), so that its derivative is 0
 * (`isStepBound()`). Between two jumps of the bound the set of terms is
 * fixed, and the derivative there is the sum of the derivatives of the
 * terms, with the same bounds: `d/dx Σ_{i=1}^{⌊x⌋} cos(i x)` is
 * `Σ_{i=1}^{⌊x⌋} −i sin(i x)`. At a jump the sum is not continuous and has
 * no derivative; the result there is the value of that sum, as `D(⌊x⌋)` is
 * `0` at an integer (Tycho row 420).
 *
 * When `v` is the index of one of the indexing sets, every `v` in the body is
 * that index, not the variable of differentiation. The operator is then a
 * constant in `v`, and its derivative is 0. The same is true when the body
 * does not depend on `v`: it does not mention `v`, and it calls no user
 * function whose body reads `v`.
 *
 * `Sum`: the sum rule applied term by term,
 *
 *     d/dv Σ_k f(k, v) = Σ_k d/dv f(k, v)
 *
 * with the same indexing sets. For a finite range this is the sum rule. For
 * an infinite range it is the formal term-by-term derivative, which is the
 * value of the derivative where the series of derivatives converges
 * uniformly (a power series inside its radius of convergence, for example).
 * The new sum is built with `ce.function('Sum', …)` on the scope of the
 * original sum, where the index in the new body is already bound. The index
 * symbol is never made with `ce.symbol()`.
 *
 * `Product`: the product is expanded into its factors, and the product rule
 * is applied to them. This is done only when every bound is an integer
 * literal no larger in magnitude than 2^53 − 1 (a safe integer) and the
 * total number of factors is at most
 * `MAX_EXPANDED_PRODUCT_FACTORS`. Other products stay unevaluated. Two other
 * forms were not used:
 * - The logarithmic derivative, (∏f)·Σ(f′/f), divides by each factor, so it
 *   is not defined when a factor is 0 at the point.
 * - The form Σ_j f′_j·∏_{k<j} f_k·∏_{k>j} f_k is correct for a symbolic
 *   range, but it needs a new index for the outer sum and bounds that depend
 *   on it, and for an infinite range it has convergence conditions that the
 *   engine cannot check.
 * The expansion substitutes each index value into the body by name. When a
 * binder inside the body binds a name of an index (or a name that a bound
 * mentions), that substitution could capture it, so the derivative stays
 * unevaluated.
 */
function differentiateBigOp(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined {
  const ce = expr.engine;
  const isSum = expr.operator === 'Sum';
  const [body, ...sets] = expr.ops;
  // A big operator without an indexing set is the reduction of a collection
  // (`Sum([1, 2, 3])`): it is not a function of a term. Its derivative is 0
  // when the collection does not depend on `v`, else that of its closed form
  // when it has one (`Sum([x², x])` is `x² + x`).
  if (body === undefined) return undefined;
  if (sets.length === 0) {
    const zero = dependsOnVariable(body, v)
      ? undefined
      : zeroOfConstantReduction(expr);
    if (zero !== undefined) {
      recordD(trace, expr, v, 'derivative.zero', () => zero);
      return zero;
    }
    return differentiateClosedForm(expr, v, depth, trace) ?? undefined;
  }

  const indexes: string[] = [];
  for (const set of sets) {
    let index: Expression | undefined;
    let others: ReadonlyArray<Expression>;
    if (isFunction(set, 'Limits') && set.nops === 3) {
      index = set.op1;
      others = [set.op2, set.op3];
    } else if (isSum && isFunction(set, 'Element') && set.nops >= 2) {
      index = set.op1;
      others = set.ops.slice(1);
    } else return undefined;
    if (!isSymbol(index) || index.symbol === 'Nothing') return undefined;
    // A `Limits` clause with no bounds (`\sum_k x^k`) runs over `k = 1..+∞`
    // (`withDefaultBigOpBounds()` in `library/utils.ts`), so it is
    // differentiated as `\sum_{k=1}^{\infty} x^k` is. A clause with one
    // bound only is absent on one side: the sum or product then has no
    // definite set of terms, so its derivative stays unevaluated.
    const noBounds =
      isFunction(set, 'Limits') &&
      isSymbol(set.op2, 'Nothing') &&
      isSymbol(set.op3, 'Nothing');
    // A bound of a `Sum` that depends on `v` but is constant between its
    // jumps (`⌊x⌋`): see `isStepBound()`.
    const fixedBound = (x: Expression): boolean =>
      !dependsOnVariable(x, v) ||
      (isSum && isFunction(set, 'Limits') && isStepBound(x, v, depth));
    if (
      !noBounds &&
      others.some((x) => isSymbol(x, 'Nothing') || !fixedBound(x))
    )
      return undefined;
    indexes.push(index.symbol);
  }

  // The body of a user function that the body of the sum calls can read a
  // free symbol with the name of an index: with `g := a ↦ a·k·x`, the `k`
  // of `Σ_k g(k)` is the index, and the `k` of the body of `g` is the
  // global. The derivative expands that body into the term, where the two
  // have the same name, and the symbol of the body has no definition when
  // `g` was made before `k` had one, so `renameCapturedIndexes()` cannot
  // tell it from the index. Such an index is renamed first, and the renamed
  // sum is differentiated. This applies also to an index named `v`: with
  // `g := a ↦ a·x²`, `Σ_{x=1}^{2} g(x)` is `3x²`, not a constant in `x`.
  // A called function that is not pure is not followed, and is taken to read
  // every name (`callsOpaqueFunction()`): every index is then renamed first.
  const opaque = callsOpaqueFunction(body);
  const read = new Set(
    indexes.filter(
      (index) =>
        !isRenamedIndex(expr, index) &&
        (opaque || dependsOnVariable(body, index, true))
    )
  );
  if (read.size > 0) {
    const renamed = renameIndexes(expr, read, v);
    if (renamed === null) return undefined;
    const mark = trace?.length ?? 0;
    recordD(trace, expr, v, 'derivative.rewrite', () =>
      dPlaceholder(renamed, v)
    );
    const d = differentiate(renamed, v, depth + 1, trace);
    if (d === undefined || !d.isValid) {
      if (trace) trace.length = mark;
      return undefined;
    }
    return d;
  }

  if (indexes.includes(v) || !dependsOnVariable(body, v)) {
    recordD(trace, expr, v, 'derivative.zero', () => ce.Zero);
    return ce.Zero;
  }

  if (isSum) {
    const infinite = sets.some(isInfiniteIndexingSet);
    // Over an infinite range, a sum with a closed form is differentiated
    // through it: `Σ_{k≥1} x^k/k!` is `e^x − 1`, whose derivative is `e^x`.
    // The closed form holds on an open set (`|x| < 1` for `Σ_{k≥1} x^k`,
    // kept as the condition of a restriction `If(c, …)`), so its derivative is the
    // derivative of the sum there.
    // The rewrite of the sum to its closed form is recorded as a step, so
    // `explain('D')` shows it before the steps of its derivative. If the
    // closed form cannot be differentiated, the steps recorded for it are
    // removed and the term-by-term derivative is tried.
    if (infinite) {
      const closed = expr.evaluate();
      if (!containsOperator(closed, 'Sum')) {
        const mark = trace?.length ?? 0;
        const restriction = restrictionParts(closed);
        if (restriction !== undefined) {
          const { value, condition } = restriction;
          recordD(trace, expr, v, 'derivative.rewrite', () =>
            ce._fn('If', [condition, dPlaceholder(value, v)])
          );
          const d = differentiate(value, v, depth + 1, trace);
          if (d !== undefined && d.isValid)
            return ce.function('If', [condition, d]);
        } else {
          recordD(trace, expr, v, 'derivative.rewrite', () =>
            dPlaceholder(closed, v)
          );
          const d = differentiate(closed, v, depth + 1, trace);
          if (d !== undefined && d.isValid) return d;
        }
        if (trace) trace.length = mark;
      }
    }
    // The template keeps the scope of the original sum, so the index in
    // `D(body, v)` is the same binding as in `body`: `explainD()` finds the
    // later steps' nodes in it with `isSame()`, which compares bindings.
    const mark = trace?.length ?? 0;
    recordD(trace, expr, v, 'derivative.term-by-term', () =>
      ce._fn('Sum', [dPlaceholder(body, v), ...sets], {
        scope: expr.localScope,
      })
    );
    const dBody = differentiate(body, v, depth + 1, trace);
    if (dBody === undefined || !dBody.isValid) return undefined;
    // The derivative of a call of a user function is the derivative of the
    // body of that function, and that body can read a symbol with the name
    // of an index: with `k := 2` and `g := a ↦ a·k·x`, the derivative of
    // the term `g(k)` is `k·k`, where the first `k` is the index and the
    // second is the global `k`. A sum built on this term binds both by name,
    // and gave `Σ k² = 55` instead of `Σ 2k = 30`. When this occurs, the
    // index is renamed to a fresh name and the renamed sum is
    // differentiated. The steps recorded for the first attempt are removed.
    const renamed = renameCapturedIndexes(expr, dBody, indexes, v);
    if (renamed !== undefined) {
      if (trace) trace.length = mark;
      if (renamed === null) return undefined;
      recordD(trace, expr, v, 'derivative.rewrite', () =>
        dPlaceholder(renamed, v)
      );
      const d = differentiate(renamed, v, depth + 1, trace);
      if (d === undefined || !d.isValid) {
        if (trace) trace.length = mark;
        return undefined;
      }
      return d;
    }
    // The index in `dBody` and in `sets` is bound in the scope of the
    // original sum, so the new sum is built on that scope. A new scope would
    // have a different parent, and an index named like a library constant
    // (`i`, `e`) could then resolve to the constant (docs/SCOPING-MODEL.md,
    // "Rebuilding a scoped node").
    const dSum = ce.function('Sum', [dBody, ...sets], {
      scope: expr.localScope,
    });
    // Over an infinite range, the series of derivatives can diverge where
    // the series converges: `Σ_{k≥1} sin(kx)/k` converges, but
    // `Σ_{k≥1} cos(kx)` does not, and the derivative is −1/2 on (0, 2π).
    // The engine cannot check uniform convergence, so the term-by-term
    // derivative is kept only when the series of derivatives evaluates to
    // a closed form (`Σ_{k≥1} k·x^(k−1)` is `1/(1 − x)²` for |x| < 1).
    // Otherwise the derivative stays unevaluated.
    if (infinite) {
      const value = dSum.evaluate();
      if (containsOperator(value, 'Sum')) return undefined;
      return value;
    }
    return dSum;
  }

  // Product: expand a small finite range into its factors.
  const ranges: [string, number, number][] = [];
  let count = 1;
  for (const [i, set] of sets.entries()) {
    // Every set is a `Limits` clause here: `Element` is accepted only for a
    // `Sum`.
    if (!isFunction(set)) return undefined;
    const [lower, upper] = [set.op2, set.op3];
    if (
      !isNumber(lower) ||
      !isNumber(upper) ||
      lower.isInteger !== true ||
      upper.isInteger !== true
    )
      return undefined;
    const lo = lower.re;
    const hi = upper.re;
    // Above 2^53 a machine number cannot hold every integer: `n++` would not
    // change `n`, and the loop below would never end.
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi))
      return undefined;
    count *= Math.max(0, hi - lo + 1);
    if (count > MAX_EXPANDED_PRODUCT_FACTORS) return undefined;
    ranges.push([indexes[i], lo, hi]);
  }
  const binders = collectBinderNames(body);
  if (indexes.some((index) => binders.has(index))) return undefined;

  // Every combination of index values, the first indexing set varying
  // slowest. The maps have no prototype: `subs()` reads `map[name]`, and with
  // a plain object a symbol named `constructor` or `toString` in the body
  // would read an inherited property.
  let substitutions: Record<string, Expression>[] = [Object.create(null)];
  for (const [index, lo, hi] of ranges) {
    const next: Record<string, Expression>[] = [];
    for (const s of substitutions)
      for (let n = lo; n <= hi; n++) {
        const m: Record<string, Expression> = Object.assign(
          Object.create(null),
          s
        );
        m[index] = ce.number(n);
        next.push(m);
      }
    substitutions = next;
  }
  const factors = substitutions.map((s) => body.subs(s));
  // An empty range: the product is 1.
  if (factors.length === 0) return ce.Zero;
  const expanded =
    factors.length === 1
      ? factors[0]
      : libraryFunction(ce, 'Multiply', factors);
  recordD(trace, expr, v, 'derivative.rewrite', () =>
    dPlaceholder(expanded, v)
  );
  return differentiate(expanded, v, depth + 1, trace);
}

/**
 * The sum `expr` with each index that `dBody` captures renamed to a fresh
 * name, or `undefined` when `dBody` captures no index.
 *
 * `dBody` is the derivative of the body of `expr`. It captures the index `k`
 * when it holds a free symbol `k` that is not bound to the index: a symbol
 * of the body of a called user function, such as the global `k` in
 * `g := a ↦ a·k·x`. A sum built on `dBody` binds such a symbol to the index
 * by name. In the renamed sum, `Σ_{k_1=1}^{5} g(k_1)`, the body of `g` has
 * the global `k` and the index `k_1`, which are different names.
 *
 * The fresh name is not a name of `expr` or of `dBody`, and it is not the
 * differentiation variable `v`, so the derivative of the renamed sum does not
 * capture it. `v` is reserved separately: it can occur only in the body of a
 * called function and be removed by the differentiation, and an index named
 * `v` makes the derivative 0. Another name of a called body that is not in
 * `dBody` is a term that does not depend on `v`: it is removed again from
 * the derivative of the renamed sum, so it cannot be captured.
 *
 * Only the occurrences of the index are renamed, on the boxed operands, and
 * the renamed sum is built from them: every other symbol keeps its binding.
 * A symbol with the name of the index of an enclosing sum stays bound to
 * that index (a sum boxed again from MathJSON bound it by name in the
 * ambient scope, as a global or, for `i`, as the imaginary unit).
 *
 * Returns `null` when `dBody` captures an index that this function made: the
 * renamed sum is not renamed a second time, and the derivative stays
 * unevaluated.
 */
function renameCapturedIndexes(
  expr: Expression & FunctionInterface,
  dBody: Expression,
  indexes: ReadonlyArray<string>,
  v: string
): Expression | null | undefined {
  const bindings = boundVariableBindings(expr);
  if (bindings === undefined) return undefined;
  const captured = new Set<string>();
  rewriteWithBinders(dBody, (s, shadowed) => {
    if (!indexes.includes(s.symbol) || shadowed?.has(s.symbol)) return s;
    // An occurrence with no definition is the index: the parser leaves the
    // symbols of a binder unbound until it is canonicalized.
    const index = bindings.get(s.symbol);
    const def = s.valueDefinition;
    if (index && def !== undefined && !sameBindingDef(def, index))
      captured.add(s.symbol);
    return s;
  });
  if (captured.size === 0) return undefined;
  return renameIndexes(expr, captured, v, dBody);
}

/**
 * Whether `name` is an index that `renameIndexes()` made for the sum or
 * product `expr`.
 */
function isRenamedIndex(expr: Expression, name: string): boolean {
  const madeHere = expr.localScope && RENAMED_INDEXES.get(expr.localScope);
  return madeHere?.has(name) === true;
}

/**
 * The sum or product `expr` with each index in `names` renamed to a fresh
 * name (see `renameCapturedIndexes()`), or `null` when an index of `names`
 * is one that this function made, or when an index cannot be renamed.
 *
 * The fresh name is not a name of `expr` or of `other` (the derivative of the
 * body, when it is known), it is not a name that the body of a function
 * called in `expr` reads, and it is not the differentiation variable `v`.
 */
function renameIndexes(
  expr: Expression & FunctionInterface,
  names: ReadonlySet<string>,
  v: string,
  other?: Expression
): Expression | null {
  const ce = expr.engine;
  const bindings = boundVariableBindings(expr);
  if (bindings === undefined) return null;
  if ([...names].some((name) => isRenamedIndex(expr, name))) return null;

  const used = new Set<string>([
    v,
    ...expr.symbols,
    ...(other?.symbols ?? []),
    ...collectBinderNames(expr),
    ...(other ? collectBinderNames(other) : []),
  ]);
  // The scope of the renamed sum has the parent of the scope of `expr`, so
  // the names that `expr` reads from enclosing binders resolve as they did.
  // Each fresh index is declared in it with the type of the index it
  // replaces, before the occurrences are renamed: the new occurrences are
  // the bindings of this scope, and the sum built on it keeps them.
  const scope: Scope = {
    parent: expr.localScope?.parent ?? ce.context.lexicalScope,
    bindings: new Map(),
  };
  const fresh = new Map<string, Expression>();
  const freshNames = new Set<string>();
  const opaque = callsOpaqueFunction(expr);
  for (const name of names) {
    // A name that the body of a called function reads is not free either:
    // the index would capture it when the body is expanded. A function that
    // is not pure is taken to read every name, so it is not asked: this is
    // the test of the names of `other` only.
    let i = 1;
    while (
      used.has(`${name}_${i}`) ||
      (!opaque && dependsOnVariable(expr, `${name}_${i}`, true))
    )
      i += 1;
    const id = `${name}_${i}`;
    used.add(id);
    freshNames.add(id);
    const index = bindings.get(name);
    ce._inScope(scope, () =>
      ce.declare(id, {
        type: index?.type ?? 'unknown',
        inferred: index?.inferredType ?? true,
      })
    );
    const symbol = ce._bindingSymbol(id, scope);
    if (symbol === undefined) return null;
    fresh.set(name, symbol);
  }
  RENAMED_INDEXES.set(scope, freshNames);
  // Rename the occurrences of the indexes that are in scope in the operand
  // `i` of the sum: in the body, every index; in an indexing set, its own
  // index and the indexes of the sets before it. A nested binder with the
  // same name keeps its own variable, and a symbol with the name of an index
  // but another binding (the global `k`) keeps its name.
  const rename = (e: Expression, i: number): Expression => {
    const inScope = new Set(
      boundVariableNamesInOperand(expr, i).filter((n) => fresh.has(n))
    );
    if (inScope.size === 0) return e;
    return rewriteWithBinders(e, (s, shadowed) => {
      if (!inScope.has(s.symbol) || shadowed?.has(s.symbol)) return s;
      const def = s.valueDefinition;
      if (
        def !== undefined &&
        !sameBindingDef(def, bindings.get(s.symbol) ?? undefined)
      )
        return s;
      return fresh.get(s.symbol)!;
    });
  };
  return ce.function(
    expr.operator,
    expr.ops.map((op, i) => rename(op, i)),
    { scope }
  );
}

/**
 * The scopes of the sums that `renameCapturedIndexes()` made, with the fresh
 * names of their indexes. A capture of one of these names is not repaired a
 * second time.
 */
const RENAMED_INDEXES = new WeakMap<Scope, ReadonlySet<string>>();

/**
 * Whether `expr` calls a function that `dependsOnVariable()` does not follow
 * (a function that is not pure), so that it answers `true` for every name.
 * The test asks about a name that no expression holds.
 */
function callsOpaqueFunction(expr: Expression): boolean {
  return dependsOnVariable(expr, '\u0000no-such-name', true);
}

/**
 * The derivative of an `Integrate` with respect to `v`.
 *
 * The integral is `Integrate(Function(body, x₁, …), Limits(x₁, a₁, b₁), …)`.
 * It is definite, with a lower and an upper bound in each `Limits` clause, or
 * indefinite, with the bounds `Nothing` in each clause. Any other form (a
 * clause with one bound only, a mix of definite and indefinite clauses, an
 * integrand that is not a function literal) stays unevaluated (`undefined`).
 *
 * The derivative of an indefinite integral `∫ f(x) dx` with respect to its
 * variable `x` is `f(x)` (the fundamental theorem of calculus). With respect
 * to another variable, the rules below apply, with no bounds: the closed
 * form, then the derivative under the integral sign. The result is correct
 * up to a constant of integration, which an antiderivative leaves open.
 *
 * When neither the body nor a bound depends on `v`, the derivative is 0, with
 * the shape of the value of the integral. Each `v` written in the body is an
 * integration variable when `v` is one of them, and so is a `v` that the body
 * of a called user function reads (`docs/SCOPING-MODEL.md`, "The variable of
 * a formula"). The test counts such a read as a dependence on `v`: the rules
 * below then find the value (with `g := a ↦ a·x`, `∫_0^1 g(x) dx` is `1/3`,
 * whose derivative is 0).
 *
 * Otherwise, two methods are tried, in this order:
 *
 * 1. The closed form. When the integral evaluates to an expression with no
 *    `Integrate` and no infinite or `NaN` number, that expression is
 *    differentiated: `∫_0^1 x^y dx` is `1/(y + 1)`, whose derivative is
 *    `−1/(y + 1)²`. A closed form that holds on a set only, kept as the
 *    condition of a restriction `If(c, …)`, keeps that condition.
 *
 * 2. The Leibniz rule, when every bound is finite:
 *
 *        d/dv ∫_a^b f(x, v) dx
 *          = ∫_a^b ∂f/∂v dx + f(b, v)·b′ − f(a, v)·a′
 *
 *    The terms of the bounds are used for one `Limits` clause only. An
 *    integral over several variables is differentiated under the integral
 *    sign only when no bound depends on `v`. The rule is not used when a
 *    user function called in the body reads a name of an integration
 *    variable: the derivative stays unevaluated when the closed form gives
 *    no value.
 *
 * The derivative under the integral sign is correct when the body and its
 * derivative in `v` are continuous on the whole range. Two kinds of body do
 * not have that derivative:
 * - A step. The derivative rules give a step the derivative it has between
 *   its jumps (`D(⌊x⌋)` is `0`): for 0 < y < 1, `∫_0^2 ⌊x + y⌋ dx` is
 *   `∫_y^{2+y} ⌊t⌋ dt`, whose derivative in `y` is `⌊2 + y⌋ − ⌊y⌋ = 2`, and
 *   not `∫_0^2 0 dx = 0`.
 * - A singularity that moves with `v` inside the range: `∫_0^2 ln|x − y| dx`
 *   has the derivative `ln|y| − ln|2 − y|`, but `∫_0^2 −sign(x − y)/|x − y| dx`
 *   diverges.
 * So the rule is used only when each part of the body that depends on `v`
 * or on an integration variable is accepted by `isContinuousInVariable()`.
 *
 * Over an infinite range, the integral of the derivative can diverge where
 * the integral converges (`∫_0^∞ sin(xy)/x dx` is `π/2` for `y > 0`, but
 * `∫_0^∞ cos(xy) dx` has no value), and the engine cannot check the
 * convergence. Such an integral with no closed form stays unevaluated.
 */
function differentiateIntegral(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined {
  const ce = expr.engine;
  const [fn, ...sets] = expr.ops;
  if (!isFunction(fn, 'Function') || sets.length === 0) return undefined;

  const variables: string[] = [];
  const bounds: Expression[] = [];
  // A `Limits` clause with two bounds that are `Nothing` is indefinite. An
  // integral is either indefinite in every clause or definite in every
  // clause; a mix stays unevaluated.
  const isIndefinite = (set: Expression) =>
    isFunction(set, 'Limits') &&
    isSymbol(set.op2, 'Nothing') &&
    isSymbol(set.op3, 'Nothing');
  const indefinite = isIndefinite(sets[0]);
  for (const set of sets) {
    if (!isFunction(set, 'Limits') || set.nops !== 3 || !isSymbol(set.op1))
      return undefined;
    if (isIndefinite(set) !== indefinite) return undefined;
    if (indefinite) {
      variables.push(set.op1.symbol);
      continue;
    }
    // A bound that is `Nothing` is absent, and the other is not.
    if (isSymbol(set.op2, 'Nothing') || isSymbol(set.op3, 'Nothing'))
      return undefined;
    // A bound that is a list gives a list of integrals, whose shape the
    // rules below do not keep. A bound whose type is not known yet (the
    // variable of the enclosing `D`) is a number.
    const scalar = (b: Expression) =>
      b.type.isUnknown || isSubtype(b.type.type, 'number');
    if (!scalar(set.op2) || !scalar(set.op3)) return undefined;
    variables.push(set.op1.symbol);
    bounds.push(set.op2, set.op3);
  }
  // Each parameter of the integrand is the variable of one `Limits` clause.
  const params = fn.ops.slice(1).map((p) => functionLiteralParameterName(p));
  if (
    params.length !== variables.length ||
    new Set(variables).size !== variables.length ||
    variables.some((x) => !params.includes(x))
  )
    return undefined;

  const body = fn.op1;
  // `dependsOnVariable()` does not walk into a function literal with a
  // parameter named like the variable, so it does not see a call in that
  // literal of a user function that reads the outer variable. An integrand
  // with a nested function literal is not differentiated when this can
  // matter: when `v` is an integration variable (below), and under the
  // integral sign (in the Leibniz rule).
  const nestedLiteral = containsOperator(body, 'Function');
  if (nestedLiteral && variables.includes(v)) return undefined;

  // The fundamental theorem of calculus: the derivative of `∫ f(x) dx` with
  // respect to `x` is `f(x)`. The integrand is lifted out of its function
  // literal and bound in the scope of the caller (`liftIntegrand()`), as the
  // antiderivative is, so that its `x` is the variable of the derivative.
  // The derivative of an iterated indefinite integral with respect to one of
  // its variables stays unevaluated.
  //
  // No rule is used for an indefinite integral when a user function called
  // in the body reads a name of an integration variable (`∫ g(x) dx` with
  // `g := a ↦ a·x`): the derivative stays unevaluated.
  if (indefinite && variables.some((x) => dependsOnVariable(body, x, true)))
    return undefined;
  if (indefinite && variables.includes(v)) {
    if (sets.length !== 1) return undefined;
    const integrand = liftIntegrand(fn);
    if (integrand === fn) return undefined;
    recordD(trace, expr, v, 'derivative.fundamental-theorem', () => integrand);
    return integrand;
  }

  const boundsVary = bounds.some((b) => dependsOnVariable(b, v));
  const bodyVaries = dependsOnVariable(body, v, variables.includes(v));
  if (!boundsVary && !bodyVaries) {
    // The integral of a list is a list: its derivative is a list of zeros.
    // When the length of the list is not known, the shape of the zero is
    // not known, and the derivative stays unevaluated.
    const zero = withZeroOfShape(expr, ce.Zero, v);
    if (zero.isSame(0) && !isSubtype(expr.type.type, 'number'))
      return undefined;
    recordD(trace, expr, v, 'derivative.zero', () => zero);
    return zero;
  }

  // 1. The closed form. The rewrite is recorded as a step, so
  // `explain('D')` shows it before the steps of its derivative. If the
  // closed form cannot be differentiated, the steps recorded for it are
  // removed and the Leibniz rule is tried.
  // The closed form depends on the state of the engine (an assigned
  // coefficient is replaced by its value), so the symbols it read are added
  // to the dependencies of the request of `derivative()` that runs now, if
  // any (`noteStateReads()`).
  const closed = expr.evaluate();
  noteStateReads(symbolDependencies(expr, closed));
  if (
    closed.isValid &&
    !containsOperator(closed, 'Integrate') &&
    !hasNonFiniteNumber(closed)
  ) {
    const mark = trace?.length ?? 0;
    const restriction = restrictionParts(closed);
    if (restriction !== undefined) {
      const { value, condition } = restriction;
      recordD(trace, expr, v, 'derivative.rewrite', () =>
        ce._fn('If', [condition, dPlaceholder(value, v)])
      );
      const d = differentiate(value, v, depth + 1, trace);
      if (d !== undefined && d.isValid)
        return ce.function('If', [condition, d]);
    } else {
      recordD(trace, expr, v, 'derivative.rewrite', () =>
        dPlaceholder(closed, v)
      );
      const d = differentiate(closed, v, depth + 1, trace);
      if (d !== undefined && d.isValid) return d;
    }
    if (trace) trace.length = mark;
  }

  // 2. The Leibniz rule.
  if (bounds.some((b) => b.isInfinity === true)) return undefined;
  if (boundsVary && sets.length !== 1) return undefined;
  if (nestedLiteral) return undefined;
  if (variables.some((x) => dependsOnVariable(body, x, true))) return undefined;
  if (bodyVaries && !isContinuousInVariable(body, v, variables))
    return undefined;

  // The value of the body at a bound replaces the integration variable by
  // the bound, by name. A binder in the body with the name of the variable,
  // or with a name that the bound reads, would capture the replacement.
  const x = variables[0];
  let value: Expression | undefined;
  if (boundsVary) {
    value = isFunction(body, 'Block') ? blockValue(ce, body) : body;
    if (value === undefined) return undefined;
    const binders = collectBinderNames(value);
    if (
      binders.has(x) ||
      bounds.some((b) => b.symbols.some((s) => binders.has(s)))
    )
      return undefined;
  }
  const valueAt = (bound: Expression): Expression => {
    const map: Record<string, Expression> = Object.create(null);
    map[x] = bound;
    return substituteParameters(ce, value!, map);
  };

  const mark = trace?.length ?? 0;
  const [lower, upper] = [bounds[0], bounds[1]];
  // The template keeps the scope of the original integral, so the
  // integration variable in `D(body, v)` is the same binding as in `body`:
  // `explainD()` finds the nodes of the later steps in it with `isSame()`,
  // which compares bindings. The function literal gets that scope too:
  // `explainD()` rebuilds a node with no scope with `ce.function()`, which
  // binds the parameter of a function literal again. An indefinite integral
  // has no bounds, and its step has a label with no terms for the bounds.
  const ruleId = indefinite
    ? 'derivative.under-integral-sign'
    : 'derivative.leibniz-rule';
  recordD(trace, expr, v, ruleId, () => {
    const terms: Expression[] = [];
    const scope = expr.localScope;
    if (bodyVaries)
      terms.push(
        ce._fn(
          'Integrate',
          [
            ce._fn('Function', [dPlaceholder(body, v), ...fn.ops.slice(1)], {
              scope,
            }),
            ...sets,
          ],
          { scope }
        )
      );
    if (boundsVary) {
      if (dependsOnVariable(upper, v))
        terms.push(
          libraryFn(ce, 'Multiply', [valueAt(upper), dPlaceholder(upper, v)])
        );
      if (dependsOnVariable(lower, v))
        terms.push(
          libraryFn(ce, 'Negate', [
            libraryFn(ce, 'Multiply', [valueAt(lower), dPlaceholder(lower, v)]),
          ])
        );
    }
    return terms.length === 1 ? terms[0] : libraryFn(ce, 'Add', terms);
  });

  const fail = (): undefined => {
    if (trace) trace.length = mark;
    return undefined;
  };
  const terms: Expression[] = [];
  if (bodyVaries) {
    const dBody = differentiate(body, v, depth + 1, trace);
    if (dBody === undefined || !dBody.isValid) return fail();
    // The integration variables in `dBody` and in `sets` are bound in the
    // scope of the original integral, so the new integral is built on that
    // scope, as the term-by-term derivative of a `Sum` is.
    terms.push(
      ce.function(
        'Integrate',
        [ce.function('Function', [dBody, ...fn.ops.slice(1)]), ...sets],
        { scope: expr.localScope }
      )
    );
  }
  if (boundsVary) {
    for (const [bound, sign] of [
      [upper, 1],
      [lower, -1],
    ] as const) {
      if (!dependsOnVariable(bound, v)) continue;
      const dBound = differentiate(bound, v, depth + 1, trace);
      if (dBound === undefined || !dBound.isValid) return fail();
      const term = libraryFunction(ce, 'Multiply', [valueAt(bound), dBound]);
      terms.push(sign > 0 ? term : libraryFunction(ce, 'Negate', [term]));
    }
  }
  if (terms.length === 0) return ce.Zero;
  return terms.length === 1 ? terms[0] : libraryFunction(ce, 'Add', terms);
}

/** Whether `expr` has a number literal that is infinite or `NaN`. */
function hasNonFiniteNumber(expr: Expression): boolean {
  if (isNumber(expr)) return expr.isNaN === true || expr.isInfinity === true;
  if (!isFunction(expr)) return false;
  return expr.ops.some((x) => hasNonFiniteNumber(x));
}

/**
 * The operators that are defined and continuous for every real or complex
 * operand (entire functions), with a derivative that is continuous too.
 * `Abs` is included: it is continuous, and its derivative `Sign` jumps but
 * is bounded, so the integral of `|x − y|` has the derivative that the rule
 * gives. `Arctan` and `Arsinh` are not included: they are continuous for a
 * real operand, but they have singularities at the complex operands `±i`.
 */
const EVERYWHERE_CONTINUOUS_OPERATORS: ReadonlySet<string> = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Square',
  'Exp',
  'Sin',
  'Cos',
  'Sinh',
  'Cosh',
  'Erf',
  'Erfc',
  'Erfi',
  'Abs',
]);

/**
 * The operators that are continuous where they are defined, and whose
 * derivative the derivative rules give exactly: arithmetic and the entries
 * of `DERIVATIVES_TABLE` that are not steps. They can have a pole or a
 * singularity (`1/u`, `ln(u)`, `tan(u)`).
 */
const CONTINUOUS_OPERATORS: ReadonlySet<string> = new Set([
  'Divide',
  'Power',
  'Sqrt',
  'Root',
  ...Object.keys(DERIVATIVES_TABLE).filter(
    (op) => !['Floor', 'Ceil', 'Round', 'Truncate', 'Sign'].includes(op)
  ),
]);

/**
 * Whether the integrand `body` can be differentiated with respect to `v`
 * under the integral sign. Each part of `body` that depends on `v` or on an
 * integration variable (one of `variables`) must be one of these:
 * - a `Block` of one expression;
 * - an operator of `EVERYWHERE_CONTINUOUS_OPERATORS`, or a power whose
 *   exponent is a nonnegative integer or whose base is a positive number
 *   (`e^u`);
 * - an operator of `CONTINUOUS_OPERATORS` whose operands do not depend on an
 *   integration variable. Its singularities are then at values of `v`, not
 *   at points inside the range: `ln|x − y|` is refused, `ln(y)·x` is
 *   accepted;
 * - an application of a function with no definition (`f(x, v)`), whose
 *   partial derivatives stay symbolic.
 *
 * A part that depends on an integration variable only is tested too: a pole
 * in the integration variable next to a factor in `v` can make the
 * derivative under the integral sign wrong. With
 * `f = y³·e^(−y²/x)/x²` on `0 ≤ x ≤ 1`, the integral is `y·e^(−y²)`, whose
 * derivative at `y = 0` is 1, but the integral of `∂f/∂y` at `y = 0` is 0.
 *
 * Any other operator is refused, also when it is continuous: a step
 * (`Floor`, `Heaviside`, `Mod`), a choice by a condition (`If`, `Which`),
 * a user function, whose body can hold a step, a user definition with the
 * name of a library operator (`Sinh(t) := ⌊t⌋`), and any library operator
 * not in the lists. The lists are short so that a refusal is the result for
 * an operator that is not known to be continuous.
 */
function isContinuousInVariable(
  body: Expression,
  v: string,
  variables: ReadonlyArray<string>
): boolean {
  if (!isFunction(body)) return true;
  if (
    !dependsOnVariable(body, v) &&
    !variables.some((x) => dependsOnVariable(body, x))
  )
    return true;
  const ok = (): boolean =>
    body.ops.every((x) => isContinuousInVariable(x, v, variables));
  if (body.operator === 'Block') return body.nops === 1 && ok();
  const ce = body.engine;
  const opSym = withCallableBinding(body, () => ce.symbol(body.operator));
  if (isEngineAuthoredDefinition(opSym, { calculus: true })) {
    if (EVERYWHERE_CONTINUOUS_OPERATORS.has(body.operator)) return ok();
    if (body.operator === 'Power') {
      const [base, exponent] = [body.op1, body.op2];
      if (
        (isNumber(exponent) &&
          exponent.isInteger === true &&
          exponent.isNonNegative === true) ||
        isLibraryConstant(base, 'ExponentialE') ||
        (isNumber(base) && base.isPositive === true)
      )
        return ok();
    }
    if (CONTINUOUS_OPERATORS.has(body.operator))
      return !variables.some((x) => dependsOnVariable(body, x)) && ok();
    return false;
  }
  // The binding that the symbol reads: its own, or for a free name
  // (`binding-unit.ts`) the definition that its name resolves to now.
  const read = readBinding(opSym);
  if (
    !isEngineAuthoredDefinition(opSym, { calculus: true }) &&
    (read === undefined || ('value' in read && read.value.value === undefined))
  )
    return ok();
  return false;
}

/**
 * The derivative of an application of an operator with no entry in the
 * derivative table: an operator the user defined, or an unknown function.
 *
 * A user function is resolved by applying it to wildcards and evaluating; when
 * that gives its body, the body is differentiated. Otherwise the derivative
 * stays symbolic and the multivariate chain rule is applied.
 */
function differentiateUnknownApplication(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined {
  const ce = expr.engine;
  // The function that the call denotes is the binding the call was made
  // with, not the binding that the name has in the current scope: with
  // `g := t ↦ t` and `D(g(x), x)` evaluated in a scope that declares another
  // `g`, the derivative is that of `t ↦ t` (`docs/SCOPING-MODEL.md`,
  // "Callable resolution"). `withCallableBinding()` makes the name resolve to
  // the binding of the call while the symbol is made, and the symbol keeps
  // that binding.
  const opSym = withCallableBinding(expr, () => ce.symbol(expr.operator));

  // A call that maps over a written-out list is the list of the calls on its
  // elements, so its derivative is the list of their derivatives. The rules
  // below take the list as the argument of `f′`.
  const mapped = differentiateMappedCall(expr, opSym, v, depth, trace);
  if (mapped !== null) return mapped;

  // The `derivative` key of the definition, when there is one, comes first:
  // it is what the author of the operator stated, and it has precedence over
  // differentiating the body of a function-literal `evaluate` handler.
  const keyed = differentiateWithDerivativeKey(expr, opSym, v, depth, trace);
  if (keyed === null) return undefined;
  if (keyed !== undefined) return keyed;

  // Try resolving user-defined function calls before falling back to
  // symbolic chain rule: the body of the function with the arguments in
  // place of its parameters (`userFunctionBody()`) is differentiated.
  if (isUserFunction(opSym) && !isRecursiveUserFunction(opSym)) {
    // A function with no literal is applied to wildcards by NAME
    // (`userFunctionBody()`): the name must resolve to the binding of the
    // call there too.
    const bodyWithArgs = withCallableBinding(expr, () =>
      userFunctionBody(opSym, expr.ops, v)
    );
    // A body that holds the call itself (`G(G, x)` with
    // `G := (p, a) ↦ p(p, a)`) would be expanded again without end, and the
    // chain rule below has no meaning for a function given itself as an
    // argument: the derivative stays unevaluated.
    if (bodyWithArgs !== undefined && containsSame(bodyWithArgs, expr))
      return undefined;
    if (bodyWithArgs !== undefined) {
      recordD(trace, expr, v, 'derivative.expand-definition', () =>
        dPlaceholder(bodyWithArgs, v)
      );
      return differentiate(bodyWithArgs, v, depth + 1, trace);
    }
    // The body cannot be written here (a block with an effect in a statement).
    // The chain rule below has no term for the `v` that it reads.
    if (namesReadByCalledFunctions(opSym).has(v)) return undefined;
  } else if (callsRecursiveReader(expr, [v, ...enclosingVariableNames(ce)]))
    return withCallableBinding(expr, () =>
      differentiateRecursiveCall(expr, opSym, expr.ops, v, depth, trace)
    );

  const transformed = differentiateTransformerCall(expr, v, depth, trace);
  if (transformed !== null) return transformed;

  const closedForm = differentiateClosedForm(expr, v, depth, trace);
  if (closedForm !== null) return closedForm;

  // A LAZY operator (`Integrate`, `Loop`, …) holds its
  // operands unevaluated: its slots are binders, conditions or statements,
  // not scalar function arguments, so the slot-wise chain rule below is
  // meaningless for it (it would differentiate with respect to a boolean
  // condition or a bound index). Decline instead — the enclosing `D`
  // stays inert and symbolic.
  if (opSym.operatorDefinition?.lazy) return undefined;
  // The same applies to a held operand of a user function.
  if (isUserFunction(opSym) && holdsAnOperand(opSym, expr.ops))
    return dependsOnVariable(expr, v) ? undefined : ce.Zero;

  // Unknown function of one or more arguments: keep the outer derivative
  // symbolic and apply the (multivariate) chain rule. The partial with
  // respect to each argument slot is carried as a multi-index Derivative:
  //   d/dv f(g₁,…,g_k) = Σᵢ Apply(Derivative(f, eᵢ), g₁,…,g_k) · gᵢ'
  // For a univariate f this is the usual Apply(Derivative(f, 1), g) · g'.
  const fSym = opSym;
  const baseOrders = expr.ops.map(() => 0);
  return differentiateApplied(
    fSym,
    baseOrders,
    expr.ops.slice(),
    v,
    depth,
    trace,
    expr
  );
}

/**
 * The derivative of `expr`, a call of an expression transformer of the
 * library (`isTransformerCall()`: `Expand`, `Simplify`, `Factor`, …), as the
 * derivative of the transformed expression: `D(Expand((x + 1)^2), x)` is the
 * derivative of `x² + 2x + 1`. The call is evaluated with `v` shielded, so
 * `v` stays symbolic, as `Integrate` and `Limit` do with such an operand.
 *
 * Returns `null` when `expr` is not such a call, or when its evaluation keeps
 * the operator: the caller continues with its other rules.
 */
function differentiateTransformerCall(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined | null {
  if (!isTransformerCall(expr)) return null;
  const transformed = withValueShield(expr.engine, [v], () => expr.evaluate());
  if (transformed.operator === expr.operator) return null;
  // An `Abs` that the transformer adds is not differentiated, for the reason
  // `differentiateClosedForm()` gives: `Simplify(√(x²))` is `|x|` and the
  // derivative rule of `Abs` takes `x` as real.
  if (containsOperator(transformed, 'Abs') && !containsOperator(expr, 'Abs'))
    return null;
  recordD(trace, expr, v, 'derivative.rewrite', () =>
    dPlaceholder(transformed, v)
  );
  return differentiate(transformed, v, depth + 1, trace);
}

/**
 * The derivative of `expr`, a library call that computes a number from
 * written-out elements (`Determinant`, `Trace`, `Sum` of a list, …), as the
 * derivative of its closed form (`reduceClosedFormCall()`):
 * `D(Determinant([[2 - x, 1], [1, 2 - x]]), x)` is the derivative of
 * `x² - 4x + 3`. The call is evaluated with `v` shielded, so `v` stays
 * symbolic.
 *
 * A closed form that holds an `Abs` is not differentiated: the derivative
 * rule of `Abs` takes an argument of unknown realness as real, so the `Abs`
 * that `Norm` puts on each element gives a wrong derivative for an element
 * whose value is complex. Its derivative stays unevaluated.
 *
 * Returns `null` when the call has no closed form: the caller continues with
 * its other rules.
 */
function differentiateClosedForm(
  expr: Expression & FunctionInterface,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined | null {
  if (!isClosedFormCandidate(expr)) return null;
  const closedForm = withValueShield(expr.engine, [v], () =>
    closedFormOverScalarVariable(expr, v)
  );
  if (closedForm === undefined) return null;
  if (containsOperator(closedForm, 'Abs')) return null;
  recordD(trace, expr, v, 'derivative.expand-definition', () =>
    dPlaceholder(closedForm, v)
  );
  return differentiate(closedForm, v, depth + 1, trace);
}

/**
 * A symbol of type `type` that can replace the differentiation variable `v`
 * in `expr`, declared in a scope of its own. A rule compares a variable by
 * its name, so the name is one that `expr` does not use, that is not in
 * `reserved` (the other differentiation variables), and that no definition
 * in scope has: the body of a function that `expr` calls can read a global
 * that `expr` does not name (`t + u_1`). The name is `u_scalar`, or
 * `u_scalar_1`, … for the variable `u`. A name that starts with `_` is a
 * wildcard, so the hole `_` gives `x_scalar`.
 */
function scalarStandIn(
  expr: Expression,
  v: string,
  type: Type = 'number',
  reserved: Iterable<string> = []
): (Expression & SymbolInterface) | undefined {
  const ce = expr.engine;
  const used = new Set<string>([
    v,
    ...reserved,
    ...expr.symbols,
    ...collectBinderNames(expr),
  ]);
  const base = `${v.startsWith('_') ? 'x' : v}_scalar`;
  let name = base;
  for (
    let i = 1;
    used.has(name) || ce.lookupDefinition(name) !== undefined;
    i += 1
  )
    name = `${base}_${i}`;
  const scope: Scope = { parent: ce.context.lexicalScope, bindings: new Map() };
  ce._inScope(scope, () => ce.declare(name, type));
  const scalar = ce._bindingSymbol(name, scope);
  return scalar !== undefined && isSymbol(scalar) ? scalar : undefined;
}

/**
 * Replace each occurrence of the symbol `scalar` (by its binding, not by
 * its name) in `expr` with the variable `v`. `undefined` when a binder of
 * `expr` is named `v`: it would capture the variable.
 *
 * The binding is compared, not the name: an evaluation can bring in another
 * symbol with the same name (the value of a symbol, the body of a
 * function), which keeps its own binding.
 *
 * With `strict`, `undefined` also when the name of `scalar` is left in the
 * result, where the rewrite does not reach it: the variable of a `D` that a
 * rule left unevaluated (`D(Mod(u, 2, 1), u_1)`), or the operand of a
 * `Hold`. A `D` with respect to the stand-in would be the derivative with
 * respect to another variable, `0`.
 */
function writeBackVariable(
  expr: Expression,
  scalar: Expression & SymbolInterface,
  v: string,
  strict = false
): Expression | undefined {
  if (collectBinderNames(expr).has(v)) return undefined;
  const scalarDef = scalar.valueDefinition;
  const variable = expr.engine.symbol(v);
  const result = rewriteWithBinders(expr, (s) =>
    s.symbol === scalar.symbol && sameBindingDef(s.valueDefinition, scalarDef)
      ? variable
      : s
  );
  if (strict && hasSymbolNamed(result, scalar.symbol)) return undefined;
  return result;
}

/** Whether a symbol named `name` is in `expr`, in any operand position,
 * also the variable of a `D`, the operand of a `Hold` and a value of a
 * dictionary. A subtree that several operands share is visited once
 * (`seen`), and written-out data holds no symbol. */
function hasSymbolNamed(
  expr: Expression,
  name: string,
  seen = new Set<Expression>()
): boolean {
  if (isSymbol(expr)) return expr.symbol === name;
  if (seen.has(expr)) return false;
  seen.add(expr);
  if (isDictionary(expr))
    return expr.keys.some((key) => hasSymbolNamed(expr.get(key)!, name, seen));
  if (!isFunction(expr) || expr._isLiteralData()) return false;
  return expr.ops.some((op) => hasSymbolNamed(op, name, seen));
}

/**
 * The result of `derive(expr, vars)`, a derivative of `expr` with respect
 * to the variables `vars`, where each variable is a number.
 *
 * The variable that `D` binds takes its type from its uses. Passed to a
 * function with a `broadcastable<real>` parameter, it is
 * `broadcastable<real>`, so it could be a list, and a call that reads it has
 * the type of a call on a list: with `f(t: broadcastable<real>) := (t², 2t)`,
 * `f(u)` has the type `any`. The rules that read the shape of a value then
 * decline (`D(PointY(f(u)), u)`, a `ListJoin` of such calls), and so does
 * the evaluation of an accessor of the result. A derivative is taken with
 * respect to a number, so each variable whose type is `broadcastable<T>`,
 * with `T` a number type, is replaced in `expr` by a symbol of type `T`,
 * `derive` runs on the result with the names of these symbols, and the
 * variables are written back in its value. A variable keeps its name if a
 * binder of `expr` uses it or a called body reads it. If a variable cannot
 * be written back (`writeBackVariable()`), `derive` runs on the original
 * expression and variables.
 */
export function withScalarVariables(
  expr: Expression,
  vars: readonly string[],
  derive: (expr: Expression, vars: readonly string[]) => Expression | undefined
): Expression | undefined {
  const ce = expr.engine;
  const scalars: [string, Expression & SymbolInterface][] = [];
  const binders = collectBinderNames(expr);
  let calledNames: Set<string> | undefined;
  let scalarExpr = expr;
  for (const v of new Set(vars)) {
    const t = ce.symbol(v).type.type;
    if (
      typeof t !== 'object' ||
      t.kind !== 'broadcastable' ||
      !isSubtype(t.elements, 'number') ||
      binders.has(v) ||
      !scalarExpr.has(v)
    )
      continue;
    // D reads a free variable in a called body by name. For f(t) = t·u,
    // renaming u in f(u) alone would lose the derivative of the second factor.
    calledNames ??= namesReadByCalledFunctions(expr);
    if (calledNames.has(v)) continue;
    const scalar = scalarStandIn(scalarExpr, v, t.elements, [
      ...vars,
      ...scalars.map(([, s]) => s.symbol),
    ]);
    if (scalar === undefined) continue;
    scalarExpr = scalarExpr.subs({ [v]: scalar });
    scalars.push([v, scalar]);
  }
  if (scalars.length === 0) return derive(expr, vars);
  const names = new Map(scalars.map(([v, s]) => [v, s.symbol]));
  let result = derive(
    scalarExpr,
    vars.map((v) => names.get(v) ?? v)
  );
  for (const [v, scalar] of scalars) {
    if (result === undefined) return undefined;
    result = writeBackVariable(result, scalar, v, true);
    if (result === undefined) return derive(expr, vars);
  }
  return result;
}

/**
 * The closed form of `expr` (`reduceClosedFormCall()`), where the
 * differentiation variable `v` is a scalar.
 *
 * The variable of a derivative has the type `unknown`: the variable that `D`
 * binds, and the hole `_` that `Derivative` applies a function to. A cell
 * that is the bare variable, or arithmetic of it built without type
 * inference (`2 - _` in the body of `f(x) := det(…)`), can then be a list,
 * so the matrix has no shape and `Determinant`, `Trace` and `Dot` do not
 * give a closed form. A derivative is taken with respect to a scalar: when
 * the call gives no closed form as it is, the call is evaluated again with
 * the variable replaced by a symbol of type `number`, and the result is
 * written back in `v`.
 */
function closedFormOverScalarVariable(
  expr: Expression,
  v: string
): Expression | undefined {
  const direct = reduceClosedFormCall(expr);
  if (direct !== undefined || !expr.has(v)) return direct;
  const ce = expr.engine;
  // A variable whose type is known and is not a number (declared
  // `matrix<2x2>` or `list<number>`) is not read as a number.
  const variableType = ce.symbol(v).type;
  if (!variableType.isUnknown && !variableType.matches('number'))
    return undefined;
  const scalar = scalarStandIn(expr, v);
  if (scalar === undefined) return undefined;
  const value = reduceClosedFormCall(expr.subs({ [v]: scalar }));
  // A binder named `v` in the value (the index of a sum in the body of a
  // called function) would capture `v` when it is written back.
  return value === undefined ? undefined : writeBackVariable(value, scalar, v);
}

/**
 * The derivative of `expr`, a call that maps over a list written out as a
 * `List` literal, as the derivative of the list of the calls on its
 * elements: with `f` declared `(broadcastable<number>) -> number`,
 * `D(f([x², (x − 1)²]), x)` is `[2x·f′(x²), (2x − 2)·f′((x − 1)²)]`.
 *
 * The slots that map (`mappedSlots()`) are those of the declared
 * `broadcastable<T>` plan of the function, or every scalar parameter of an
 * operator that maps every operand. An argument at a slot that does not map
 * stays whole in each call. The rule applies only when the type of the call
 * is a list. An element of a mapped `List` argument that is itself a list is
 * mapped again by the derivative of the element call, as the evaluation
 * does at a slot that maps to the cells.
 *
 * Returns `null` when the rule does not apply: the caller continues with its
 * other rules. Returns `undefined` (the derivative stays unevaluated) when the
 * call maps but its derivative cannot be found this way: the `List`
 * arguments have different lengths, a `List` argument is at a slot that maps
 * one rank only (`broadcastable<unknown>`, `broadcastable<list<number>>`:
 * the derivative of an element call would map that element again), or
 * another mapped argument can be a collection. A string is not a collection
 * here, as in the evaluation, and an argument of type `unknown` is read as a
 * scalar, as the type of the call reads it.
 */
function differentiateMappedCall(
  expr: Expression & FunctionInterface,
  opSym: Expression,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined | null {
  let args = expr.ops;
  const hasMatrix = args.some(isMatrixValued) && dependsOnVariable(expr, v);
  if (!hasMatrix && !args.some((arg) => isFunction(arg, 'List'))) return null;
  if (!expr.type.matches('list')) return null;
  const slotAt = mappedSlots(opSym);
  if (slotAt === undefined) return null;
  // A matrix that is not a `List` literal is written out: the rules of the
  // caller multiply `f′(g)` by `g′` as matrices, and differentiate the body
  // of `f` with the whole matrix in place of its parameter.
  if (hasMatrix) {
    const written = args.map((arg, i) =>
      slotAt(i) !== undefined && isMatrixValued(arg)
        ? matrixWrittenOut(arg, v)
        : arg
    );
    if (!written.every((x): x is Expression => x !== undefined))
      return undefined;
    args = written;
  }

  let length: number | undefined;
  for (const [i, arg] of args.entries()) {
    const slot = slotAt(i);
    if (slot === undefined) continue;
    if (isFunction(arg, 'List')) {
      if (slot !== 'cells') return undefined;
      if (length !== undefined && length !== arg.nops) return undefined;
      length = arg.nops;
    } else if (
      !arg.type.matches('string') &&
      (arg.type.matches('collection') || !isScalarType(arg.type.type))
    )
      return undefined;
  }
  if (length === undefined) return null;

  const ce = expr.engine;
  const calls: Expression[] = [];
  for (let k = 0; k < length; k++) {
    const elementArgs = args.map((arg, i) =>
      slotAt(i) !== undefined && isFunction(arg, 'List') ? arg.ops[k] : arg
    );
    calls.push(
      withCallableBinding(expr, () => ce.function(expr.operator, elementArgs))
    );
  }
  const list = ce.function('List', calls);
  recordD(trace, expr, v, 'derivative.rewrite', () => dPlaceholder(list, v));
  return differentiate(list, v, depth + 1, trace);
}

/** How the evaluation maps a list argument at a slot: to the cells (an
 * element that is a list is mapped again), or one rank only (each element
 * binds whole). */
type SlotMap = 'cells' | 'one-rank';

/**
 * For a call of `opSym`, how the evaluation maps a list argument at each
 * argument slot, or `undefined` for a slot that binds its argument whole.
 * `undefined` (no function) when no slot is known to map.
 *
 * - A declared `broadcastable<T>` plan (`broadcastableParamSlots()`), of an
 *   operator definition or of a function symbol declared by its type
 *   (`u: (broadcastable<number>) -> number`). A slot whose element type can
 *   hold a list (`broadcastable<unknown>`, `broadcastable<list<number>>`)
 *   maps one rank, as `slotMapsOneRank()` in the evaluation reads it.
 * - Otherwise, an operator definition that maps every operand (`Sin`)
 *   whose fixed parameters are all scalar maps to the cells at each of them.
 *
 * No other call maps (P1 and P2 of
 * `docs/plans/2026-11-28-parameter-binding-model.md`): a list at a parameter
 * declared `number` is an error, and a call of a function that is not
 * declared is one value of type `unknown`. A user function with no
 * `broadcastable<T>` parameter is not read here either: its body is
 * differentiated with the list in place.
 */
function mappedSlots(
  opSym: Expression
): ((i: number) => SlotMap | undefined) | undefined {
  const fromPlan = (
    plan: ReturnType<typeof broadcastableParamSlots>
  ): ((i: number) => SlotMap | undefined) | undefined =>
    plan === undefined
      ? undefined
      : (i) => {
          const slot = plan.at(i);
          if (!slot.mappable) return undefined;
          return slot.elements !== undefined && cannotHoldAList(slot.elements)
            ? 'cells'
            : 'one-rank';
        };
  const def = opSym.operatorDefinition;
  if (def !== undefined) {
    const declared = broadcastableParamSlots(def);
    if (declared !== undefined) return fromPlan(declared);
    if (def._mapsEveryOperand !== true || def.isUserFunctionDefinition)
      return undefined;
    return scalarSlots(def.signature.type);
  }
  return fromPlan(broadcastableParamSlots(opSym.type.type));
}

/** Each fixed parameter of `sig`, the signature of an operator that maps
 * every operand, maps to the cells when they are all scalar. A
 * function-typed parameter (a callback) binds its argument whole, and a
 * signature with a variadic tail is not read. */
function scalarSlots(
  sig: Type
): ((i: number) => SlotMap | undefined) | undefined {
  if (typeof sig !== 'object' || sig.kind !== 'signature') return undefined;
  if (
    sig.typeParams !== undefined ||
    sig.variadicArg !== undefined ||
    !signatureParamsAreScalar(sig)
  )
    return undefined;
  const params = [...(sig.args ?? []), ...(sig.optArgs ?? [])];
  return (i) => {
    const t = params[i]?.type;
    return t === undefined || isSubtype(t, 'function') ? undefined : 'cells';
  };
}

/**
 * The derivative of `expr`, an application `F(g₁, …, gₙ)`, from the
 * `derivative` key of the definition of `F` (see `OperatorDerivative` in
 * `types-definitions.ts`), by the chain rule:
 *
 *   d/dv F(g₁, …, gₙ) = Σᵢ ∂ᵢF(g₁, …, gₙ) · gᵢ′
 *
 * A partial derivative is requested only for an argument that depends on
 * `v`. A partial derivative that the key does not give (the handler returns
 * `undefined`, an array entry is not a usable function literal, or the key
 * is an array with a number of entries other than the number of arguments)
 * stays symbolic, as `Apply(Derivative(F, 0, …, 1, …, 0), g₁, …, gₙ)`. The
 * body of a function-literal `evaluate` handler is never used in place of
 * the key: the key has precedence over it, also when the key cannot be used.
 *
 * Returns `undefined` when the definition has no `derivative` key, or the
 * application has no arguments. The caller then continues with its other
 * rules. Returns `null` when the key applies but the chain rule has no
 * correct form (a point or a collection argument, see below): the
 * derivative stays unevaluated, and the caller does not differentiate the
 * body of the `evaluate` handler in place of the key.
 */
function differentiateWithDerivativeKey(
  expr: Expression & FunctionInterface,
  opSym: Expression,
  v: string,
  depth: number,
  trace: DerivativeTrace | undefined
): Expression | undefined | null {
  const def = opSym.operatorDefinition;
  const key = def?.derivative;
  if (key === undefined) return undefined;
  const args = expr.ops;
  if (args.length === 0) return undefined;
  if (!isEngineAuthoredDefinition(opSym)) derivativeKeyUses += 1;
  // An array is used only for an application with as many arguments as the
  // array has entries. For any other application, each partial derivative
  // stays symbolic.
  const usableArray = typeof key !== 'function' && key.length === args.length;

  const ce = expr.engine;

  // An entry of the array form is bound in the scope of the definition, as a
  // function-literal `evaluate` handler is. The current scope declares the
  // variable of `D`: when that variable is named `i`, the `i` of an entry
  // bound there is the variable, not the imaginary unit.
  const boundEntry = (entry: ExpressionInput | Expression): Expression =>
    ce._inScope(def?._derivativeScope, () =>
      isExpression(entry) ? entry.canonical : ce.expr(entry)
    );

  // The partial derivative with respect to argument `i`, at `args`.
  const partial = (i: number): Expression => {
    const value =
      typeof key === 'function'
        ? key(args, { engine: ce, argument: i })
        : usableArray
          ? partialFromFunctionLiteral(ce, boundEntry(key[i]), args)
          : undefined;
    // A handler may build its result in a non-canonical form, which the
    // product below cannot take.
    if (value !== undefined) return value.canonical;
    const orders = args.map((_, j) => ce.number(j === i ? 1 : 0));
    return ce._fn('Apply', [ce._fn('Derivative', [opSym, ...orders]), ...args]);
  };

  const partials: (Expression | undefined)[] = args.map((arg, i) =>
    dependsOnVariable(arg, v) ? partial(i) : undefined
  );

  // A decline removes the steps recorded from here on, as in
  // `differentiateApplied()`.
  const recorded = trace?.length ?? 0;
  const decline = (): null => {
    if (trace) trace.length = recorded;
    return null;
  };

  recordD(trace, expr, v, 'derivative.chain-rule', () => {
    const templateTerms: Expression[] = [];
    args.forEach((arg, i) => {
      const p = partials[i];
      if (p === undefined) return;
      templateTerms.push(
        libraryFunction(ce, 'Multiply', [p, dPlaceholder(arg, v)])
      );
    });
    if (templateTerms.length === 0) return ce.Zero;
    if (templateTerms.length === 1) return templateTerms[0];
    return libraryFunction(ce, 'Add', templateTerms);
  });

  const terms: Expression[] = [];
  for (let i = 0; i < args.length; i++) {
    const p = partials[i];
    if (p === undefined) continue;
    const arg = args[i];
    if (selectsConstant(arg, v)) continue;
    const argPrime =
      differentiate(arg, v, depth + 1, trace) ??
      ce._fn('D', [arg, ce.symbol(v)]);
    if (!argPrime.isValid) return undefined;
    if (argPrime.isSame(0)) continue;
    // For a point argument, the product is correct only when the partial
    // that the `derivative` key gives is a number `c`: the Jacobian is then
    // `c·I`. A partial that is a point (a gradient), or that the key does
    // not give (the symbolic `Apply(Derivative(F, …), …)`), declines
    // (`isPointDerivative()`), and so does an application that is neither a
    // point nor a collection (`c·I` gives a point, not a number). For any
    // other collection argument, the product is correct only when the
    // application maps `F` to each element
    // (`isUnmappedCollectionDerivative()`).
    if (isPointDerivative(arg, argPrime)) {
      if (
        isPointValued(p) ||
        (isFunction(p, 'Apply') && isFunction(p.op1, 'Derivative')) ||
        !(expr.type.matches('collection') || expr.type.matches('tuple'))
      )
        return decline();
    } else if (isUnmappedCollectionDerivative(opSym, i, expr, arg, argPrime))
      return decline();
    terms.push(p.mul(argPrime));
  }
  if (terms.length === 0) return ce.Zero;
  return simplifyDerivative(add(...terms));
}

/**
 * The body of the function literal `entry` with each parameter replaced by
 * the matching argument of `args`: the value at `args` of a partial
 * derivative given in the array form of the `derivative` key, or the body of
 * a user function at a call (`userFunctionBody()`). The body is not
 * evaluated, so an exact form such as `ln(10)` stays exact, and the assigned
 * value of a symbol of the body is not read.
 *
 * A parameter can also be the name of a function in the body: in
 * `(f, a) ↦ f(a)`, `f(a)` is a call whose operator is the parameter `f`.
 * `subs()` replaces symbols only, never the operator of a call, so such a
 * body is substituted by `substituteParameters()`: with the arguments `h`
 * and `k`, the body is `h(k)`.
 *
 * A variable of the function that made `entry` has its value in the body.
 * `variable` is the variable of the derivative when the operand applies `entry`
 * in place, not by the name of a function: that variable, and the ones of the
 * operators around the derivative, stay names (`functionWithReachableNames()`).
 *
 * Returns `undefined` when `entry` is not a function literal with one named
 * parameter for each argument, when its body is a block that
 * `blockValue()` cannot reduce to a single expression, or when the value of a
 * variable cannot be put in the body.
 */
function partialFromFunctionLiteral(
  ce: Expression['engine'],
  entry: Expression,
  args: ReadonlyArray<Expression>,
  variable?: string
): Expression | undefined {
  const literal = functionWithReachableNames(
    entry.canonical,
    variable === undefined
      ? undefined
      : new Set([variable, ...enclosingVariableNames(ce)])
  );
  if (literal === undefined) return undefined;
  if (!isFunction(literal, 'Function')) return undefined;
  const params = literal.ops.slice(1);
  if (params.length !== args.length) return undefined;
  // A rest parameter (`Spread(rest)`) binds a tuple of the remaining
  // arguments, not one argument: such a literal is not expanded here.
  if (params.some((p) => isFunction(p, 'Spread'))) return undefined;
  const names = params.map((p) =>
    isDestructuringParameter(p) ? '' : functionLiteralParameterName(p)
  );
  if (names.some((n) => !n)) return undefined;
  let body = literal.ops[0];
  // The canonical form of a function literal wraps its body in a scoped
  // `Block`. A block with a single statement has the value of that
  // statement; a block that assigns local variables first has the value of
  // its last statement with those values substituted.
  if (isFunction(body, 'Block')) {
    const value = blockValue(ce, body);
    if (value === undefined) return undefined;
    body = value;
  }
  // A declared result type wraps the value in `Typed(value, type)`, which
  // has no derivative rule: the value is used.
  if (isFunction(body, 'Typed')) body = body.op1;
  // When the body calls a parameter, `substituteParameters()` replaces the
  // parameters in a canonical node with a walk of its own, which does not
  // rename a binder (`subs()` does): an argument with a free symbol that has
  // the name of a variable bound inside the body (the index `k` of a `Sum`
  // in the body, with the argument `2k`) would be captured by that binder.
  // Rename each such bound variable to a fresh name first.
  body = renameCapturingBinders(ce, body, args);
  const map: Record<string, Expression> = Object.create(null);
  names.forEach((n, i) => {
    map[n] = args[i];
  });
  return substituteParameters(ce, body, map);
}

/**
 * True when `name` is, in the current scope, a constant that boxing replaces by
 * its value (`holdUntil: 'never'`), such as `i` or `e`: `ce.symbol(name)` is
 * then the value, not a symbol.
 */
function isReplacedConstantName(
  ce: Expression['engine'],
  name: string
): boolean {
  const def = ce.lookupDefinition(name);
  return isValueDef(def) && def.value.holdUntil === 'never';
}

/**
 * True when `ce.symbol(name)` is, in the current scope, a constant and not a
 * variable: a constant that boxing replaces by its value
 * (`isReplacedConstantName()`), or a constant of the library, such as
 * `ExponentialE` or `Pi`.
 */
function isConstantName(ce: Expression['engine'], name: string): boolean {
  if (isReplacedConstantName(ce, name)) return true;
  const def = ce.lookupDefinition(name);
  return (
    isValueDef(def) &&
    def.value.isConstant === true &&
    ce._evalContextStack[0]?.lexicalScope.bindings.get(name) === def
  );
}

/**
 * The body of the function literal `literal`, with the symbol named `holes[i]`
 * in place of its parameter `i`, when a function that the body calls reads a
 * free name equal to the name of a parameter, or when the name of a parameter
 * is a constant in the current scope (`isConstantName()`). Otherwise
 * `undefined`. The holes must be declared in the current scope.
 *
 * `differentiate()` expands the body of a called function and finds the
 * variable by its name. A parameter of a literal is another variable than a
 * free name of a called function, also when the two have the same name: with
 * `a := 3` and `h := x ↦ a·x`, the literal `a ↦ h(a)` is `a ↦ 3a` when it is
 * applied, and its derivative is `3`. Differentiated in `a`, the expanded body
 * is `a·a`, and the derivative is `2a`. In terms of a hole, the expanded body
 * is `a·_`, and the derivative in `_` is `a`, the name of the global. All the
 * parameters are replaced: the derivative is made a function literal again,
 * and a parameter other than the variable would bind a free `a` of its result
 * too.
 *
 * `differentiate()` also makes the symbol of the variable by its name. For the
 * parameter of `i ↦ i^3`, that gives the imaginary unit, and the derivative
 * would be 0.
 *
 * The variable of `D` is not replaced: `D(h(k), x)` follows the name `x` into
 * the body of `h` (`userFunctionBody()`).
 *
 * Also `undefined`, so that the caller differentiates in the parameter names,
 * when a parameter is not a symbol or a typed symbol, or when the body cannot
 * be reduced to one expression (`partialFromFunctionLiteral()`). The result is
 * `'decline'` instead when the name of a parameter is a constant in the current
 * scope: differentiated in that name, the body would have the derivative 0.
 *
 * The name of a parameter can still be written in the body after the
 * replacement, because the body binds that name itself: the index of a `Sum`,
 * or the variable of a nested `D`, which `subs()` keeps in
 * `EvaluateAt(Function(D(…, a), a), _)`. When a called function reads the name
 * too, the result is `'decline'`: no name separates the three variables, and
 * the caller leaves the derivative unevaluated. Otherwise such a body is
 * differentiated in terms of holes only when the name of a parameter is a
 * constant in the current scope. Declaring that name as a variable instead
 * would capture the constant where a called function gives it when the
 * derivative is computed (a `derivative` key that holds `i`).
 */
export function literalBodyOverHoles(
  literal: Expression,
  holes: ReadonlyArray<string>
): Expression | 'decline' | undefined {
  if (!isFunction(literal, 'Function')) return undefined;
  const ce = literal.engine;
  const params = literal.ops.slice(1);
  const names = params.map((p) => functionLiteralParameterName(p));
  // A parameter that is a tuple pattern has no name.
  const hasReplacedName = names.some(
    (name) => name !== '' && isConstantName(ce, name)
  );
  const noHoles = hasReplacedName ? 'decline' : undefined;
  if (params.some((p) => !isSymbol(p) && !isFunction(p, 'Typed')))
    return noHoles;
  const body = partialFromFunctionLiteral(
    ce,
    literal,
    holes.map((hole) => ce.symbol(hole))
  );
  if (body === undefined) return noHoles;
  if (names.some((name) => body.has(name))) {
    if (names.some((name) => dependsOnVariable(body, name, true)))
      return 'decline';
    return hasReplacedName ? body : undefined;
  }
  return hasReplacedName || names.some((name) => dependsOnVariable(body, name))
    ? body
    : undefined;
}

/**
 * `body` with each parameter named in `map` replaced by its argument.
 *
 * When no call in `body` has a parameter as its operator, this is
 * `body.subs(map)`. Otherwise, the body is walked once:
 * - a parameter symbol is replaced by its argument, and the argument is not
 *   walked: a call in an argument whose operator has the name of a
 *   parameter (`f(x)` in `G(h, f(x))`, with `G := (f, a) ↦ f(a)`) is not
 *   the parameter;
 * - a call whose operator is a parameter is rebuilt from its replaced
 *   operands: `f(a)` with the argument `h` for `f` is `h(k)`, and with a
 *   function literal or any other expression `ℓ` for `f` it is
 *   `Apply(ℓ, k)`. The call never keeps the name of the parameter, which
 *   could name an unrelated function outside the literal.
 * - any other node is rebuilt with its replaced operands and its own scope,
 *   as `subs()` does, so that an index of a `Sum` in the body stays bound
 *   to it. A node that is not canonical (a held operand, such as the index
 *   of `Limits`) is substituted by `subs()`.
 */
export function substituteParameters(
  ce: Expression['engine'],
  body: Expression,
  map: Record<string, Expression>
): Expression {
  const isParameter = (name: string) => Object.hasOwn(map, name);
  const hasParameterCall = (e: Expression): boolean =>
    isFunction(e) &&
    (isParameter(e.operator) || e.ops.some((x) => hasParameterCall(x)));
  if (!hasParameterCall(body)) return body.subs(map);

  const walk = (e: Expression): Expression => {
    if (isSymbol(e)) return isParameter(e.symbol) ? map[e.symbol] : e;
    if (!isFunction(e)) return e;
    if (!e.isCanonical) return e.subs(map, { canonical: false });
    const ops = e.ops.map(walk);
    if (isParameter(e.operator)) {
      const fn = map[e.operator];
      return isSymbol(fn)
        ? ce.function(fn.symbol, ops)
        : ce.function('Apply', [fn, ...ops]);
    }
    if (ops.every((x, i) => x === e.ops[i])) return e;
    return ce.function(e.operator, ops, { scope: e.localScope });
  };
  return walk(body);
}

/** The statements that make a block more than a sequence of local
 * assignments followed by a value: control flow and assignments. */
const BLOCK_EFFECT_OPERATORS = [
  'Assign',
  'Declare',
  'Return',
  'Break',
  'Continue',
];

/** The most nodes of an expression in which `blockValue()` copies the value of a
 * local. */
const MAX_BLOCK_VALUE_NODES = 1000;

/** The operators whose evaluation can skip an operand: the branches of a
 * conditional, the operands after the first one that decides a logical
 * connective, and an expression that is held. */
const SKIPPABLE_OPERAND_OPERATORS = [
  'If',
  'Which',
  'And',
  'Or',
  'Coalesce',
  'Hold',
  'Function',
];

/**
 * The value of `block` as one expression: its last statement, with each
 * local variable replaced by the value the statements before it assign.
 * `Block(Declare(k), Assign(k, 2), k·x)` has the value `2x`.
 *
 * Returns `undefined` when the block is not a plain sequence of local
 * declarations and assignments followed by an expression:
 * - a statement before the last one other than `Declare(k)` (with no type and
 *   no initial value), `Assign(k, value)`, or a declaration with a value
 *   (`initializedDeclaration()`): `Declare(k, type, value)`, or the form
 *   `Declare(k, {"value" -> value})` of `let k = value`;
 * - an assignment to a name the block does not declare: it changes a variable
 *   outside the block. When the caller gives `parameters`, a name that the
 *   scope of the block binds and that is not a parameter is a local too: the
 *   canonical form of a function literal declares a name with no other
 *   binding in that scope, so `Block(c := 2, c·x)` changes no outer variable;
 * - a value that does not have the written type of its declaration, or a new
 *   value for a constant or for a local declared with a written type: the
 *   substitution skips the check that the evaluation of the block does;
 * - a declaration of the differentiation variable `v` (it would shadow it);
 * - a local name that is still in an expression after the substitution: a
 *   local read before it is assigned, a name read before it is declared,
 *   or a local function called by name (`subs()` replaces symbols, not the
 *   name of a called function);
 * - an assigned value that is not pure (`Random()`): substituting it into
 *   each use would evaluate it more than once;
 * - an assigned value other than a literal or a symbol that no later statement
 *   reads outside an operand that its evaluation can skip: the substitution
 *   drops the value, or moves it into a branch of `If`, and its evaluation can
 *   give an error that stops the block (`c := AssertPresent(Missing); x`);
 * - control flow or an assignment inside a value or the last statement;
 * - a binder (the index of a `Sum`, the parameter of a function literal)
 *   with the name of a local, which a substitution by name cannot handle;
 * - values that are copied into an expression of more than
 *   `MAX_BLOCK_VALUE_NODES` nodes.
 */
export function blockValue(
  ce: Expression['engine'],
  block: Expression,
  v?: string,
  parameters?: ReadonlyArray<string>
): Expression | undefined {
  if (!isFunction(block, 'Block') || block.nops === 0) return undefined;
  if (block.nops === 1) return block.op1;
  const locals = new Set<string>();
  // The locals that get no new value: a constant, or one with a written type.
  const fixedLocals = new Set<string>();
  // The locals whose current value can fail and no later statement read yet.
  const unread = new Set<string>();
  // No prototype: a local named `toString` must not find an inherited value.
  const values: Record<string, Expression> = Object.create(null);
  const substitute = (e: Expression): Expression | undefined => {
    if (e.has(BLOCK_EFFECT_OPERATORS)) return undefined;
    for (const name of collectBinderNames(e))
      if (locals.has(name)) return undefined;
    for (const name of unread)
      if (readsOutsideSkippableOperand(e, name)) unread.delete(name);
    const assigned = Object.values(values);
    let result = e;
    if (assigned.length > 0) {
      result = renameCapturingBinders(ce, result, assigned);
      result = result.subs(values);
    }
    // The values hold no local name, so a local name that is left was not
    // substituted: the block cannot be reduced to one expression.
    for (const name of locals) if (result.has(name)) return undefined;
    // A value that `e` reads more than once is copied: each `z = z*z - z` can
    // double the size. An expression with no copied value has no limit.
    if (result !== e) {
      const size = writtenSize([result]);
      if (size > MAX_BLOCK_VALUE_NODES && size > writtenSize([e, ...assigned]))
        return undefined;
    }
    return result;
  };
  const statements = block.ops;
  for (const statement of statements.slice(0, -1)) {
    if (isFunction(statement, 'Declare') && statement.nops === 1) {
      const name = sym(statement.op1);
      if (!name || name === v || locals.has(name)) return undefined;
      locals.add(name);
      continue;
    }
    // A declaration with a value is a declaration followed by an assignment.
    // The type `unknown` is the parse of `k \coloneq value;` at the start of a
    // block, and of a `where` item. A declaration with a written type is
    // reduced only when the static type of the value proves the check of the
    // value against that type.
    if (isFunction(statement, 'Declare')) {
      const declaration = initializedDeclaration(statement);
      if (declaration === undefined) return undefined;
      const name = sym(statement.op1);
      if (!name || name === v || locals.has(name)) return undefined;
      const value = substitute(declaration.value);
      if (value === undefined || value.isPure === false) return undefined;
      if (declaration.type !== 'unknown') {
        if (!valueHasDeclaredType(ce, value, declaration.type))
          return undefined;
        fixedLocals.add(name);
      }
      if (declaration.isConstant) fixedLocals.add(name);
      locals.add(name);
      values[name] = value;
      if (isFunction(value)) unread.add(name);
      continue;
    }
    if (isFunction(statement, 'Assign') && statement.nops === 2) {
      const name = sym(statement.op1);
      if (!name || fixedLocals.has(name)) return undefined;
      if (
        !locals.has(name) &&
        (parameters === undefined ||
          parameters.includes(name) ||
          !block.localScope?.bindings.has(name))
      )
        return undefined;
      const value = substitute(statement.op2);
      if (value === undefined || value.isPure === false) return undefined;
      // The value that this assignment replaces was not read.
      if (unread.has(name)) return undefined;
      locals.add(name);
      values[name] = value;
      if (isFunction(value)) unread.add(name);
      continue;
    }
    return undefined;
  }
  const result = substitute(statements[statements.length - 1]);
  return unread.size === 0 ? result : undefined;
}

/**
 * The written type (`unknown` when there is none) and the value of the canonical
 * `Declare` statement `statement`. The value is an operand,
 * `Declare(k, type, value)`, or the `value` entry of the attributes dictionary,
 * which is the last operand: `Declare(k, {"value" -> value})` is
 * `let k = value`, and `Declare(k, type, {"value" -> value})` is
 * `let k: type = value`.
 *
 * Returns `undefined` for a declaration with no value, with a type that is not
 * a string, with a type or a value given twice, or with another attribute
 * (`holdUntil`).
 */
function initializedDeclaration(
  statement: Expression & FunctionInterface
): { type: string; value: Expression; isConstant: boolean } | undefined {
  const operands = statement.ops.slice(1);
  const last = operands.at(-1);
  const attributes = isDictionary(last) ? last : undefined;
  if (attributes) operands.pop();
  if (operands.length > 2) return undefined;
  let [type, value]: (Expression | undefined)[] = operands;
  for (const key of attributes?.keys ?? []) {
    const attribute = attributes!.get(key);
    if (key === 'type' && type === undefined) type = attribute;
    else if (key === 'value' && value === undefined) value = attribute;
    else if (key !== 'constant') return undefined;
  }
  if (value === undefined) return undefined;
  if (type !== undefined && !isString(type)) return undefined;
  const constant = attributes?.get('constant');
  return {
    type: type?.string ?? 'unknown',
    value,
    isConstant:
      (isString(constant) ? constant.string : sym(constant)) === 'True',
  };
}

/** The number of nodes of `exprs`, where a node that occurs several times counts
 * each time. Unlike `boundedNodeCount()`, it takes nothing from the budget of
 * the current differentiation. */
function writtenSize(exprs: ReadonlyArray<Expression>): number {
  const known = new Map<Expression, number>();
  const sizeOf = (e: Expression): number => {
    if (!isFunction(e)) return 1;
    let size = known.get(e);
    if (size === undefined) {
      size = e.ops.reduce((n, op) => n + sizeOf(op), 1);
      known.set(e, size);
    }
    return size;
  };
  return exprs.reduce((n, e) => n + sizeOf(e), 0);
}

/** Whether `e` reads the symbol `name` outside an operand that its evaluation
 * can skip (`SKIPPABLE_OPERAND_OPERATORS`). */
function readsOutsideSkippableOperand(e: Expression, name: string): boolean {
  if (isSymbol(e)) return e.symbol === name;
  if (!isFunction(e) || SKIPPABLE_OPERAND_OPERATORS.includes(e.operator))
    return false;
  return e.ops.some((op) => readsOutsideSkippableOperand(op, name));
}

/**
 * Whether the static type of `value` proves the check of a declaration that
 * has the written type `source`. A type that does not parse, or that names the
 * marker `missing`, proves nothing: the evaluation of the declaration reports
 * it as the error `invalid-type-declaration`.
 */
function valueHasDeclaredType(
  ce: Expression['engine'],
  value: Expression,
  source: string
): boolean {
  let parsed: Type;
  try {
    parsed = parseType(source, ce._typeResolver);
  } catch {
    return false;
  }
  return (
    isValidType(parsed) &&
    !declaredTypeNamesMissing(parsed) &&
    value.type.matches(parsed)
  );
}

/**
 * `body` with every variable bound inside it whose name occurs as a symbol
 * in one of `args` renamed to a fresh name, so that substituting `args` into
 * `body` does not capture a symbol of an argument.
 *
 * Only the BOUND occurrences are renamed (the binding site and the uses that
 * the binder shadows): a free occurrence of the same name keeps its meaning.
 * A parameter of the function whose body is renamed is free in the body, also
 * below a function literal whose scope holds its binding (`valueBinderNames()`).
 * The renamed expression is boxed again from its MathJSON form, so that each
 * binder gets a scope that binds the new name. A free symbol whose name is a
 * constant in the current scope (`isReplacedConstantName()`), such as the
 * parameter `i` of the function whose body is renamed, would be boxed as the
 * value of the constant: a temporary name stands for it meanwhile.
 */
function renameCapturingBinders(
  ce: Expression['engine'],
  body: Expression,
  args: ReadonlyArray<Expression>
): Expression {
  const binders = collectBinderNames(
    body,
    undefined,
    undefined,
    valueBinderNames
  );
  if (binders.size === 0) return body;
  const argSymbols = new Set<string>();
  for (const arg of args) for (const s of arg.symbols) argSymbols.add(s);
  const captured = [...binders].filter((n) => argSymbols.has(n));
  if (captured.length === 0) return body;

  const used = new Set<string>([...binders, ...argSymbols, ...body.symbols]);
  const fresh: Record<string, string> = {};
  for (const name of captured) {
    let i = 1;
    while (used.has(`${name}_${i}`)) i += 1;
    fresh[name] = `${name}_${i}`;
    used.add(fresh[name]);
  }
  const renamed = rewriteWithBinders(
    body,
    (s, shadowed) =>
      fresh[s.symbol] !== undefined && shadowed?.has(s.symbol)
        ? ce.symbol(fresh[s.symbol])
        : s,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    valueBinderNames
  );
  if (renamed === body) return body;

  const temporary = new Map<string, string>();
  const originals: Record<string, Expression> = Object.create(null);
  const keepFree = (s: Expression & { symbol: string }): Expression => {
    let name = temporary.get(s.symbol);
    if (name === undefined) {
      let i = 1;
      while (used.has(`${s.symbol}_${i}`)) i += 1;
      name = `${s.symbol}_${i}`;
      used.add(name);
      temporary.set(s.symbol, name);
      originals[name] = s;
    }
    return ce.symbol(name, { canonical: false });
  };
  const boxable = rewriteWithBinders(
    renamed,
    (s, shadowed) =>
      !shadowed?.has(s.symbol) && isReplacedConstantName(ce, s.symbol)
        ? keepFree(s)
        : s,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    valueBinderNames
  );
  if (temporary.size === 0) return ce.box(renamed.json);
  // The temporary names are declared in a scope that is discarded. Any other
  // name that boxing declares goes to the scope around it.
  ce.pushScope();
  try {
    for (const name of temporary.values()) ce.declare(name, 'unknown');
    ce.context.lexicalScope.noAutoDeclare = true;
    return ce.box(boxable.json).subs(originals);
  } finally {
    ce.popScope();
  }
}
