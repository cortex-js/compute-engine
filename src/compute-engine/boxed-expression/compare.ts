import { cacheOff } from '../../common/cache-switches.js';
import { CancellationError } from '../../common/interruptible.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { NumericValue } from '../numeric-value/types.js';
import { MachineNumericValue } from '../numeric-value/machine-numeric-value.js';
import { MACHINE_PRECISION } from '../numerics/numeric.js';
import {
  equalAtWorkingPrecision,
  isSameValueTree,
  keyAtWorkingPrecision,
  orderOfDoubleAndDecimal,
  orderOfParts,
  pairsUnequalNumbers,
  valueAtWorkingPrecision,
} from './number-values.js';
import type {
  BoxedBaseDefinition,
  BoxedValueDefinition,
  Expression,
  IdentityCheck,
  IntervalBounds,
  Scope,
  SymbolInterface,
} from '../global-types.js';
import { getInequalityBoundsFromAssumptions } from './inequality-bounds.js';
import { beginStoreGuard } from './store-guard.js';
import {
  boundsBeside,
  compareBounds,
  contextAssumptions,
  exactCompareNumbers,
  exactRealValueOf,
  exactSourceOf,
  factsAreAbout,
  factsAreAboutSubject,
  isExactRealLiteral,
  isNonRealComplex,
  mergeTightestBounds,
  orderOfAssumedBound,
  orderOfBoundBeside,
  orderOfLowerAndUpper,
  relationFromChains,
  subjectOf,
} from './constraint-subject.js';
import { isHostFunctionDefinition } from './definition-guards.js';
import { intervalOfType } from '../numerics/interval-arithmetic.js';
import {
  isNumber,
  isFunction,
  isSymbol,
  isString,
  isCharacter,
  isDictionary,
  isObjectOrArray,
  isContinuationOperand,
  isUnorderedSet,
  integerRangeElements,
  isFreeName,
  isFreeCallHead,
  freeBinding,
} from './type-guards.js';
import {
  isLibraryNothing,
  isLibraryOperator,
  libraryFunction,
  isShadowedSymbol,
  shadowsLibraryName,
} from '../library-shadowing.js';
import { boundVariableBindings, sameBindingDef } from './binders.js';
import {
  declaredBinders,
  outsidePartsAt,
  partsBelow,
  type OutsideParts,
  type DeclaredBinders,
} from './binding-sites.js';
import { isTensorValue } from './tensor-view.js';
import { mayBeMatrixPowerBase } from './matrix-operand.js';
import { combineSameBasePowers } from './same-base-powers.js';
import {
  countsForComparison,
  isCollectionShaped,
  isTupleOrTupleUnionShapedType,
  tupleComponents,
} from '../collection-utils.js';
import {
  sampledDifference,
  stochasticEqual,
  stochasticEqualInDomain,
} from './stochastic-equal.js';
import {
  isComparableKindValue,
  isKindValue,
  isKindValuePair,
  kindCompare,
  kindEqual,
  orderAnswer,
} from './kind-compare.js';
import { engineHasKindValues } from './value-kinds.js';
import { isTransitivelyPure, writesNoVariable } from './transitive-purity.js';
import { isMergeable } from './effects-of.js';
import { isSameValue, sameBoundTypeTexts } from './same-value.js';
import { collectionKindUnknown, producesSet } from './listed-element.js';
import {
  activationRecordOf,
  functionValueTemplateOf,
  isActivatedDefinition,
} from './ambient-chain.js';

/** `foldZeroProducts()` of `maybe-zero.ts`, set in `init-lazy-refs.ts`: an
 * import would be circular. */
let foldZeroProducts: (expr: Expression) => Expression;
/** @internal */
export function _setFoldZeroProducts(fn: (expr: Expression) => Expression) {
  foldZeroProducts = fn;
}

// Lazy reference to break circular dependency:
// expand → arithmetic-add → boxed-tensor → abstract-boxed-expression → compare
type ExpandFn = (expr: Expression) => Expression;
let _expand: ExpandFn;
/** @internal */
export function _setExpand(fn: ExpandFn) {
  _expand = fn;
}

// Lazy reference to break circular dependency: complex-parts → compare.
// `library/complex-parts.ts` registers its function: this directory does not
// import from `library/`.
type ComplexPartsFn = (z: Expression) => [Expression, Expression] | undefined;
let _complexParts: ComplexPartsFn;
/** @internal */
export function _setComplexParts(fn: ComplexPartsFn) {
  _complexParts = fn;
}

/**
 * Do two same-named symbols denote the same binding?
 *
 * `true` when the name is bound by an enclosing binder on both sides (each
 * denotes its binder, so the name is the whole answer), or when both free
 * occurrences resolve to the same binding — where a standard-library
 * definition counts as the same binding across engines, and a user constant
 * compares by its value. (That last case is BINDING identity — two engines'
 * same-named constant — not value-following: a mutable symbol's value is
 * never dereferenced by `isSame`.) Everything else — including a raw
 * occurrence against a bound one — is a different symbol; a caller comparing
 * a TEMPLATE against a subject asks the syntactic question explicitly via
 * `sameSyntactic`.
 *
 * @internal Exported for `BoxedSymbol.isSame`, which handles the top-level
 * symbol-vs-symbol case before `same()` is reached.
 */
export function sameBinding(
  a: Expression & { symbol: string },
  b: Expression & { symbol: string },
  boundA?: BinderMap,
  boundB?: BinderMap,
  syntactic = false
): boolean {
  // Comparing SYNTAX: the names already matched and bindings are not the
  // question. See `sameSyntactic`.
  if (syntactic) return true;

  // Is each occurrence bound by a binder enclosing it ON ITS OWN SIDE? An
  // occurrence counts as bound only when it RESOLVES to that binder: a symbol
  // carrying an outer binding can sit inside the subtree (`.subs()`
  // transplants one without re-canonicalizing), and comparing that by name is
  // the capture this repair prevents. `null` marks a binder that owns the name
  // but not a definition (a `Function`'s parameter list). An occurrence with
  // NO definition denotes the binder — there is nothing else it could mean,
  // and the parser leaves a binding-site symbol raw (the `k` in
  // `\sum_{k=1}^n`) while `ce.box(json)` binds it.
  const ea = boundA?.get(a.symbol);
  const eb = boundB?.get(b.symbol);
  // A free name (`isFreeName()`, `binding-unit.ts`) has no definition, but
  // it is never the variable of a binder: it was not inside a binder when it
  // was boxed.
  const aBound = !isFreeName(a) && isBoundHere(ea, a.valueDefinition);
  const bBound = !isFreeName(b) && isBoundHere(eb, b.valueDefinition);
  // One is its binder's variable and the other is a free reference: different
  // symbols, whatever they are spelled.
  if (aBound !== bBound) return false;
  // Both bound, names already equal: each denotes its own side's binder, and
  // the binders sit at the same position — the same variable.
  if (aBound) return true;

  // Free occurrences: which binding do they refer to? `baseDefinition` covers
  // operator definitions too — a symbol naming a local function has no
  // `valueDefinition`, and reading only that would make two distinct local
  // functions of the same name compare equal.
  //
  // A free name reads the definition that its name resolves to in the
  // current context (`resolvedBaseDefinition()`). When neither side
  // resolves, two free names are the same binding when they have the same
  // home scope; a free name and a raw occurrence are different.
  const ad = resolvedBaseDefinition(a);
  const bd = resolvedBaseDefinition(b);
  if (ad === undefined && bd === undefined && (isFreeName(a) || isFreeName(b)))
    return (
      isFreeName(a) &&
      isFreeName(b) &&
      (a as { _homeScope?: object })._homeScope ===
        (b as { _homeScope?: object })._homeScope
    );

  // Same definition object (or both unbound): the common case, and the only
  // way two same-engine occurrences of one symbol compare — check it before
  // anything that would walk or compare values.
  //
  // A call frame's parameter definition counts as the literal's own binding
  // for that parameter: it is an ACTIVATION of it, and activations are
  // deliberately indistinguishable (§2.1 of the binder-mechanism design). One
  // hop on each side, so the newly-equal pairs are exactly (static binding,
  // its activation) and (two activations of the same binder) — a stored
  // value's free `x` and a frame's `x` stay unequal.
  if (sameBindingDef(ad, bd)) return true;

  // A standard-library symbol is not a binding: `Pi`, `Nothing`, `Sin` denote
  // the same object in every engine, so two ROOT-scope definitions can differ
  // in identity (two engine instances, or an engine restart) while naming the
  // same thing. The root scope of the chain IS the standard library — user
  // globals land in a child scope — so this stays exact: a user symbol that
  // merely shadows a library name resolves to its own (non-root) binding and
  // never reaches this carve-out.
  if (
    ad !== undefined &&
    bd !== undefined &&
    isLibraryBinding(a, ad) &&
    isLibraryBinding(b, bd)
  )
    return true;

  // A user-defined constant compares by what it holds: a constant IS its
  // value, so two definitions can legitimately differ in identity while
  // denoting the same thing. But a constant with NO value has nothing to
  // compare — two unrelated valueless constants that merely share a spelling
  // stay distinct (their definitions already differ, above).
  if (ad?.isConstant && bd?.isConstant) {
    const av = (ad as { value?: Expression }).value;
    const bv = (bd as { value?: Expression }).value;
    if (av === undefined || bv === undefined) return false;
    return same(av, bv);
  }

  // Both sides must agree on being bound, AND on the binding — and the
  // bindings differ here.
  //
  // The lenient form — either side unbound ⇒ equal — was not merely "outside
  // the relation for raw expressions": a CANONICAL expression can CONTAIN raw
  // operands, because a lazy operator holds them un-canonicalized. So a
  // canonical `Map(…)` holding a raw `q` compared equal to canonical `Map(…)`s
  // from two different scopes that were themselves unequal — the transitivity
  // bridge sat inside the domain every dedup key uses.
  //
  // A caller that legitimately compares a TEMPLATE against a bound subject
  // asks for it explicitly (`sameSyntactic`) rather than relying on
  // unboundness as an implicit signal.
  return false;
}

/**
 * The definition that the symbol occurrence or the call `expr` reads: its
 * `baseDefinition`, or, for a free name (`isFreeName()`) or a free call head
 * (`isFreeCallHead()`), the value or operator definition that its name
 * resolves to from its home scope (`freeBinding()`). `undefined` when there
 * is none.
 */
function resolvedBaseDefinition(
  expr: Expression
): BoxedBaseDefinition | undefined {
  if (!isFreeName(expr) && !isFreeCallHead(expr)) return expr.baseDefinition;
  const def = freeBinding(expr);
  if (def === undefined) return undefined;
  return 'value' in def ? def.value : def.operator;
}

/**
 * The activation that the `Function` expression `e` keeps: the parent of
 * the scope of its body, when `e` is a function value
 * (`captureNestedLocals()`, `function-utils.ts`). `undefined` for a
 * function literal and for a value whose body is not scoped.
 */
function keptActivation(e: Expression): Scope | null | undefined {
  if (!isFunction(e, 'Function')) return undefined;
  const scope = e.op1.localScope;
  if (scope === undefined || functionValueTemplateOf(scope) === undefined)
    return undefined;
  return scope.parent;
}

/**
 * Do the two `Function` expressions `a` and `b` read the same activation
 * records? `same()` asks it in addition to the comparison of their
 * structure.
 *
 * A function value has the operands of its literal: two values of one
 * literal have the same structure, and their free symbols the same
 * bindings, but each reads the locals of the activation it keeps. The
 * records that a body reads are those that hold the value of an activated
 * binding of the body (`activationRecordOf()`) on the chain of the kept
 * activation, in the order of the walk of the body. With
 * `let f = (k) => do { let y = k; x => x + y }`, `f(1)` and `f(2)` read
 * different records and are not the same. With `let f = (k) => (x => x + k)`,
 * the end of the call writes the value of `k` in the body, which then reads
 * no record: `f(1)` and `f(1)` are the same.
 *
 * The answer is an equality of a key of each side, so `same()` stays an
 * equivalence relation. When the structure is the same, the bindings read
 * are the same, so two values that keep the same activation read the same
 * records: that case needs no walk.
 */
function sameActivationRecords(a: Expression, b: Expression): boolean {
  const ka = keptActivation(a);
  const kb = keptActivation(b);
  if (ka === kb || !isFunction(a) || !isFunction(b)) return true;
  const ra = activationRecordsRead(a.op1, ka);
  const rb = activationRecordsRead(b.op1, kb);
  return ra.length === rb.length && ra.every((r, i) => r === rb[i]);
}

/**
 * The activation records, on the chain of `activation`, that hold the value
 * of a binding read by a symbol or a call head of `expr`, each once, in the
 * order of the walk. Empty when `activation` is `null` or `undefined`.
 */
function activationRecordsRead(
  expr: Expression,
  activation: Scope | null | undefined,
  result: Map<object, unknown>[] = []
): Map<object, unknown>[] {
  if (!activation) return result;
  if (isSymbol(expr) || isFunction(expr)) {
    const def = resolvedBaseDefinition(expr);
    if (def !== undefined && isActivatedDefinition(def)) {
      const record = activationRecordOf(def, activation);
      if (record !== undefined && !result.includes(record)) result.push(record);
    }
  }
  if (isFunction(expr))
    for (const op of expr.ops) activationRecordsRead(op, activation, result);
  return result;
}

/**
 * Do two calls with the same name denote the same function?
 *
 * A canonical call denotes the definition that its head is bound to, not
 * its name: in a scope where a user function `Sqrt` is declared, the call
 * `Sqrt(y)` boxed there is a call of the user function, and a call
 * `Sqrt(y)` boxed before the declaration is a call of the library
 * function. The two have the same name and operands, but they are not the
 * same expression: `Add` must not merge them into `2·Sqrt(y)`.
 *
 * The head is compared as {@link sameBinding} compares a symbol occurrence
 * of the name:
 *
 * - a head bound by a binder that encloses the call (a parameter `f` in
 *   `Function(f(x), f)`) denotes that binder, on each side: the two heads
 *   are the same when both are bound by a binder at the same position, and
 *   different when only one is;
 * - the same definition, or a call-frame activation of it
 *   (`sameBindingDef()`), is the same function. Two raw calls have no
 *   definition, so they compare by name. A raw call and a bound call are
 *   different, as a raw symbol and a bound symbol are;
 * - two calls that are each a call of the library operator of the name
 *   (`isLibraryOperator()`) are the same: this includes two engines, each
 *   with its own library definition, and a call made before and one made
 *   after `ce.declare(name, patch, { extend: true })` that keeps the library
 *   handlers. Every member of this class denotes the library function, so
 *   the relation stays transitive. A name that a caller library (the
 *   constructor's `libraries` option) defined is not a library operator, so
 *   two engines with different definitions of it give different calls;
 * - two user constants compare by their value.
 *
 * The definition of a call is its operator definition or its value
 * definition (`baseDefinition`): a function declared with
 * `ce.declare(name, 'function')` and then assigned is a value definition,
 * and a function assigned to a new name is an operator definition.
 *
 * The syntactic mode (`sameSyntactic()`) does not call this function, as it
 * does not compare the bindings of symbols. The hash does not read the
 * head binding, so two calls that are not the same can have the same hash.
 */
function sameCallHead(
  a: Expression,
  b: Expression,
  boundA: BinderMap | undefined,
  boundB: BinderMap | undefined
): boolean {
  if (boundA !== undefined || boundB !== undefined) {
    // A free call head is never bound by a binder (`isFreeCallHead()`).
    const aBound =
      !isFreeCallHead(a) &&
      isBoundHere(boundA?.get(a.operator), a.valueDefinition);
    const bBound =
      !isFreeCallHead(b) &&
      isBoundHere(boundB?.get(b.operator), b.valueDefinition);
    if (aBound !== bBound) return false;
    if (aBound) return true;
  }
  // A free call head (`isFreeCallHead()`, `binding-unit.ts`) reads the
  // definition that its name resolves to from the scope it was boxed in
  // (`homeDefinition()` from `_freeHeadScope`), as a free name reads its
  // home scope (`sameBinding()`). When neither side resolves, two free
  // heads are the same function only with the same home scope, and a free
  // head and a raw call are different.
  const ad = resolvedBaseDefinition(a);
  const bd = resolvedBaseDefinition(b);
  if (
    ad === undefined &&
    bd === undefined &&
    (isFreeCallHead(a) || isFreeCallHead(b))
  )
    return (
      isFreeCallHead(a) &&
      isFreeCallHead(b) &&
      (a as { _freeHeadScope?: object })._freeHeadScope ===
        (b as { _freeHeadScope?: object })._freeHeadScope
    );
  if (sameBindingDef(ad, bd)) return true;
  if (ad === undefined || bd === undefined) return false;
  if (isLibraryOperator(a) && isLibraryOperator(b)) return true;
  if (ad.isConstant && bd.isConstant) {
    const av = (ad as { value?: Expression }).value;
    const bv = (bd as { value?: Expression }).value;
    if (av === undefined || bv === undefined) return false;
    return same(av, bv);
  }
  return false;
}

/**
 * Is `def` the standard-library definition of `sym.symbol`?
 *
 * The engine's ROOT scope (the end of the parent chain) holds exactly the
 * standard library; every user declaration — including a top-level one —
 * lands in a child scope. Only reached when the two sides' definitions
 * already differ in identity, so the chain walk is off the hot path.
 */
function isLibraryBinding(
  sym: Expression & { symbol: string },
  def: BoxedBaseDefinition
): boolean {
  let scope = sym.engine.context?.lexicalScope;
  if (scope === undefined) return false;
  // Loose check: the chain terminates with `null` OR `undefined` depending on
  // how the root context was built.
  while (scope.parent != null) scope = scope.parent;
  const binding = scope.bindings.get(sym.symbol);
  if (binding === undefined) return false;
  // A scope binding is a tagged record; `baseDefinition` unwraps it, so
  // compare against both halves. (Inline — `isValueDef`/`isOperatorDef` live
  // in `utils.ts`, whose import would close the cycle `binders.ts` broke.)
  return (
    ('value' in binding && binding.value === def) ||
    ('operator' in binding && binding.operator === def)
  );
}

/**
 * Structural equality that compares symbols by NAME, ignoring bindings.
 *
 * For comparing a TEMPLATE against a subject: a rule pattern is parsed raw so
 * canonicalization cannot collapse its structure or mangle its wildcards,
 * which leaves its literal symbols unbound — the `\pi` of `\pi + a -> 2a`
 * must still match a canonical `π`. That is a question about syntax, not
 * about which binding a symbol denotes, so it gets its own entry point.
 */
export function sameSyntactic(a: Expression, b: Expression): boolean {
  return same(a, b, undefined, undefined, true);
}

/**
 * Structural equality that compares symbols by NAME, and the head of each
 * call by its binding (`sameCallHead()`).
 *
 * For comparing two parts of the same subject that a repeated wildcard
 * captured (`_x` in `Tuple(_x, _x)`). A call of the library `Sqrt` and a
 * call of a user function `Sqrt` are two different values, so their heads
 * are compared by binding. A symbol is compared by name: a part can contain
 * a variable that a scoped node of the subject binds, and that variable
 * has another definition than the same variable in another part. In the
 * canonical `Integrate(Function(Block(x^2), x), Limits(x, 0, 1))`, the `x`
 * of the `Function` and the `x` of `Limits` have different definitions, and
 * the pattern `Integrate(Function(Block(_x^_n), _x), Limits(_x, _a, _b))`
 * must match.
 */
export function sameNamesAndCallHeads(a: Expression, b: Expression): boolean {
  return same(a, b, undefined, undefined, 'heads');
}

/**
 * Structural equality of two operands of `IsSame`, after their escapes.
 *
 * An operand as written is raw: its symbols and call heads have no
 * definition. A value that `Evaluate` inserts is canonical, and its symbols
 * and call heads have one. Both are compared by NAME, as `sameSyntactic()`
 * does. A function value also carries the locals of the call that made it,
 * which its tree does not show: two function values are the same only when
 * they read the same ones (`sameActivationRecords()`).
 *
 * A literal whose canonical form has another structure for the same source
 * (`t => t + 1`, `{a: 1}`, `5 cm`) is the same as its value
 * (`sameLiteralAndValue()`).
 */
export function sameWritten(a: Expression, b: Expression): boolean {
  return same(a, b, undefined, undefined, 'written');
}

/**
 * Compare the raw expression `raw` with the canonical expression `value`,
 * when `raw` is one of the forms below, which canonicalization writes with
 * another structure. `undefined` for any other pair: `same()` then compares
 * the two nodes as they are.
 *
 * | `raw`                               | `value`                    |
 * | ----------------------------------- | -------------------------- |
 * | `Function(body, …)`                 | `Function(Block(body), …)` |
 * | `Dictionary(KeyValuePair(k, v), …)` | a dictionary expression    |
 * | `Quantity(5, "cm")`                 | `Quantity(5, cm)`          |
 * | `Negate(Quantity(5, "cm"))`         | `Quantity(-5, cm)`         |
 * | `Apply(Module(f), …)` (`std::f(…)`) | `f(…)`                     |
 * | `Module(c)` (`std::c`)              | `c`                        |
 *
 * Only a raw expression and a canonical one are compared this way. Two raw
 * expressions are compared as written, so `t => t + 1` and
 * `t => do { t + 1 }` are different, although each is the same as its value.
 */
function sameLiteralAndValue(
  raw: Expression,
  value: Expression
): boolean | undefined {
  if (!isFunction(raw)) return undefined;

  if (isDictionary(value)) {
    if (raw.operator !== 'Dictionary') return undefined;
    const entries = writtenEntries(raw.ops);
    if (entries === undefined || entries.size !== value.keys.length)
      return false;
    for (const [key, x] of entries) {
      const y = value.get(key);
      if (y === undefined || !sameWritten(x, y)) return false;
    }
    return true;
  }

  if (isSymbol(value)) {
    if (raw.operator !== 'Module' || raw.nops !== 1) return undefined;
    const def = value.baseDefinition;
    return (
      isSymbol(raw.op1, value.symbol) &&
      def !== undefined &&
      isLibraryBinding(value, def)
    );
  }

  if (!isFunction(value)) return undefined;

  if (raw.operator === 'Function' && value.operator === 'Function') {
    const block = value.op1;
    if (
      raw.op1.operator === 'Block' ||
      !isFunction(block, 'Block') ||
      block.nops !== 1
    )
      return undefined;
    return (
      sameActivationRecords(raw, value) &&
      sameWritten(raw.op1, block.op1) &&
      sameWrittenOperands(raw.ops.slice(1), value.ops.slice(1))
    );
  }

  if (value.operator === 'Quantity' && isLibraryOperator(value))
    return sameQuantityLiteral(raw, value.ops);

  const call = qualifiedCall(raw);
  if (call === undefined) return undefined;
  if (call.name !== value.operator || !isLibraryOperator(value)) return false;
  // The elements of `std::set(2, 1)` are not ordered.
  if (
    isUnorderedSet(call.name, call.ops) &&
    isUnorderedSet(value.operator, value.ops)
  )
    return (
      call.ops.length === value.nops &&
      sameUnordered(call.ops, value.ops, undefined, undefined, 'written')
    );
  return sameWrittenOperands(call.ops, value.ops);
}

/** Are the operands `xs` and `ys` the same, pair by pair, as written? */
function sameWrittenOperands(
  xs: ReadonlyArray<Expression>,
  ys: ReadonlyArray<Expression>
): boolean {
  return xs.length === ys.length && xs.every((x, i) => sameWritten(x, ys[i]));
}

/** The name and the operands of `Apply(Module(f), …)`, the call of a library
 * function by its qualified name. A name of a file module (`Module(f, id)`)
 * is not one. */
function qualifiedCall(
  x: Expression
): { name: string; ops: ReadonlyArray<Expression> } | undefined {
  if (!isFunction(x, 'Apply')) return undefined;
  const callee = x.op1;
  if (!isFunction(callee, 'Module') || callee.nops !== 1) return undefined;
  if (!isSymbol(callee.op1)) return undefined;
  return { name: callee.op1.symbol, ops: x.ops.slice(1) };
}

/** The entries of a raw `Dictionary` call by key, or `undefined` when an
 * operand is not a key and a value (`Spread(d)`). The last entry of a key is
 * kept, as `BoxedDictionary` does. */
function writtenEntries(
  ops: ReadonlyArray<Expression>
): Map<string, Expression> | undefined {
  const entries = new Map<string, Expression>();
  for (const op of ops) {
    if (!isFunction(op) || op.nops !== 2) return undefined;
    if (!['KeyValuePair', 'Tuple', 'Pair'].includes(op.operator))
      return undefined;
    const key = op.op1;
    if (isString(key)) entries.set(key.string, op.op2);
    else if (isSymbol(key)) entries.set(key.symbol, op.op2);
    else return undefined;
  }
  return entries;
}

/**
 * `sameLiteralAndValue()` for the operands `value` of a canonical call of the
 * library `Quantity`. The raw call has the unit as a string (`5 cm` is
 * `Apply(Module(Quantity), 5, "cm")`), and the canonical one as a unit
 * expression. The sign of `-5 cm` is outside the raw call and in the
 * magnitude of the value.
 */
function sameQuantityLiteral(
  raw: Expression,
  value: ReadonlyArray<Expression>
): boolean | undefined {
  const negated = isFunction(raw, 'Negate') && raw.nops === 1;
  const quantity = negated ? raw.op1 : raw;
  const call = isFunction(quantity, 'Quantity')
    ? { name: 'Quantity', ops: quantity.ops }
    : qualifiedCall(quantity);
  if (call?.name !== 'Quantity') return undefined;
  if (call.ops.length !== 2 || value.length !== 2) return false;

  let [magnitude, unit] = call.ops;
  if (negated) {
    if (!isNumber(magnitude)) return false;
    magnitude = magnitude.neg();
  }
  if (!sameWritten(magnitude, value[0])) return false;

  if (isString(unit)) {
    // The `Quantity` handler reads the string and gives the unit expression.
    const ce = unit.engine;
    const q = libraryFunction(ce, 'Quantity', [ce.One, unit]);
    if (!isFunction(q, 'Quantity') || q.nops !== 2) return false;
    unit = q.op2;
  }
  return sameWritten(unit, value[1]);
}

/**
 * The bindings that `same()` compares, in addition to the structure and the
 * names:
 *
 * - `false`: the binding of each symbol and of each call head (`isSame`);
 * - `'value'`: as for `false`, except inside a library quotation;
 * - `'heads'`: the binding of each call head only; symbols are compared by
 *   name (`sameNamesAndCallHeads()`);
 * - `'written'`: no binding, but the locals that a function value reads; a
 *   raw literal is the same as its canonical value (`sameWritten()`);
 * - `true`: no binding (`sameSyntactic()`).
 */
type SameMode = boolean | 'heads' | 'value' | 'written';

/** Does `mode` compare the head of a call by its name only? */
function headsByName(mode: SameMode): boolean {
  return mode === true || mode === 'written';
}

/** Compare evaluated values, including quotations nested in collections.
 * Keep binding-sensitive host identity for internal keys and deduplication.
 * A double and a number of another value are two values, as in
 * `isSameValue()`, although `isSame()` matches them. */
export function sameValue(a: Expression, b: Expression): boolean {
  const matched = isFunction(a)
    ? same(a, b, undefined, undefined, 'value')
    : a.isSame(b);
  return matched && !pairsUnequalNumbers(a, b);
}

/**
 * Do the heads of `a` and `b` allow them to be the same integer sequence,
 * when at least one of them is a finite `Range` of integers?
 *
 * Two calls with the same name follow the rule of the other calls
 * (`sameCallHead()`). A `Range` and a call of another name (a `List`) can
 * be the same only when both are raw calls, or both are calls of the
 * library operator of their name (`isLibraryOperator()`). Thus the library
 * `Range(1, 3)` is the same as the library `[1, 2, 3]`, a raw `Range(1, 3)`
 * is the same as a raw `[1, 2, 3]`, and no member of one of these two
 * classes is the same as a member of the other, or as a call of a user
 * function named `Range` or `List`. Without this test, the library
 * `Range(1, 3)` would be the same as both a raw and a canonical
 * `[1, 2, 3]`, which are not the same: the relation would not be
 * transitive.
 */
function sameRangeHead(
  a: Expression,
  b: Expression,
  boundA: BinderMap | undefined,
  boundB: BinderMap | undefined
): boolean {
  if (a.operator === b.operator) return sameCallHead(a, b, boundA, boundB);
  if (
    isBoundHere(boundA?.get(a.operator), a.valueDefinition) ||
    isBoundHere(boundB?.get(b.operator), b.valueDefinition)
  )
    return false;
  const ad = a.baseDefinition;
  const bd = b.baseDefinition;
  if (ad === undefined || bd === undefined) return ad === bd;
  return isLibraryOperator(a) && isLibraryOperator(b);
}

/** What a node binds: name → its definition, or `null` when the binder names
 * the variable without owning its definition. See `boundVariableBindings`. */
type BinderMap = ReadonlyMap<string, BoxedValueDefinition | null>;

/**
 * Does an occurrence denote the enclosing binder?
 *
 * `entry` is what the binder holds for that name (`undefined` = it does not
 * bind the name at all; `null` = it names the variable without owning a
 * definition). `def` is the occurrence's own binding.
 */
function isBoundHere(
  entry: BoxedValueDefinition | null | undefined,
  def: BoxedValueDefinition | undefined
): boolean {
  if (entry === undefined) return false; // not bound by this binder
  if (entry === null) return true; // binder owns the name, not a definition
  if (def === undefined) return true; // raw occurrence: nothing else it can mean
  return entry === def;
}

/** Merge an enclosing binder map with the one a node introduces. */
function extendBinders(
  outer: BinderMap | undefined,
  inner: BinderMap | undefined
): BinderMap | undefined {
  if (inner === undefined) return outer;
  if (outer === undefined) return inner;
  const merged = new Map(outer);
  for (const [k, v] of inner) merged.set(k, v);
  return merged;
}

/**
 * Structural equality of boxed expressions, up to BINDING IDENTITY.
 *
 * NOT alpha-equivalence: bound occurrences are compared by NAME, so renaming
 * a bound variable changes the answer — `(x ↦ x+1)` ≠ `(y ↦ y+1)`, exactly as
 * in SymPy (`==`) and Mathematica (`SameQ`). What is quotiented is only the
 * IDENTITY of the binding objects for identically-named bound variables (the
 * re-boxing case). If rename-invariance is ever added, `BoxedFunction.hash`
 * must become alpha-invariant first — it folds bound-variable NAMES, and
 * rename-invariant equality over name-keyed hashing silently breaks every
 * hash consumer (`match.ts` anchor bucketing).
 *
 * Two symbols are the same symbol when they share a name AND denote the same
 * binding. A name alone is not identity: since scopes were introduced, the
 * same spelling can name different bindings (a call frame's parameter `x` and
 * a stored value's free `x`), and treating them as one is what let a frame
 * capture a value's free symbols and let `Add` merge two unrelated `x` terms
 * into `2x`. See docs/SCOPING-MODEL.md.
 *
 * Two calls are the same call when they have the same name, the same
 * operands, and heads that denote the same binding (`sameCallHead()`): a
 * call of the library `Sqrt` and a call of a user function `Sqrt` with the
 * same operands are different, so `Add` does not merge them into
 * `2·Sqrt(y)`. A raw call and a bound call are different, as a raw symbol
 * and a bound symbol are. The hash reads only the name of the head.
 *
 * `bound` carries the names bound by binders ENCLOSING the current position
 * (a `Function`'s parameters, a scoped `Block`/`Sum`/`Comprehension`'s local
 * bindings). A bound occurrence is compared by NAME only: it denotes its
 * binder, not a scope, so re-boxing or reparsing an expression — which mints
 * fresh binding objects for every bound variable — must not change the
 * answer (`serialization.test.ts`, "Bound-variable identity across
 * re-boxing"). Only FREE occurrences ask which binding they refer to.
 *
 * The set is allocated lazily, so comparing binder-free expressions — the hot
 * path, via `Terms.find` — costs exactly what it did before.
 *
 * ### Contract: an equivalence relation
 *
 * Reflexive, symmetric and transitive — unconditionally, for every operand.
 * A symbol's assigned value is NEVER dereferenced: `isSame` is strictly
 * syntactic, so `x := 1` leaves `x.isSame(1)` false, exactly like
 * `x.isSame(y)` with `y := 1`. (Value equality is the `Equal`/`.isEqual()`
 * tier; identity in the free variables is `.isIdenticallyEqual()`.) Any
 * dedup key is therefore safe, including a set mixing symbols and values.
 *
 * An earlier revision exempted RAW operands, on the reasoning that they carry
 * no bindings and so can only be compared syntactically. That broke
 * transitivity even between two CANONICAL expressions: a lazy operator holds
 * its operands un-canonicalized, so a canonical `Map(…)` containing a raw `q`
 * compared equal to canonical `Map(…)`s from two different scopes that were
 * themselves unequal. The bridge sat inside the domain every dedup key uses
 * (`Terms.find`'s like-term collection, the assumptions `ExpressionMap`).
 *
 * Comparing a TEMPLATE against a subject — a rule pattern is raw by
 * necessity — is now an explicit mode (`sameSyntactic`) rather than an
 * implicit consequence of unboundness.
 *
 * The `'written'` mode (`sameWritten()`) is reflexive and symmetric but not
 * transitive: a value is the same as each raw literal that gives it, and two
 * such literals can be different. It is not a key for a hash table.
 *
 * `syntactic` selects the bindings that are compared ({@link SameMode}).
 */
export function same(
  a: Expression,
  b: Expression,
  boundA?: BinderMap,
  boundB?: BinderMap,
  syntactic: SameMode = false
): boolean {
  if (a === b) return true;

  // An OBJECT is compared by reference identity, unconditionally: it is the
  // one mutable kind, so two objects that are equal by contents now can differ
  // a moment later, and "are these the same object" is the only question whose
  // answer stays true. Reaching the structural branches below would answer
  // `true` for two distinct objects with equal slots. Having already failed
  // the `a === b` fast path, the answer here is always `false`; it is written
  // as the identity comparison because that is the rule, not the outcome.
  // A mutable array is compared the same way, for the same reason.
  if (isObjectOrArray(a) || isObjectOrArray(b))
    return (a as Expression) === (b as Expression);

  // The binder maps are not passed on: this mode does not read them.
  if (syntactic === 'written' && a.isCanonical !== b.isCanonical) {
    const result = a.isCanonical
      ? sameLiteralAndValue(b, a)
      : sameLiteralAndValue(a, b);
    if (result !== undefined) return result;
  }

  // A symbol is compared as a symbol, never as its value: exactly one operand
  // being a symbol falls through to the type-mismatch branches below and is
  // `false`.

  // A finite `Range` of integers and the `List` literal of its integers are
  // the same element: `Range(1, 3)`, `Range(1, 3, 1)` and `[1, 2, 3]` are all
  // the same (`integerRangeElements`). `BoxedFunction.hash` gives such a
  // range the hash of that list. The heads follow the rule of the function
  // branch below (`sameRangeHead()`).
  if (a.operator === 'Range' || b.operator === 'Range') {
    const ra = integerRangeElements(a);
    const rb = integerRangeElements(b);
    if (ra !== undefined || rb !== undefined) {
      // The elements first: most comparisons with a range fail there, and
      // the head test reads definitions.
      if (!sameIntegerSequence(a, ra, b, rb)) return false;
      return headsByName(syntactic) || sameRangeHead(a, b, boundA, boundB);
    }
  }

  //
  // BoxedFunction
  // Operator and operands must match
  //
  if (isFunction(a)) {
    if (a.operator !== b.operator) return false;
    if (!isFunction(b)) return false;
    if (a.nops !== b.nops) return false;
    if (
      pairResults !== undefined &&
      boundA === undefined &&
      boundB === undefined
    ) {
      const known = knownPairResult(a, b, syntactic);
      if (known !== undefined) return known;
    }
    if (!headsByName(syntactic) && !sameCallHead(a, b, boundA, boundB))
      return false;
    // A quotation compares the syntax it contains. MathJSON can bind the
    // leaves of Hold while a computed quotation carries raw leaves. Compare
    // both by name, keeping the binding check on Hold itself above.
    if (
      syntactic === 'value' &&
      a.operator === 'Hold' &&
      a.nops === 1 &&
      isLibraryOperator(a) &&
      isLibraryOperator(b)
    )
      return sameSyntactic(a.op1, b.op1);
    // Two function values of one literal are the same only when they read
    // the same activation records (`sameActivationRecords()`). The modes
    // `true` and `'heads'` do not compare them.
    if (
      syntactic !== true &&
      syntactic !== 'heads' &&
      a.operator === 'Function' &&
      !sameActivationRecords(a, b)
    )
      return false;
    // Two store-backed lists (`ce.list()`) compare their numbers directly,
    // without boxing: an element is the same when both are `NaN` or when
    // they are `===` (a store never holds `-0`). This is `BoxedNumber.isSame`
    // restricted to machine numbers. A list with a store against one
    // without falls through to the operand walk, which boxes the store.
    const storeA = a._numericStore;
    const storeB = b._numericStore;
    if (storeA !== undefined && storeB !== undefined) {
      for (let i = 0; i < storeA.length; i++) {
        const x = storeA[i];
        const y = storeB[i];
        if (x !== y && !(Number.isNaN(x) && Number.isNaN(y))) return false;
      }
      return true;
    }
    // What this node binds shadows any outer binding of the same name for the
    // whole subtree. Tracked PER SIDE: `a` and `b` mint their own definitions
    // for the same bound variable (re-boxing does exactly that), so a single
    // shared set would be asymmetric — `same(a,b)` could differ from
    // `same(b,a)`, breaking the equivalence relation this is a key for.
    const innerA = extendBinders(boundA, boundVariableBindings(a));
    const innerB = extendBinders(boundB, boundVariableBindings(b));
    // The elements of a set literal are not ordered: `Set(2, 1)` is the same
    // as `Set(1, 2)`. `isUnorderedSet` is the test `hash` uses too.
    return sameOperandsOf(a, b, boundA, boundB, innerA, innerB, syntactic);
  }

  //
  // BoxedNumber
  //
  if (isNumber(a)) {
    if (!isNumber(b)) return false;
    const av = a.numericValue;
    const bv = b.numericValue;
    if (av === bv) return true;
    // Two NaN literals are structurally the same number leaf, whether or not
    // they happen to be the same interned object. `isSame` is a dedup/matching
    // key and must stay an equivalence relation (reflexive on NaN), so it
    // cannot inherit IEEE's `NaN !== NaN` — otherwise `NaN === NaN` in Epsil
    // answers `True` or `False` depending only on whether the operands carried
    // `sourceOffsets` metadata (which defeats interning). This mirrors the
    // explicit NaN check in the primitive overload of `BoxedNumber.isSame`
    // (#15). Tolerant `Equal` is unaffected and keeps IEEE semantics.
    const aNaN = typeof av === 'number' ? Number.isNaN(av) : av.isNaN;
    const bNaN = typeof bv === 'number' ? Number.isNaN(bv) : bv.isNaN;
    if (aNaN || bNaN) return aNaN && bNaN;
    // An exact operand is rounded at this precision. The pair reads one
    // precision whatever its order, so that `isSame` stays symmetric for two
    // numbers of engines with different precisions.
    const prec = Math.max(a.engine.precision, b.engine.precision);
    if (typeof av === 'number') {
      if (typeof bv === 'number') return av === bv;
      return bv.eq(av, prec);
    }
    return av.eq(bv, prec);
  }

  //
  // BoxedString and BoxedCharacter
  //
  // The two kinds BRIDGE: a character and a one-cluster string holding the
  // same content are the same VALUE, so they compare equal in both directions
  // (and `BoxedCharacter.hash` uses `BoxedString`'s formula so hashing agrees).
  // This is a value law — two values with identical scalar sequences are equal
  // — not a type conversion: `f(c: character)` still refuses a `string`-TYPED
  // argument. Without it, `c == "a"`, `"a" in "abc"` and `IndexOf("abc", "b")`
  // would each need their own narrowing hook, since all of them reduce to
  // `isSame`. See `docs/STRING_ROADMAP.md`
  // (decision D5).
  if (isString(a) || isString(b) || isCharacter(a) || isCharacter(b)) {
    const sa = isString(a) || isCharacter(a) ? a.string : undefined;
    const sb = isString(b) || isCharacter(b) ? b.string : undefined;
    if (sa === undefined || sb === undefined) return false;
    return sa === sb;
  }

  //
  // BoxedSymbol
  //
  if (isSymbol(a) || isSymbol(b)) {
    if (!isSymbol(a) || !isSymbol(b)) return false;
    if (a.symbol !== b.symbol) return false;
    return sameBinding(
      a,
      b,
      boundA,
      boundB,
      headsByName(syntactic) || syntactic === 'heads'
    );
  }

  // (No tensor special case: tensor values are canonical `List` function
  // expressions, so the function-expression branch above already compares
  // them structurally, operand by operand.)

  //
  // BoxedDictionary
  // Two dictionaries are structurally equal when they have the same key set and
  // recursively-same values. Keys are compared order-insensitively (a
  // dictionary is a keyed collection, so entry order is not significant). This
  // also makes `.json` round-trips verifiable for dictionaries (RT-P1-2);
  // without it `same()` fell through to `false` for any two distinct dict
  // objects, even structurally identical ones.
  //
  if (isDictionary(a)) {
    if (!isDictionary(b)) return false;
    const aKeys = a.keys;
    if (aKeys.length !== b.keys.length) return false;
    for (const key of aKeys) {
      const bValue = b.get(key);
      if (bValue === undefined) return false;
      if (!same(a.get(key)!, bValue, boundA, boundB, syntactic)) return false;
    }
    return true;
  }

  return false;
}

/**
 * The answer of `same()` for a pair of function expressions that no binder
 * encloses, during the current walk, with the mode of that comparison: the
 * answer depends on the two expressions and the mode only.
 */
type PairResult = { syntactic: SameMode; result: boolean };

/** The function nodes that a walk compares before it remembers its pairs. */
const MEMO_AFTER_VISITS = 64;

/** Is a walk of operands by `same()` in progress? */
let walkActive = false;

/** The function nodes whose operands the current walk compared. */
let walkVisits = 0;

/**
 * The answers of the current walk for pairs of function expressions, keyed
 * by the first expression, then by the second. `undefined` until the walk
 * has compared `MEMO_AFTER_VISITS` function nodes.
 *
 * An expression can hold the same node at several places (a DAG), and the
 * number of paths to a node can grow as 2^depth: a loop that reads the
 * value of the pass before twice makes such a value. Two such expressions
 * built separately are distinct objects with the same structure, so the
 * `a === b` exit does not stop the walk at a shared node, and the walk
 * follows each path (CE-2158). With the memo, each pair of nodes is compared
 * once. An unequal answer is kept too: `sameUnordered()` tries several
 * candidates, and a failed candidate does not end the walk. The memo lives
 * for one outermost call only: a binding can change between two calls, and
 * an expression is immutable during one.
 *
 * Only a pair that no binder encloses (no binder maps) is kept: the answer
 * for a pair inside a binder depends on the binder maps, and a binder node
 * makes new maps for its operands at each visit (`extendBinders()`), so a
 * key with the maps would rarely match and would grow the list of each
 * pair. Inside a binder, a shared node is compared once for each path, as
 * before.
 */
let pairResults: Map<Expression, Map<Expression, PairResult[]>> | undefined;

/** The answer kept for `a` and `b` in the mode `syntactic`, if any. Each
 * pair has at most one entry per mode. */
function knownPairResult(
  a: Expression,
  b: Expression,
  syntactic: SameMode
): boolean | undefined {
  const results = pairResults?.get(a)?.get(b);
  if (results === undefined) return undefined;
  for (const r of results) if (r.syntactic === syntactic) return r.result;
  return undefined;
}

/**
 * Compare the operands of the function expressions `a` and `b`, which have
 * the same operator, operand count and head. `innerA` and `innerB` are the
 * binder maps of the operands; `boundA` and `boundB` those of `a` and `b`:
 * the memo of pairs (`pairResults`) keeps the answer only when both are
 * `undefined`.
 *
 * The outermost call starts a walk and ends it, also on an exception. The
 * hot path (`Terms.find`, small expressions) compares fewer than
 * `MEMO_AFTER_VISITS` nodes and allocates nothing.
 */
function sameOperandsOf(
  a: Expression & { ops: ReadonlyArray<Expression> },
  b: Expression & { ops: ReadonlyArray<Expression> },
  boundA: BinderMap | undefined,
  boundB: BinderMap | undefined,
  innerA: BinderMap | undefined,
  innerB: BinderMap | undefined,
  syntactic: SameMode
): boolean {
  if (!walkActive) {
    walkActive = true;
    try {
      return compareOperands(a, b, boundA, boundB, innerA, innerB, syntactic);
    } finally {
      walkActive = false;
      walkVisits = 0;
      pairResults = undefined;
    }
  }
  walkVisits += 1;
  if (pairResults === undefined && walkVisits > MEMO_AFTER_VISITS)
    pairResults = new Map();
  const result = compareOperands(
    a,
    b,
    boundA,
    boundB,
    innerA,
    innerB,
    syntactic
  );
  if (
    pairResults !== undefined &&
    boundA === undefined &&
    boundB === undefined
  ) {
    let byB = pairResults.get(a);
    if (byB === undefined) pairResults.set(a, (byB = new Map()));
    const entry = { syntactic, result };
    const results = byB.get(b);
    if (results === undefined) byB.set(b, [entry]);
    else results.push(entry);
  }
  return result;
}

function compareOperands(
  a: Expression & { ops: ReadonlyArray<Expression> },
  b: Expression & { ops: ReadonlyArray<Expression> },
  boundA: BinderMap | undefined,
  boundB: BinderMap | undefined,
  innerA: BinderMap | undefined,
  innerB: BinderMap | undefined,
  syntactic: SameMode
): boolean {
  // The elements of a set literal are not ordered: `Set(2, 1)` is the same
  // as `Set(1, 2)`. `isUnorderedSet` is the test `hash` uses too.
  if (isUnorderedSet(a.operator, a.ops) && isUnorderedSet(b.operator, b.ops))
    return sameUnordered(a.ops, b.ops, innerA, innerB, syntactic);
  // The body is in the scope of every index of the node, and most nodes bind
  // no name that a binder around them binds.
  if (!hidesOuterName(boundA, innerA) && !hidesOuterName(boundB, innerB))
    return a.ops.every((x, i) => same(x, b.ops[i], innerA, innerB, syntactic));
  // A clause is outside the scope of the index of a later clause, and its
  // bounds are outside the scope of its own index. In `∫₀¹∫₀ˣ √x dx dx`, the
  // bound `x` is the variable of the outer integral, so it is compared with
  // what the binders around `a` and `b` bind.
  const bindersA = declaredBinders(a, 'post');
  const bindersB = declaredBinders(b, 'post');
  return a.ops.every((x, i) => {
    const y = b.ops[i];
    // The point and the order of a `Series` are outside the scope of its
    // variable.
    const clauseA =
      i >= (bindersA?.scopeEnd ?? Infinity)
        ? boundA
        : withOuterNames(innerA, boundA, laterNames(bindersA, i));
    const clauseB =
      i >= (bindersB?.scopeEnd ?? Infinity)
        ? boundB
        : withOuterNames(innerB, boundB, laterNames(bindersB, i));
    const partsA = outsidePartsAt(a, i, bindersA);
    const partsB = outsidePartsAt(b, i, bindersB);
    const outsideA = withOuterNames(clauseA, boundA, partsA?.names ?? []);
    const outsideB = withOuterNames(clauseB, boundB, partsB?.names ?? []);
    const sameParts = (
      x: Expression,
      y: Expression,
      pathsA: OutsideParts['paths'],
      pathsB: OutsideParts['paths']
    ): boolean => {
      const isOutsideA = pathsA.some((path) => path.length === 0);
      const isOutsideB = pathsB.some((path) => path.length === 0);
      const isWhole = pathsA.length === 0 && pathsB.length === 0;
      if (
        isOutsideA ||
        isOutsideB ||
        isWhole ||
        !isFunction(x) ||
        !isFunction(y)
      )
        return same(
          x,
          y,
          isOutsideA ? outsideA : clauseA,
          isOutsideB ? outsideB : clauseB,
          syntactic
        );
      return (
        x.operator === y.operator &&
        x.nops === y.nops &&
        (headsByName(syntactic) || sameCallHead(x, y, clauseA, clauseB)) &&
        x.ops.every((op, j) =>
          sameParts(op, y.ops[j], partsBelow(pathsA, j), partsBelow(pathsB, j))
        )
      );
    };
    return sameParts(x, y, partsA?.paths ?? [], partsB?.paths ?? []);
  });
}

/** Does a node bind a name that a binder around it binds? `outer` is what the
 * binders around the node bind, and `inner` the same map with the names of the
 * node (`extendBinders()`). */
function hidesOuterName(
  outer: BinderMap | undefined,
  inner: BinderMap | undefined
): boolean {
  if (outer === undefined || outer === inner) return false;
  for (const [name, def] of outer) if (inner?.get(name) !== def) return true;
  return false;
}

/** The names of the node of `binders` that its operand `i` does not see: the
 * indexes of the later clauses. */
function laterNames(binders: DeclaredBinders | undefined, i: number): string[] {
  if (binders === undefined || i < binders.firstClause) return [];
  return [...binders.visibleFrom]
    .filter(([, from]) => from > i)
    .map(([name]) => name);
}

/** The map `inner` where each of the names `names` has its entry of `outer`. */
function withOuterNames(
  inner: BinderMap | undefined,
  outer: BinderMap | undefined,
  names: readonly string[]
): BinderMap | undefined {
  if (names.length === 0 || inner === undefined) return inner;
  const result = new Map(inner);
  for (const name of names) {
    const entry = outer?.get(name);
    if (entry === undefined) result.delete(name);
    else result.set(name, entry);
  }
  return result;
}

/**
 * Are `a` and `b` the same sequence of integers, when at least one of them
 * is a finite `Range` of integers (`ra` or `rb`, from
 * `integerRangeElements`)? The other one is the same when it is a range with
 * the same elements, or a `List` literal whose elements are exactly the
 * integers of the range, in the same order.
 */
function sameIntegerSequence(
  a: Expression,
  ra: { start: number; step: number; count: number } | undefined,
  b: Expression,
  rb: { start: number; step: number; count: number } | undefined
): boolean {
  if (ra !== undefined && rb !== undefined) {
    if (ra.count !== rb.count) return false;
    if (ra.count === 0) return true;
    if (ra.start !== rb.start) return false;
    return ra.count === 1 || ra.step === rb.step;
  }
  const r = (ra ?? rb)!;
  const list = ra === undefined ? a : b;
  if (!isFunction(list, 'List') || list.nops !== r.count) return false;
  let k = r.start;
  for (const op of list.ops) {
    if (!isNumber(op) || op.im !== 0 || !op.isInteger || op.re !== k)
      return false;
    k += r.step;
  }
  return true;
}

/**
 * Do `xs` and `ys` hold the same elements, in any order, each element as many
 * times on one side as on the other (multiset equality under `same`)?
 *
 * The two arrays have the same length. A canonical `Set` has no two `same`
 * elements (its canonical handler removes them), so for canonical sets this
 * is set equality. A raw `Set` keeps its duplicates, and comparing the
 * counts keeps `isSame` syntactic: `Set(1, 1)` and `Set(1)` are different
 * expressions, as their operand counts are different.
 *
 * The cost is linear in the number of elements when their hashes are
 * distinct. The leading elements that match by position are consumed first
 * (the common case is two copies of the same set). The other elements of
 * `ys` go in buckets by hash: two `same` elements always have the same hash,
 * so an element of `xs` is compared only with the elements of its bucket.
 * Taking the first `same` element of the bucket is correct because `same` is
 * an equivalence relation: any two candidates that are `same` as one element
 * are `same` as each other, so the choice cannot prevent a later match.
 *
 * None of this holds in the `'written'` mode: when the elements do not all
 * match by position, `sameUnorderedWritten()` compares them.
 */
function sameUnordered(
  xs: ReadonlyArray<Expression>,
  ys: ReadonlyArray<Expression>,
  boundA: BinderMap | undefined,
  boundB: BinderMap | undefined,
  syntactic: SameMode
): boolean {
  const n = xs.length;
  let start = 0;
  while (start < n && same(xs[start], ys[start], boundA, boundB, syntactic))
    start += 1;
  if (start === n) return true;
  if (syntactic === 'written') return sameUnorderedWritten(xs, ys);
  const buckets = new Map<number, Expression[]>();
  for (let i = start; i < n; i++) {
    const y = ys[i];
    const bucket = buckets.get(y.hash);
    if (bucket === undefined) buckets.set(y.hash, [y]);
    else bucket.push(y);
  }
  for (let i = start; i < n; i++) {
    const x = xs[i];
    const bucket = buckets.get(x.hash);
    if (bucket === undefined) return false;
    const j = bucket.findIndex((y) => same(x, y, boundA, boundB, syntactic));
    if (j < 0) return false;
    // Remove the matched element: each element of `ys` matches once.
    bucket[j] = bucket[bucket.length - 1];
    bucket.pop();
  }
  return true;
}

/**
 * `sameUnordered()` in the `'written'` mode, where a raw literal is the same
 * as its canonical value (`sameLiteralAndValue()`). Two things differ from
 * the other modes:
 *
 * - The two can have different hashes, so only numbers, strings and symbols
 *   go in buckets by hash. The other elements share one bucket, where the
 *   elements with the same hash are compared first.
 * - One value can be the same as two raw literals that are different, so the
 *   first match of an element can be the only match of a later one. An
 *   element with no free match takes the match of another element when that
 *   one has another match (an augmenting path of a bipartite matching). The
 *   answer does not depend on the order of the elements.
 */
function sameUnorderedWritten(
  xs: ReadonlyArray<Expression>,
  ys: ReadonlyArray<Expression>
): boolean {
  const key = (x: Expression): number => {
    // `std::pi` is the same as the symbol `Pi`.
    if (isFunction(x, 'Module') && x.nops === 1) return x.op1.hash;
    return isFunction(x) || isDictionary(x) ? 0 : x.hash;
  };
  const buckets = new Map<number, number[]>();
  for (const [j, y] of ys.entries()) {
    const bucket = buckets.get(key(y));
    if (bucket === undefined) buckets.set(key(y), [j]);
    else bucket.push(j);
  }
  // The current matching, by index: `matchOfX[i]` is the match in `ys` of
  // `xs[i]`, and `matchOfY[j]` the match in `xs` of `ys[j]`.
  const matchOfX: (number | undefined)[] = [];
  const matchOfY: (number | undefined)[] = [];
  const freeMatch = (x: Expression, bucket: number[], sameHash: boolean) =>
    bucket.find(
      (j) =>
        matchOfY[j] === undefined &&
        (ys[j].hash === x.hash) === sameHash &&
        sameWritten(x, ys[j])
    );
  // The search is a loop, not a recursion: a path can be as long as the set.
  const findMatch = (start: number): boolean => {
    // For each element of `ys` that the search reached, the element of `xs`
    // that can take it.
    const takenBy = new Map<number, number>();
    const queue = [start];
    for (const i of queue) {
      const x = xs[i];
      const bucket = buckets.get(key(x)) ?? [];
      let j = freeMatch(x, bucket, true) ?? freeMatch(x, bucket, false);
      if (j === undefined) {
        for (const k of bucket) {
          if (takenBy.has(k) || !sameWritten(x, ys[k])) continue;
          takenBy.set(k, i);
          queue.push(matchOfY[k]!);
        }
        continue;
      }
      // Move each match along the path, back to `start`.
      for (let taker: number | undefined = i; j !== undefined;) {
        const previous: number | undefined = matchOfX[taker!];
        matchOfX[taker!] = j;
        matchOfY[j] = taker;
        j = previous;
        taker = j === undefined ? undefined : takenBy.get(j);
      }
      return true;
    }
    return false;
  };
  return xs.every((_, i) => findMatch(i));
}

/** Whether two symbols of the same name are the same thing. Two function values
 * can be two functions: after `let h = f` and a new `f`, the values of `h` and
 * `f` both have the name `f`. */
function isSameOfName(
  a: Expression & SymbolInterface,
  b: Expression & SymbolInterface
): boolean {
  const isValue = (x: Expression) =>
    (x as { _isFunctionValue?: boolean })._isFunctionValue === true;
  return !(isValue(a) || isValue(b)) || a.isSame(b);
}

/**
 * Arithmetic equality of two boxed expressions.
 *
 * The cheap tier, backing `=` (`Equal`) and `.isEqual()`: evaluate the
 * operands, then compare structurally (`isSame`), then — when neither side
 * has unknowns — check that their difference is zero within the engine
 * tolerance. Anything still undecided (in particular, a comparison with free
 * variables) is **inert**: `undefined`, not `false`. No expand, no simplify,
 * no stochastic sampling.
 *
 * Proving an identity in the free variables (`sin²x + cos²x = 1`) is the
 * prover tier's job: see `eqIdentical()` / `.isIdenticallyEqual()`. In
 * general it is impossible to always prove equality
 * ([Richardson's theorem](https://en.wikipedia.org/wiki/Richardson%27s_theorem)).
 */
export function eq(
  a: Expression,
  inputB: number | Expression
): boolean | undefined {
  return eqImpl(a, inputB, false);
}

/**
 * Identity of two boxed expressions in all their free variables.
 *
 * This is the "prover" tier: in addition to everything `eq()` does, the free
 * variable machinery (stochastic sampling at random sample points, then a
 * symbolic expand+simplify proof) is engaged. Three-valued: a stochastic
 * disagreement degrades to `undefined` rather than a definitive `false`.
 */
export function eqIdentical(
  a: Expression,
  inputB: number | Expression
): boolean | undefined {
  return eqImpl(a, inputB, true);
}

/**
 * `eqIdentical()` with a third outcome, for a host that must tell a wrong
 * answer from one that the engine could not decide: two expressions that
 * have finite values that differ at a point of their free variables are
 * `'different'`, with that point. See `Expression.checkIdentity()`.
 *
 * `eqIdentical()` answers `undefined` for such a pair, since an assumption
 * could make them equal. So a point is a witness only when it is in the
 * type of each variable, and when no assumption names one of the variables
 * (the simple, sound version: an assumption is not tested at the point).
 */
export function checkIdentity(
  a: Expression,
  inputB: number | Expression
): IdentityCheck {
  const verdict = eqIdentical(a, inputB);
  if (verdict === true) return { result: 'identical' };
  if (verdict === false) return { result: 'different' };
  if (typeof inputB === 'number') inputB = a.engine.number(inputB);
  if (!a.isCanonical) a = a.canonical;
  const b = inputB.isCanonical ? inputB : inputB.canonical;
  // Two draws of a random function are not one value at a point
  if (!isMergeable(a) || !isMergeable(b)) return { result: 'undecided' };
  const unknowns = new Set([...a.unknowns, ...b.unknowns]);
  if (unknowns.size === 0) return { result: 'undecided' };
  for (const [fact] of contextAssumptions(a.engine))
    if (fact.unknowns.some((u) => unknowns.has(u)))
      return { result: 'undecided' };
  const point = sampledDifference(a, b);
  if (point === undefined) return { result: 'undecided' };
  // The values at the point are floats, and at machine precision the
  // rounding error of a sum that cancels large terms (`(x+y)^4` against
  // its expansion at `x ≈ -y`) can exceed any margin. So the point is
  // confirmed again with its exact value (each float is a rational number):
  // a polynomial then has an exact value, and two exact constants are
  // compared at a raised precision. A float literal of machine precision
  // in an operand (`1e16`, given by a host as a JavaScript number) is read
  // as its exact value too, or `evaluate()` computes in floats.
  const ce = a.engine;
  const exact = Object.fromEntries(
    Object.entries(point).map(([k, v]) => [k, exactNumber(ce, v)])
  );
  // A real float literal (a decimal of the reader, `0.6`) is read as the
  // decimal it spells, `significand · 10^exponent`. A float of machine
  // precision has no big decimal (`bignumRe`): its decimal is the shortest
  // one that gives the float (`String(re)`), so that `0.1` is `1/10` at
  // each precision, and `6 · 0.1^2` is `0.06`, as the reader means.
  const exactLiteral = (node: Expression): Expression => {
    if (!isNumber(node) || node.isExact || node.im !== 0) return node;
    if (!Number.isFinite(node.re)) return node;
    const nv = node.numericValue;
    const big =
      (typeof nv === 'number' ? undefined : nv.bignumRe) ??
      new BigDecimal(String(node.re));
    // A power of 10 of more digits than a float has (`1e-100000000` is a
    // big decimal) is not built: the literal stays a float, and the point
    // is not confirmed (`hasFloat`)
    if (!big.isFinite() || Math.abs(big.exponent) > 1000) return node;
    return big.exponent >= 0
      ? ce.number([big.significand * 10n ** BigInt(big.exponent), 1n])
      : ce.number([big.significand, 10n ** BigInt(-big.exponent)]);
  };
  const exactValue = (x: Expression) =>
    x.map(exactLiteral).subs(exact).evaluate();
  // A value that is still a float (a complex literal, a symbol whose value
  // is a float, a head that gives a float) carries the rounding error that
  // the exact values remove, and `eq()` compares two floats with no
  // tolerance: such a point is not confirmed.
  // A constant of the library (`Pi`) has a float value too, but `eq()`
  // compares an exact constant by enclosures at a raised precision.
  const hasFloat = (x: Expression): boolean => {
    if (isNumber(x)) return !x.isExact;
    if (isSymbol(x)) {
      const value = x.value;
      if (value === undefined || !isNumber(value) || value.isExact)
        return false;
      const library = ce.contextStack[0]?.lexicalScope.bindings.get(x.symbol);
      return library === undefined || shadowsLibraryName(ce, x.symbol);
    }
    return isFunction(x) && x.ops.some(hasFloat);
  };
  try {
    const va = exactValue(a);
    const vb = exactValue(b);
    if (hasFloat(va) || hasFloat(vb) || eq(va, vb) !== false)
      return { result: 'undecided' };
  } catch (e) {
    // A deadline expiry must unwind. Any other error leaves it undecided.
    if (e instanceof CancellationError) throw e;
    return { result: 'undecided' };
  }
  return {
    result: 'different',
    at: Object.fromEntries(
      Object.entries(point).map(([k, v]) => [k, ce.number(v)])
    ),
  };
}

/** The exact rational value of the finite float `v`, as a number literal. */
function exactNumber(ce: Expression['engine'], v: number): Expression {
  if (!Number.isFinite(v)) throw new Error(`exactNumber: ${v} is not finite`);
  // Each doubling of a float is exact, and a float is an integer after at
  // most 1074 doublings
  let den = 1n;
  while (!Number.isInteger(v)) {
    v *= 2;
    den *= 2n;
  }
  return ce.number([BigInt(v), den]);
}

/**
 * `eq()`, or `eqIdentical()` with `prover`, for a numeric algorithm that
 * tests a computed value: two constants whose difference is zero within
 * the engine tolerance are equal, also when one of them is a float. `Solve`
 * uses it for the residual of an equation at a root that it computed, and
 * for two computed roots that are one root: the residual of
 * `sin(2x) = 0` at the float nearest to `π/2` is `1.2·10⁻¹⁶`, not 0.
 */
export function eqWithinTolerance(
  a: Expression,
  inputB: number | Expression,
  prover: boolean
): boolean | undefined {
  return eqImpl(a, inputB, prover, true);
}

/**
 * Shared implementation of `eq()` and `eqIdentical()`.
 *
 * When `prover` is false, the free-variable branch (stochastic sampling +
 * expand/simplify fallback) is skipped and the comparison degrades to
 * `undefined` at that point.
 *
 * With `withinTolerance`, the difference of two constants is zero within
 * the engine tolerance, also when one of them is a float
 * (`eqWithinTolerance()`).
 */
function eqImpl(
  a: Expression,
  inputB: number | Expression,
  prover: boolean,
  withinTolerance = false
): boolean | undefined {
  // An OBJECT operand decides by reference identity, and nothing may answer
  // ahead of it — including the two operator `eq` handlers immediately below,
  // which run on the RAW operands and would therefore beat the
  // post-evaluation object branch further down. `a == obj` where `a` is a
  // function expression whose operator supplies an `eq` handler must still be
  // a reference comparison, not whatever that handler makes of an object it
  // was never written for. (Appendix B, "Equality": object comparisons always
  // decide by reference identity and are never inert.)
  //
  // The post-evaluation branch below is still needed and is not redundant
  // with this one: an operand that is a CONSTRUCTOR CALL is not an object
  // until it has been evaluated, and only that branch sees it.
  if (
    isObjectOrArray(a) ||
    (typeof inputB !== 'number' && isObjectOrArray(inputB))
  )
    return (a as unknown) === (inputB as unknown);

  // A pair of values with a value of a value kind (a residue class, a
  // measurement declared by a user) is decided by the dispatch of the kinds
  // (`kindEqual()`): the `compare` hook, then the `eq` handlers of the
  // heads, then the disjointness of the types. The numeric rules below do
  // not know the arithmetic of a kind. An operand that is not a value yet (a
  // sum of classes, a symbol whose value is a kind value) is evaluated
  // first, and the pair is tested again after that. An engine that has made
  // no kind value skips the dispatch (`engineHasKindValues()`).
  if (engineHasKindValues(a.engine)) {
    const boxedB =
      typeof inputB === 'number' ? a.engine.number(inputB) : inputB;
    if (isKindValuePair(a, boxedB)) {
      const kindAnswer = kindEqual(a, boxedB, { prover });
      if (kindAnswer !== 'not-applicable') return kindAnswer;
    }
  }

  // We want to give a chance to the eq handler of the functions first.
  // The tier is passed to the handler: a handler that does prover-tier work
  // (e.g. relation equivalence) declines when `prover` is false.
  // A handler compares a call of its operator. A symbol that names the
  // operator (`Hold`) has the same definition, but it is not a call, so the
  // handler is not asked: the symbol branch below decides `Hold = Hold`.
  if (isFunction(a) && a.operatorDefinition?.eq) {
    const cmp = a.operatorDefinition.eq(a, a.engine.expr(inputB), prover);
    if (cmp !== undefined) return cmp;
  }
  if (
    typeof inputB !== 'number' &&
    isFunction(inputB) &&
    inputB.operatorDefinition?.eq
  ) {
    const cmp = inputB.operatorDefinition.eq(inputB, a, prover);
    if (cmp !== undefined) return cmp;
  }

  //
  // We want to compare the **value** of the boxed expressions.
  //
  // Canonicalize non-canonical inputs first: a non-canonical (unbound)
  // expression such as `Add(1, 1)` does not evaluate under `.N()` (it stays
  // `1 + 1` with `isFinite === false`), which used to collapse to a spurious
  // definitive `false` in the finiteness branch below (CM-P1-3).
  //
  a = foldZeroProducts(a.canonical);
  // With no tolerance, an expression over symbols with exact values is
  // compared by its exact value (`exactValueOfExpression()`).
  if (!withinTolerance) a = exactValueOfExpression(a) ?? a;
  // `aWritten` and `bWritten` are the operands for the assumptions database
  // below. `aExact` and `bExact` are the operands before `.N()`, with an
  // integral replaced by its exact value (`operandForComparison()`) and an
  // impure operand replaced by its value.
  const aWritten = a;
  const bCanonical = typeof inputB === 'number' ? undefined : inputB.canonical;
  // The `.N()` value of an impure operand does not show whether it is exact: 1
  // is the value of `Floor(h(1))` and the rounded value of `h(1) · tanh(60)`.
  // The operand cannot be evaluated again to know it, so it is evaluated
  // exactly at the start, as the operators `Less` and `Equal` do. The cost is
  // the exact evaluation of a long sum in the operand. An `a` that the
  // evaluation of `b` can change is evaluated before it too.
  const isEvaluatedFirst = (x: Expression) =>
    !withinTolerance && isImpureOperand(x) && x.unknowns.length === 0;
  const isImpureA = isEvaluatedFirst(a);
  const isImpureB = bCanonical !== undefined && isEvaluatedFirst(bCanonical);
  if (
    isImpureA ||
    (isImpureB && a.unknowns.length === 0 && canChangeValue(bCanonical!, a))
  )
    a = a.evaluate();
  const state = a.engine._semanticVersion;
  const { exact, value: aValue } = operandForComparison(a);
  // The number that a symbol holds is read before `inputB` is evaluated,
  // because the evaluation of an impure operand can assign the symbol.
  const aExact = heldNumber(exact) ?? exact;
  a = aValue;
  let b: Expression;
  let bWritten: Expression;
  let bExact: Expression;
  if (bCanonical === undefined) b = bExact = bWritten = a.engine.expr(inputB);
  else {
    // The value of `b` is read after the evaluation of `a`, which can assign a
    // variable of `b`
    const bFolded = foldZeroProducts(bCanonical);
    bWritten = withinTolerance
      ? bFolded
      : (exactValueOfExpression(bFolded) ?? bFolded);
    ({ exact: bExact, value: b } = operandForComparison(
      isImpureB ? bCanonical.evaluate() : bWritten
    ));
  }

  const numbers = withNumbersOfImpureOperands(aExact, bExact, a, b, state);
  if (numbers !== undefined)
    return eqImpl(numbers[0], numbers[1], prover, withinTolerance);

  //
  // The second half of the object rule: an operand that only BECAME an object
  // by being evaluated (a constructor call) is caught here, after evaluation,
  // and still ahead of every path that could otherwise answer for it — the
  // operator `eq` handlers below, the numeric-difference branch, and the
  // assumptions database. (An operand that was already an object on entry was
  // decided by the pre-pass at the top of this function, before the two
  // handler calls that run on the raw operands.) An `assume(a == b)` on two
  // distinct objects must not flip the verdict — an object comparison is a
  // fact about references, not a constraint assumptions can furnish.
  // (Appendix B, "Equality": object comparisons always decide by reference
  // identity and are never inert. A per-type contents-comparison opt-in — the
  // deferred `Equatable` protocol — would carve into this branch and the
  // pre-pass above, and nowhere else.)
  //
  if (isObjectOrArray(a) || isObjectOrArray(b))
    return (a as Expression) === (b as Expression);

  // A pair with a kind value after the evaluation (see the dispatch at the
  // top of this function): `ResidueClass(1, 5) + 1` is `ResidueClass(2, 5)`,
  // and two quantities are compared by their physical value (`1000 m` is
  // equal to `1 km`; `6 m` and `6 s` are not equal). The operands before
  // `.N()` are the written operands: a hook reads the exact value of an
  // operand through them (`exact()`), so that `Quantity(1/2, rad)` is not
  // equal to `n` when the value of `n` is `1/2 − 10⁻³⁰`, although the two
  // floats are equal. The gate is read again: the evaluation of the operands
  // can make the first kind value of the engine.
  if (engineHasKindValues(a.engine)) {
    const evaluatedKindAnswer = kindEqual(a, b, {
      prover,
      written: [aExact, bExact],
      numericApproximation: a !== aExact || b !== bExact,
    });
    if (evaluatedKindAnswer !== 'not-applicable') return evaluatedKindAnswer;
  }

  // A record is not `Nothing`, whatever its fields hold: decided before the
  // free variables of the fields are read.
  if (differByShape(a, b) || differByShape(b, a)) return false;

  // Two exact values, one of them an exact constant expression that is not
  // a number, are compared by enclosures at a raised precision, not by the
  // difference of their values at the working precision, which can cancel
  // (see `cmp`). Two values that the enclosures do not separate at the
  // precision limit are equal (`ln 6` and `ln 2 + ln 3`).
  if (isExactConstantPair(aExact, bExact)) {
    const order = exactConstantOrder(aExact, bExact);
    if (order !== undefined) return order === 0;
  }

  //
  // Do we have at least one function expression?
  //
  // Note: we could have `1-x` and `x` (a symbol), so they don't have
  // to both be function expressions.
  //
  if (isFunction(a) || isFunction(b)) {
    // If the function has a special handler for equality, use it. Only the
    // handler of a call is asked: a symbol that names an operator is not a
    // call of it.
    let cmp = isFunction(a)
      ? a.operatorDefinition?.eq?.(a, b, prover)
      : undefined;
    if (cmp !== undefined) return cmp;
    cmp = isFunction(b) ? b.operatorDefinition?.eq?.(b, a, prover) : undefined;
    if (cmp !== undefined) return cmp;

    // If the expressions are structurally identical, they are equal — EXCEPT
    // a collection containing NaN, where an identical NaN pattern must still
    // compare unequal (`[NaN].isEqual([NaN])` is `false`, mirroring scalar
    // `NaN ≠ NaN`; canonical-comparison #16 pins this, and
    // `BoxedTensor.isEqual` deliberately provided it before the
    // representation unification). The NaN scan is a cheap property walk —
    // far cheaper than discarding the `isSame` result and re-walking with
    // per-element tolerant `eq()` for every identical large list.
    //
    // Two occurrences of a term with a known effect (a call of a function
    // declared with the `random` effect) are two independent draws, not one
    // value, so the structural match does not decide their equality: the
    // comparison is undecided (`isMergeable()`). Both operands are asked:
    // `isSame()` compares operator names, not definitions, so the two trees
    // can name one function that only one of them knows to draw. A NaN leaf
    // decides first, since `NaN` is unequal to every value, a draw included.
    //
    // Two type values of one text can name other records
    // (`type-value-bindings.ts`): such trees are compared by their parts. Two
    // trees that pair a double with an exact number of another value
    // (`pairsUnequalNumbers()`) are not identical either: `x + 14/15` and
    // the sum of `x` and the double nearest to `14/15`.
    const tupleA = tupleComponents(a);
    const tupleB = tupleComponents(b);
    if (
      a.isSame(b) &&
      sameBoundTypeTexts(a, b) &&
      (withinTolerance || !pairsUnequalNumbers(a, b))
    ) {
      if (
        ((a.isCollection && b.isCollection) || tupleA !== undefined) &&
        containsNaNLeaf(a)
      )
        return false;
      if (!isMergeable(a) || !isMergeable(b)) return undefined;
      return true;
    }

    // Two tuples compare by their components. A tuple is not a collection,
    // and it never equals one (`Equal([1,2], (1,2))` is `False`).
    // A collection never equals a value whose type admits only tuples.
    if (
      (a.isCollection && isTupleOrTupleUnionShapedType(b.type.type)) ||
      (b.isCollection && isTupleOrTupleUnionShapedType(a.type.type))
    )
      return false;
    if (tupleA !== undefined || tupleB !== undefined) {
      if (tupleA === undefined || tupleB === undefined) {
        if (a.isCollection || b.isCollection) return false;
      } else {
        if (tupleA.length !== tupleB.length) return false;
        for (let i = 0; i < tupleA.length; i++) {
          const cmp = eqImpl(tupleA[i], tupleB[i], prover, withinTolerance);
          if (cmp !== true) return cmp;
        }
        return true;
      }
    }

    // Two collections compare by their elements. Lazy pipelines (`Map(…)`,
    // `Join(…)`, `Filter(…)`) deliberately do not materialize under `.N()`
    // ("pipelines are generators"), so the operator-based handlers above
    // decline and the numeric-difference logic below cannot decide.
    // Ordered comparison when both are indexed; membership otherwise.
    if (a.isCollection && b.isCollection) {
      // A set never equals a sequence, whatever the elements. The kind is
      // read with `producesSet()`: a lazy view over a source declared
      // `collection` (`Filter(d, p)`, typed `collection<integer>`) is a set
      // when the source holds a set. When the source holds no value yet, the
      // kind is not known (`collectionKindUnknown()`): the source can later
      // hold a set, so the comparison is undecided.
      if (producesSet(a) !== producesSet(b))
        return collectionKindUnknown(a) || collectionKindUnknown(b)
          ? undefined
          : false;
      // A STRING never equals a collection of another kind, whatever the
      // characters. A string is an indexed collection of its grapheme
      // clusters, so without this the element walk below compared `"ab"` with
      // `["a", "b"]` character by character and answered True — but `string`
      // and `list<character>` are SIBLINGS in the lattice, neither a subtype
      // of the other, and two values of different kinds are different values
      // (`docs/STRING_ROADMAP.md`). Two strings never reach here: identical
      // ones are caught by `isSame` above, and differing ones have differing
      // characters.
      if (isString(a) !== isString(b)) return false;
      // Two set literals: the number of their elements does not decide, since
      // two elements with different trees can have one value (`{x, 1}` is
      // `{1}` when `x` is 1).
      if (isSetLiteral(a) && isSetLiteral(b))
        return eqSetLiterals(a, b, prover, withinTolerance);
      // The end of a prefix is searched (`TakeWhile(Range(1, ∞), x ↦ x < 4)`
      // has 3 elements).
      const [ca, cb] = countsForComparison(a, b);
      if (ca === undefined || cb === undefined) return undefined;
      if (ca !== cb) return false;
      if (!Number.isFinite(ca)) return undefined;
      // A collection can know its count and still have no computable
      // elements (`Linspace(a, 1, 3)` with a symbolic `a`). The walks below
      // would then see no elements and answer `true`: the comparison is
      // undecided instead.
      if (
        a.isEnumerableCollection === false ||
        b.isEnumerableCollection === false
      )
        return undefined;
      if (a.isIndexedCollection && b.isIndexedCollection) {
        const itB = b.each();
        for (const xa of a.each()) {
          const xb = itB.next();
          if (xb.done) return false;
          const cmp = eqImpl(xa, xb.value, prover, withinTolerance);
          if (cmp !== true) return cmp;
        }
        return true;
      }
      // Unordered (set-like): equal counts + one-way membership
      // Whether `b` is mergeable, read once, at the first match.
      let bMergeable: boolean | undefined;
      for (const xa of a.each()) {
        const inB = b.contains(xa);
        if (inB !== true) return inB;
        // `contains()` matches the trees: an element of `b` with the same
        // tree as a draw `xa` is another draw, not the same value. The
        // matched element of `b` is not returned, so `b` is checked whole:
        // the two trees can name one function that only `b` knows to draw.
        if (!isMergeable(xa)) return undefined;
        bMergeable ??= isMergeable(b);
        if (!bMergeable) return undefined;
      }
      return true;
    }

    // If the difference is zero, the expressions are equal
    if (a.unknowns.length === 0 && b.unknowns.length === 0) {
      // No free variables, so `.N()` already evaluates the difference fully —
      // the intermediate `.simplify()` was redundant and a latent recursion
      // hazard (`eq` is reachable from `isEqual`, which evaluate handlers call).
      if (a.isFinite && b.isFinite)
        return (
          equalValues(a, b, aExact, bExact, withinTolerance) &&
          !exactValuesDiffer(aExact, bExact, withinTolerance)
        );
      if (a.isNaN || b.isNaN) return false;
      if (a.isInfinity && b.isInfinity && a.sgn === b.sgn) return true;
      // Two infinities of different signs are provably unequal, and so are
      // an infinity and a value known to be finite.
      if (a.isInfinity && b.isInfinity) return false;
      if (
        (a.isInfinity && b.isFinite === true) ||
        (b.isInfinity && a.isFinite === true)
      )
        return false;
      // The finiteness of one side could not be determined (an expression
      // whose value did not resolve to a number: a series whose convergence
      // is not established, compared with `+∞`). Don't assert a definitive
      // `false`.
      return undefined;
    }

    if (isNegatedReciprocalPair(a, b) && isMergeable(a) && isMergeable(b))
      return true;

    if (sameAfterCombiningPowers(aExact, bExact)) return true;

    // The free-variable prover: only the "identical" tier engages it. Without
    // it, a comparison with free variables is simply undecided.
    if (!prover) return undefined;

    // Stochastic evaluation at random sample points, BEFORE the symbolic
    // expand+simplify proof: sampling is a compile + ~50 point evaluations,
    // where expand+simplify on a large tree can cost hundreds of ms — and a
    // sampled verdict is already final in both directions. A sampled
    // *disagreement* refutes only identity-in-all-variables — under the
    // engine's "truth under constraints" equality contract (an assumption
    // such as `x = 4` could still make `x + 1 = 5` true), it is not a
    // definitive `false`, so it degrades to `undefined`; note an identity
    // that expand+simplify could prove cannot genuinely disagree at a shared
    // sample point, so skipping the symbolic proof loses nothing but
    // float-pathology corners the sampling fallback already carried. Sampled
    // *agreement* suggests an identity, which holds under any constraints —
    // the pragmatic `true` is kept. (Decision D9, FINDINGS-TRACKER.md; makes
    // free-variable answers uniform with `x.isEqual(2)` → undefined.)
    //
    // A disagreement can be outside the domain that the types and the
    // assumptions give the free variables: with `x > 0`, `√(x²)` and `x`
    // differ only at a negative `x`. When each free variable is known to be
    // non-negative, the pair is sampled again in that domain, and agreement
    // there is the same pragmatic `true` (CE-2400). No symbolic proof is
    // tried instead: some rules of `simplify()` hold only for a value that is
    // not negative (`ln(u³) → 3 ln(u)`), and apply to any `u` that is not
    // provably negative (`docs/SIMPLIFY.md`), so with `x > 0` they would
    // prove `ln((x−1)³) ≡ 3 ln(x−1)`, which is false at `x = 1/2`.
    const sampled = stochasticEqual(a, b);
    if (sampled === true) return true;
    if (sampled === false)
      return stochasticEqualInDomain(
        a,
        b,
        [...contextAssumptions(a.engine)].map(([fact]) => fact)
      ) === true
        ? true
        : undefined;

    // Sampling was uninformative (no compilable/finite sample points — e.g.
    // non-numeric subexpressions or poles everywhere): fall back to the
    // symbolic proof, structural equality after expand+simplify.
    a = _expand(a).simplify();
    b = _expand(b).simplify();
    if (same(a, b) && isMergeable(a) && isMergeable(b)) return true;
    return undefined;
  }

  //
  // A symbol may have special comparison handlers
  //
  if (isSymbol(a)) {
    const cmp = a.valueDefinition?.eq?.(b);
    if (cmp !== undefined) return cmp;
  }
  if (isSymbol(b)) {
    const cmp = b.valueDefinition?.eq?.(a);
    if (cmp !== undefined) return cmp;
  }
  // Two symbols with the same name are equal. Distinct names, however, are
  // NOT a definitive `false`: the symbols may be constrained equal by an
  // assumption (e.g. `assume(a = b)`), or be entirely free (indeterminate).
  // Fall through to the assumptions-DB consult below rather than deciding
  // from the names alone.
  if (isSymbol(a) && isSymbol(b) && a.symbol === b.symbol)
    return isSameOfName(a, b);

  const ce = a.engine;

  //
  // For number literals, we compare the values at the working precision,
  // that is we want 0.9 and 9/10 to be considered equal
  //
  if (isNumber(a) && isNumber(b)) {
    if (a.isFinite && b.isFinite) {
      // Two values that rounding can separate, or make equal, are compared by
      // their exact values, or by the values of their evaluated forms
      const order = withinTolerance
        ? undefined
        : orderOfNearPair(aExact, bExact, a, b);
      if (order !== undefined) return order === 0;
      return (
        equalValues(a, b, aExact, bExact, withinTolerance) &&
        !exactValuesDiffer(aExact, bExact, withinTolerance)
      );
    }
    if (a.isNaN || b.isNaN) return false;
    if (a.isInfinity && b.isInfinity && a.sgn === b.sgn) return true;
    return false;
  }

  //
  // Antisymmetry over assumed ≥/≤ chains: if a ≥ … ≥ b and b ≥ … ≥ a
  // (a directed cycle in the assumed inequalities), then a = b.
  //
  if (
    isSymbol(a) &&
    isSymbol(b) &&
    factsAreAbout(a) &&
    factsAreAbout(b) &&
    relationFromChains(ce, a.symbol, b.symbol) === '='
  )
    return true;

  //
  // If we didn't come to a resolution yet, check the assumptions DB.
  //
  // A fact is stated with the values the user wrote, and those are not the
  // values of `.N()`: after `assume(x ≠ √2)`, the query `x = √2` must look
  // for `√2`, not for `1.414…`, or the fact is not found. So the operands
  // before `.N()` are looked up first. The operands after `.N()` are looked
  // up too, for a fact that was stated with a float, and for a constant that
  // is not a number (`x ≤ 0` proves `x ≠ π`). They are not used when the
  // rounding moved the constant to the other side of a bound: `x ≤ 2/3`
  // proves `x ≠ 0.666…667`, but not `x ≠ 2/3`. The bounds then decide from
  // the exact order.
  //
  const pairs: [Expression, Expression][] = [[aWritten, bWritten]];
  if (a !== aWritten || b !== bWritten) {
    const across =
      relationAcrossBound(a, bWritten, b) ??
      relationAcrossBound(b, aWritten, a);
    if (across === undefined) pairs.push([a, b]);
    else if (across.relation === '=') return true;
    else if (across.relation === '<' || across.relation === '>') return false;
  }
  for (const [x, y] of pairs)
    if (ce.ask(ce.expr(['Equal', x, y])).length > 0) return true;
  for (const [x, y] of pairs)
    if (ce.ask(ce.expr(['NotEqual', x, y])).length > 0) return false;

  // If a or b have some unknowns, we can't prove equality
  if (a.unknowns.length > 0 || b.unknowns.length > 0) return undefined;

  //
  // For strings and tensors, mathematical equality is same as structural
  // equality of their values
  //
  if (!same(a, b)) return false;
  // `NaN` is not equal to itself in a dictionary, as in a list.
  if (isDictionary(a) && containsNaNLeaf(a)) return false;
  if (
    sameBoundTypeTexts(a, b) &&
    (withinTolerance || !pairsUnequalNumbers(a, b))
  )
    return true;
  // Two dictionaries whose type values of one text name other records
  // (`type-value-bindings.ts`), or that pair a double with an exact number of
  // another value: compare the values.
  if (isDictionary(a) && isDictionary(b)) {
    for (const key of a.keys) {
      const verdict = eqImpl(a.get(key)!, b.get(key)!, prover, withinTolerance);
      if (verdict !== true) return verdict;
    }
    return true;
  }
  return undefined;
}

/**
 * True when the evaluated operand `a` cannot be equal to `b` whatever the
 * cells of `a` hold (a free variable, `Missing`), for these pairs:
 *
 * - a collection or a tuple, and `Nothing`;
 * - a dictionary, and a number, a text, `True`, `False`, a list literal or a
 *   tuple;
 * - two dictionaries that do not have the same keys.
 *
 * A symbol with no value and an application that is not evaluated can still
 * be a dictionary, so they are not in this list.
 */
function differByShape(a: Expression, b: Expression): boolean {
  if (isLibraryNothing(b))
    return (
      (a.isCollection && !isString(a) && !isCharacter(a)) ||
      tupleComponents(a) !== undefined
    );
  if (!isDictionary(a)) return false;
  if (isDictionary(b)) {
    const keys = a.keys;
    return keys.length !== b.keys.length || !keys.every((key) => b.hasKey(key));
  }
  return (
    isNumber(b) ||
    isString(b) ||
    isCharacter(b) ||
    ((isSymbol(b, 'True') || isSymbol(b, 'False')) && !isShadowedSymbol(b)) ||
    isFunction(b, 'List') ||
    tupleComponents(b) !== undefined
  );
}

/**
 * True when one of `a` and `b` is the negation of a reciprocal, and the other
 * is the quotient of `-1` by the same divisor: `-(y^(-2))` and `-1/y^2`.
 *
 * The canonical form of `1/y^2` is the power `y^(-2)`, but `-1/y^2` stays a
 * quotient, and the evaluation of a scalar keeps both forms. So `isSame()`
 * alone gives an answer for `y^(-2) = 1/y^2`, and none for the same pair with
 * a minus sign.
 *
 * A negative power of a matrix is its inverse, and a quotient by a matrix is
 * element-wise, so the divisor must not be a power whose base can be a matrix.
 */
function isNegatedReciprocalPair(a: Expression, b: Expression): boolean {
  if (isFunction(a, 'Divide')) [a, b] = [b, a];
  if (!isFunction(a, 'Negate') || !isLibraryOperator(a, 'Negate')) return false;
  if (!isFunction(b, 'Divide') || !isLibraryOperator(b, 'Divide')) return false;
  if (!b.op1.isSame(-1)) return false;
  const divisor = b.op2;
  if (isFunction(divisor, 'Power') && mayBeMatrixPowerBase(divisor.op1))
    return false;
  return divisor.inv().isSame(a.op1);
}

/**
 * True when `a` and `b` are the same expression after the powers of one base
 * with a symbolic exponent are combined: `r^n/r^2` and `r^(n-2)` with `r > 0`.
 *
 * The base must be known to be positive and finite. For a base that can be 0,
 * the two sides can have different values (`r^n/r^2` at `r = 0`, `n = 2`), and
 * for a negative base, `r^a·r^b` can differ from `r^(a+b)` when the exponents
 * are not integers.
 *
 * At most one exponent can be of unknown finiteness. `r^n/r^2` and `r^(n-2)`
 * have the same value at `n = ±∞`, but `r^n/r^(n+1)` is then indeterminate, and
 * not `1/r`. So the last pair needs an `n` declared `integer` or `real`.
 */
function sameAfterCombiningPowers(a: Expression, b: Expression): boolean {
  const combine = (x: Expression): Expression | undefined =>
    combineSameBasePowers(
      x,
      ({ base, exponents }) =>
        base.isPositive === true &&
        base.isFinite === true &&
        exponents.every(
          (e) => e.isFinite !== false && !isCollectionShaped(e)
        ) &&
        exponents.filter((e) => e.isFinite !== true).length <= 1,
      // The like terms are collected by the evaluation below
      (exponents) => x.engine.function('Add', exponents)
    );
  const combinedA = combine(a);
  const combinedB = combine(b);
  if (combinedA === undefined && combinedB === undefined) return false;
  if (!isMergeable(a) || !isMergeable(b)) return false;
  return (combinedA ?? a).evaluate().isSame((combinedB ?? b).evaluate());
}

/**
 * True when `a` and `b` are two exact numbers, real or complex, or pure
 * expressions that evaluate to exact numbers or are exact constants, with
 * different values (`i` and `i·√(1 + 10⁻³⁰)`). Two exact numbers are
 * compared exactly, with no tolerance: `1/3` is not equal to
 * `3333333333333/10¹³`, as the operator `Equal` says. The tolerance applies
 * only when a float is involved (`1/10` is equal to `0.1`). Called only for
 * two values that are equal within the tolerance: see `exactValueOrder()`.
 *
 * With `withinTolerance` (`eqWithinTolerance()`), two complex values that are
 * equal within the tolerance do not differ: `Solve` compares a residual with 0.
 */
function exactValuesDiffer(
  a: Expression,
  b: Expression,
  withinTolerance: boolean
): boolean {
  const order = exactValueOrder(a, b);
  if (order === 'unordered') return !withinTolerance;
  return order !== undefined && order !== 0;
}

/**
 * The bounds known for the symbol `x`, from three sources:
 *
 * - the inequalities assumed about it (`assume(x > 0)`), from every scope
 *   in force, when they are about the definition that `x` reads
 *   (`factsAreAbout()`);
 * - the range of its type (`integer<1..>` has the lower bound `1`,
 *   `real<-1..2>` the bounds `-1` and `2`), read by `intervalOfType`;
 * - its sign (`x.sgn`), which also reads its value, a disequality
 *   `x ≠ 0`, and a type such as `real<0..> & !0` that a range alone does
 *   not express (`positive` is the bound `x > 0`).
 *
 * These are the facts the sign getters (`isPositive`, `isNonNegative`…)
 * read, so a comparison with a number and a sign getter agree: with
 * `p: integer<0..>`, `p ≥ 0` is `true`, as `p.isNonNegative` is.
 *
 * The tightest bound of each side wins.
 */
function symbolBounds(x: Expression & { symbol: string }): IntervalBounds {
  const ce = x.engine;
  const bounds = factsAreAbout(x)
    ? getInequalityBoundsFromAssumptions(ce, x.symbol)
    : {};
  const range = intervalOfType(x.type.type);
  if (range !== undefined) {
    const fromType: IntervalBounds = {};
    if (Number.isFinite(range.lo)) {
      fromType.lowerStrict = range.loOpen === true;
      fromType.lower = range.loOpen
        ? decimalOfTypeBound(ce, range.lo)
        : outermostOfTypeBound(ce, range.lo, 'lower');
    }
    if (Number.isFinite(range.hi)) {
      fromType.upperStrict = range.hiOpen === true;
      fromType.upper = range.hiOpen
        ? decimalOfTypeBound(ce, range.hi)
        : outermostOfTypeBound(ce, range.hi, 'upper');
    }
    mergeTightestBounds(bounds, fromType);
  }
  const s = x.sgn;
  const fromSign: IntervalBounds = {};
  if (s === 'positive' || s === 'non-negative' || s === 'zero') {
    fromSign.lower = ce.Zero;
    fromSign.lowerStrict = s === 'positive';
  }
  if (s === 'negative' || s === 'non-positive' || s === 'zero') {
    fromSign.upper = ce.Zero;
    fromSign.upperStrict = s === 'negative';
  }
  mergeTightestBounds(bounds, fromSign);
  return bounds;
}

type BoundRelation = '<' | '<=' | '=' | '>=' | '>';

/**
 * Whether the bounds contradict each other (`x ≥ 0` and `x < 0`): no value
 * is within them, so they must not decide a comparison.
 */
function admitsNoValue(bounds: IntervalBounds): boolean {
  if (bounds.lower === undefined || bounds.upper === undefined) return false;
  const width = orderOfLowerAndUpper(bounds.lower, bounds.upper);
  return (
    width === 1 ||
    (width === 0 &&
      (bounds.lowerStrict === true || bounds.upperStrict === true))
  );
}

/**
 * An end of a type range as a number expression. A range holds doubles, and
 * the end is the number that the shortest digits of the double spell
 * (`real<0.1..>` starts at the decimal `0.1`): an exact integer, or else a big
 * decimal, which is ordered exactly against a rational such as `1/10`. At
 * machine precision, a number that is not a safe integer is a double.
 *
 * It is the bound that an open end proves. The values that a type with an open
 * end admits are all beyond it: a decimal is compared with these digits, and a
 * double must be beyond the double of the end.
 */
function decimalOfTypeBound(ce: Expression['engine'], v: number): Expression {
  return Number.isInteger(v)
    ? ce.number(v)
    : ce.number(new BigDecimal(v.toString()));
}

/**
 * The bound that a closed end `v` of a type range proves. The type admits both
 * the decimal of the shortest digits of `v` and the double `v` itself, whose
 * values are not the same: above machine precision, the double `0.1` is above
 * the decimal `0.1`, and the double `0.3` is below the decimal `0.3`. So the
 * bound is the smaller of the two for a lower end, and the larger for an upper
 * end: `real<..0.1>` proves that a value is at most the double `0.1`, but not
 * that it is at most the decimal.
 */
function outermostOfTypeBound(
  ce: Expression['engine'],
  v: number,
  side: 'lower' | 'upper'
): Expression {
  const decimal = decimalOfTypeBound(ce, v);
  if (Number.isSafeInteger(v)) return decimal;
  const double = ce.number(new MachineNumericValue(v));
  const order =
    orderOfDoubleAndDecimal(double, decimal) ??
    exactCompareNumbers(double, decimal);
  return order === (side === 'lower' ? -1 : 1) ? double : decimal;
}

/**
 * The relation of the symbol `x` to the finite real number `k` that the
 * bounds of `x` (`symbolBounds`) entail, or `undefined`. A bound at `k`
 * gives a weak relation (`x ≥ k`) unless it is strict; a closed lower and
 * a closed upper bound both at `k` give `x = k`. Bounds that contradict
 * each other (`x ≥ 0` from the type and `x < 0` from an assumption) admit
 * no value, and give no relation rather than an arbitrary one.
 */
function relationFromSymbolBounds(
  x: Expression & { symbol: string },
  k: Expression | number
): BoundRelation | undefined {
  const bounds = symbolBounds(x);
  if (admitsNoValue(bounds)) return undefined;
  return relationWithinBounds(boundsBeside(bounds, k), (bound) =>
    orderOfAssumedBound(bound, k)
  );
}

/** The relation to a number of a value within `bounds`, where `orderOf` gives
 * the order of a bound, the lower or the upper one, against that number. */
function relationWithinBounds(
  bounds: IntervalBounds,
  orderOf: (
    bound: Expression,
    side: 'lower' | 'upper'
  ) => -1 | 0 | 1 | undefined
): BoundRelation | undefined {
  const lower = bounds.lower && orderOf(bounds.lower, 'lower');
  const upper = bounds.upper && orderOf(bounds.upper, 'upper');
  if (lower === 1 || (lower === 0 && bounds.lowerStrict === true)) return '>';
  if (upper === -1 || (upper === 0 && bounds.upperStrict === true)) return '<';
  if (lower === 0 && upper === 0) return '=';
  if (lower === 0) return '>=';
  if (upper === 0) return '<=';
  return undefined;
}

/**
 * The relation of `x` to the constant `written` that the bounds of `x` entail,
 * when `value`, the number computed for `written`, has another order with an
 * exact bound of `x` than `written` has. `undefined` when it has the same
 * order: the bounds of `x` can then be compared with `value`. They must not be
 * otherwise: with `x ≤ 2/3` and the float `0.666…667` of `2/3`, which is above
 * the bound, they prove `x < 0.666…667`, but not `x < 2/3`.
 *
 * The same holds when the exact value of `written` (`2π`, `1/3`) is equal to a
 * bound that is a float only once rounded: `x ≥ F` admits an exact number just
 * below `2π` that rounds to `F`, so it does not prove `x ≥ 2π`. A strict bound
 * proves the strict relation (`boundsBeside()`).
 *
 * `x` is a symbol, or a part of one (`Abs(x)`, `Real(z)`). `undefined` for any
 * other expression, which has no bounds. A strict bound that is a float is
 * compared at the precision of the float, so the rounding of `written` is
 * accepted there: with `x < 0.1`, `x = 1/10` is `False`.
 *
 * `value.isExact` does not show that nothing was rounded: the value of
 * `tanh(100)` is the machine number `1`.
 *
 * An expression that is not a number or an exact constant (`1/3 + 1/3`) is
 * evaluated again only when `value` is within the engine tolerance of the
 * bound, because an exact evaluation can cost much more than a numeric one.
 */
function relationAcrossBound(
  x: Expression,
  written: Expression,
  value: Expression
): { relation: BoundRelation | undefined } | undefined {
  if (!isNumber(value) || written === value) return undefined;
  let bounds: IntervalBounds;
  if (isSymbol(x)) bounds = symbolBounds(x);
  else {
    const subject = subjectOf(x);
    if (subject === undefined || !factsAreAboutSubject(x)) return undefined;
    bounds = getInequalityBoundsFromAssumptions(x.engine, subject);
  }
  let crossed = false;
  let compared: Expression = value;
  const orderOf = (bound: Expression, side: 'lower' | 'upper') => {
    const rounded = orderOfBoundBeside(bound, compared, side);
    if (
      !isExactRealLiteral(bound) ||
      (!isExactRealLiteral(written) &&
        !isOrHoldsExactConstant(written) &&
        !agreeWithinTolerance(bound, value))
    )
      return rounded;
    const order = exactValueOrder(bound, written);
    if (order === undefined || order === 'unordered' || order === rounded)
      return rounded;
    crossed = true;
    return order;
  };
  const relationToValue = relationWithinBounds(bounds, orderOf);
  let relation = relationToValue;
  const beside = boundsBesideWritten(bounds, written, value, crossed);
  if (beside !== undefined) {
    compared = beside.value;
    relation = relationWithinBounds(beside.bounds, orderOf);
  }
  if (!crossed && relation === relationToValue) return undefined;
  return { relation: admitsNoValue(bounds) ? undefined : relation };
}

/**
 * What `bounds` prove beside the exact value of `written`, and the number that
 * they are then compared with. A float bound that is equal to the exact value
 * only once rounded proves less than beside `value`, the number computed for
 * `written`: with `y ≥ 0.1` and `y ≤ 1/10`, `y` can be an exact number just
 * below `1/10`. `undefined` when `written` has no exact value, or when no
 * rounding can matter.
 *
 * For an exact constant expression, the number is computed at a raised
 * precision, because the last digits of `value` can be wrong: at 15 digits,
 * `2 ln 3` is computed as the double below the nearest one.
 *
 * An expression that is not an exact constant (`isOrHoldsExactConstant()`) is
 * evaluated exactly only when `crossed` is true, or when
 * `value` is near a float bound. This does not depend on the engine tolerance,
 * which can be 0.
 */
function boundsBesideWritten(
  bounds: IntervalBounds,
  written: Expression,
  value: Expression,
  crossed: boolean
): { bounds: IntervalBounds; value: Expression } | undefined {
  const floats = [bounds.lower, bounds.upper].filter(
    (bound) => bound !== undefined && !isExactRealLiteral(bound)
  );
  if (floats.length === 0) return undefined;
  const isNear = (bound: Expression | undefined) =>
    bound !== undefined &&
    Math.abs(bound.re - value.re) <= 1e-10 * Math.max(1, Math.abs(value.re));
  if (!crossed && !isOrHoldsExactConstant(written) && !floats.some(isNear))
    return undefined;
  const source = exactSourceOfBoundedValue(written);
  if (source === undefined) return undefined;
  const exact = exactRealValueOf(source);
  if (exact !== undefined)
    return { bounds: boundsBeside(bounds, exact), value: exact };
  if (!isExactConstantExpression(source)) return undefined;
  const refined = exactConstantValue(source);
  const k = refined === undefined ? value : written.engine.number(refined);
  return { bounds: withoutWeakTies(bounds, k), value: k };
}

/**
 * True when `x` is an exact constant expression, or a variable that holds one.
 * Its computed value can be wrong by much more than a rounding when its terms
 * cancel: at 21 digits, `√(10⁶⁰ + 10⁴⁰) − 10³⁰` is computed as `10¹⁰`, but its
 * value is just below `5·10⁹`.
 */
function isOrHoldsExactConstant(x: Expression): boolean {
  if (isExactConstantExpression(x)) return true;
  const held = isSymbol(x) ? x.value : undefined;
  return held !== undefined && isExactConstantExpression(held);
}

/**
 * The exact number or the exact constant expression (`2π`) that `written` is,
 * or that it evaluates to. `undefined` otherwise, and for a constant whose value
 * is a float (`N(1/3)`, or `g` declared with the value `9.81`).
 *
 * An evaluation made for a comparison of exact values does not start another
 * one: see `exactValueOrder()`.
 */
function exactSourceOfBoundedValue(
  written: Expression
): Expression | undefined {
  if (isExactRealLiteral(written)) return written;
  if (isExactConstantExpression(written))
    return isExactOperand(written) ? written : undefined;
  const ce = written.engine;
  if (orderingExactValues.has(ce)) return undefined;
  orderingExactValues.add(ce);
  try {
    return exactNumberOrConstant(written);
  } finally {
    orderingExactValues.delete(ce);
  }
}

/**
 * `bounds` without each bound that is not strict and is a float equal to `value`
 * at the working precision.
 */
function withoutWeakTies(
  bounds: IntervalBounds,
  value: Expression
): IntervalBounds {
  const isTie = (bound: Expression | undefined): boolean =>
    bound !== undefined &&
    !isExactRealLiteral(bound) &&
    equalAtWorkingPrecision(bound, value) === true;
  const result = { ...bounds };
  if (result.lowerStrict !== true && isTie(result.lower))
    result.lower = undefined;
  if (result.upperStrict !== true && isTie(result.upper))
    result.upper = undefined;
  return result;
}

/** True when the number `value` computed for the constant `written` is not to
 * be compared with the bounds of `x`: see `relationAcrossBound()`. */
export function roundingCrossesBound(
  x: Expression,
  written: Expression,
  value: Expression
): boolean {
  return relationAcrossBound(x, written, value) !== undefined;
}

/**
 * The relation between `a` and `b`, or `undefined` when it is not known.
 *
 * With no `tolerance`, which is how the relational predicates (`isLess`,
 * `isGreater`…) call it, two values are compared exactly: `1e-12` is
 * greater than `0`. An exact number beside a float is compared by its
 * value at the working precision (`1/10` is equal to `0.1`). An expression
 * with a float whose value is an exact number (`Floor(1.5)`) is ordered by
 * that value when the values at the working precision are a tie. Two
 * expressions whose values are close but differ are ordered by the values of
 * their evaluated forms (`orderOfEvaluatedPair()`). The engine tolerance
 * is used for one case only, two exact operands (`isExactOperand()`) that
 * the enclosures of `exactConstantOrder()` do not order: they have no float
 * to compare exactly.
 *
 * With a `tolerance` above 0 (a caller that compares within a tolerance,
 * such as `.is()`), two values that differ by `tolerance` or less are
 * `'='`. With a `tolerance` of 0, the order is the exact order of `Max`
 * and `Sort`, which never takes two values for a tie because they agree at
 * the precision limit: see `exactOrder`.
 */
export function cmp(
  a: Expression,
  b: number | Expression,
  tolerance?: number
): '<' | '=' | '>' | '>=' | '<=' | undefined {
  // The exact order of `exactOrder()`.
  const strict = tolerance === 0;
  // An integer beyond 2^53 is read as the literal that the engine makes of it
  // (`2 ** 60` is the decimal `1152921504606847000`), as `eq()` reads it, and
  // not by its binary value: otherwise `2n ** 60n` is neither less than, equal
  // to, nor greater than `2 ** 60`.
  if (typeof b === 'number' && Number.isInteger(b) && !Number.isSafeInteger(b))
    b = a.engine.number(b);
  // With no tolerance, an expression over symbols with exact values is
  // compared by its exact value (`exactValueOfExpression()`). A `b` that the
  // evaluation of an impure `a` can change is read after it (`orderByValue()`).
  if (tolerance === undefined) {
    a = exactValueOfExpression(a) ?? a;
    if (
      typeof b !== 'number' &&
      isFunction(b) &&
      !(isImpureOperand(a) && canChangeValue(a, b))
    )
      b = exactValueOfExpression(b) ?? b;
  }
  // A pair with a value of a value kind whose kind type declares `compare`
  // is ordered by the hooks (`kindCompare()`); a pair that the hooks do not
  // order has no order here. An operand beside a kind value that is not a
  // value yet (`U1 + U2`) is evaluated first, only beside a kind value whose
  // kind type has `compare`. An engine that has made no kind value skips
  // the dispatch (`engineHasKindValues()`).
  if (engineHasKindValues(a.engine)) {
    const boxedB = typeof b === 'number' ? a.engine.number(b) : b;
    const kindPair =
      (isComparableKindValue(a) || isComparableKindValue(boxedB)) &&
      !isKindValuePair(a, boxedB)
        ? [a.evaluate(), boxedB.evaluate()]
        : [a, boxedB];
    const kindOrder = kindCompare(kindPair[0], kindPair[1]);
    // `'<='` and `'>='` (two enclosures that touch) are kept: `isLessEqual()`
    // is then `true` and `isLess()` is `undefined` (`orderAnswer()`).
    if (kindOrder !== undefined) return orderAnswer(kindOrder, 'order');
  }

  // The exact order of `Max`, `Min` and `Sort` (`exactOrder()`): a machine
  // double beside an exact value or a big decimal is ordered by its binary
  // value, with no rounding of the other value. An operand that is a double
  // only once computed (`EnclosureUpper(X)`) is read in `orderByValue()`.
  if (strict) {
    const order = orderOfHeldDouble(a, b) ?? orderOfMachineDoubleAndExact(a, b);
    if (order !== undefined) return order < 0 ? '<' : order > 0 ? '>' : '=';
  }

  // Two exact values, one of them an exact constant expression that is not
  // a number (`π`,`√(10⁶⁰ + 10⁴⁰) − 10³⁰`), are ordered by enclosures at a
  // raised precision (`exactConstantOrder()`), not by their values at the
  // working precision: at 21 digits, `√(10⁶⁰ + 10⁴⁰) − 10³⁰` cancels to
  // `10¹⁰`, but its value is `4999999999.99…`. The first enclosure is at the
  // working precision plus a few digits, and it decides two values that are
  // well apart. Two values whose enclosures still overlap at the precision
  // limit, and are narrow there, are equal (`'='`; see
  // `exactConstantOrder()`), except for an exact order (`strict`), which
  // must not take two different numbers for a tie: it goes on with the
  // steps below. A safe JavaScript integer `b` is an exact value, and it is
  // boxed for this test; any other JavaScript number is a float.
  const exactB =
    typeof b !== 'number'
      ? b
      : Number.isSafeInteger(b)
        ? a.engine.number(b)
        : undefined;
  if (exactB !== undefined && isExactConstantPair(a, exactB)) {
    const order = exactConstantOrder(a, exactB);
    if (order !== undefined && (order !== 0 || !strict))
      return order < 0 ? '<' : order > 0 ? '>' : '=';
  }
  // A float beside a number, with no tolerance: the two values at the
  // working precision (`orderOfValues()`). A function expression is
  // ordered by its value in `orderByValue()`, after the cheaper tests of
  // its sign.
  if (tolerance === undefined && isLiteralValue(a) && isLiteralValue(b)) {
    const order = orderOfValues(a, b);
    if (order !== undefined) return order;
  }
  const within =
    tolerance ??
    (isExactOperand(a) && isExactOperand(b) ? a.engine.tolerance : 0);
  const c = cmpWithTolerance(a, b, within, strict);
  if (c === undefined && !strict) {
    // `orderByValue()` compared the values of an impure operand of a call: it
    // is not evaluated again.
    if (
      tolerance === undefined &&
      (isFunction(a) || (typeof b !== 'number' && isFunction(b))) &&
      (isImpureOperand(a) || (typeof b !== 'number' && isImpureOperand(b)))
    )
      return undefined;
    // The `.N()` value of an integral is a measurement, which the rules
    // above do not order: its exact value or its estimate is compared.
    const x = withoutQuadrature(a);
    const y = typeof b === 'number' ? b : withoutQuadrature(b);
    // `Object.is()`: a JavaScript `NaN` is not `===` to itself
    if (x === a && Object.is(y, b)) return undefined;
    // `y` can also be the rounded value of a constant expression, which is
    // not compared with a bound that the rounding crosses: `x ≥ 1` does not
    // prove `x ≥ 1 + 10⁻³⁰`.
    if (typeof b !== 'number' && typeof y !== 'number') {
      const across = relationAcrossBound(x, b, y);
      if (across !== undefined) return across.relation;
      const reversed = relationAcrossBound(y, a, x);
      if (reversed !== undefined) {
        const r = reversed.relation;
        if (r === '<') return '>';
        if (r === '>') return '<';
        if (r === '<=') return '>=';
        if (r === '>=') return '<=';
        return r;
      }
    }
    const rel = cmp(x, y, tolerance);
    // `x` and `y` can be the `.N()` values of two symbols that hold
    // expressions: two values that rounding can separate are ordered as in
    // `orderByValue()`.
    if (tolerance === undefined && (rel === '<' || rel === '>')) {
      const box = (v: number | Expression) =>
        typeof v === 'number' ? a.engine.number(v) : v;
      const order = orderOfNearPair(a, box(b), x, box(y));
      if (order === 'unordered') return undefined;
      if (order !== undefined) return order < 0 ? '<' : order > 0 ? '>' : '=';
      // Two exact operands with close values (`ln 6` and `ln 2 + ln 3`, each
      // held by a symbol) are a tie, as in `eq()`.
      const [v, w] = [box(x), box(y)];
      if (
        isNumber(v) &&
        isNumber(w) &&
        isExactOperand(a) &&
        isExactOperand(b) &&
        agreeWithinTolerance(v, w)
      )
        return orderOfTie(a, b);
    }
    if (rel !== '=') return rel;
    // `x` can be the `.N()` value of a symbol with an exact value (`s` that
    // holds `Floor(1.5)`): a tie is ordered by the exact values of `a` and
    // `b`, when both have one.
    return orderOfTie(a, b);
  }
  // Two exact numbers are compared exactly, with no tolerance: `1/3` is
  // greater than `3333333333333/10¹³`, as the operator `Greater` says.
  // Outside of the tolerance the values decide the order correctly, so only
  // a tie within a tolerance is examined again.
  if (c !== '=' || within === 0) return c;
  return orderOfTie(a, b);
}

/**
 * The relation of two operands whose numeric values are a tie: the order of
 * their exact values (`exactValueOrder()`), or `'='` when it is not known.
 * `undefined` for two different values of which one is complex. An
 * expression is equal to itself, with no evaluation: the exact evaluation of
 * a sum can be slow.
 */
function orderOfTie(
  a: Expression,
  b: number | Expression
): '<' | '=' | '>' | undefined {
  if (typeof b !== 'number' && a.isSame(b)) return '=';
  const order = exactValueOrder(a, b) ?? 0;
  if (order === 'unordered') return undefined;
  return order < 0 ? '<' : order > 0 ? '>' : '=';
}

/**
 * The order of the exact values of `a` and `b`: `-1`, `0` or `1`, when both
 * are exact real numbers (integers, rationals, or rationals times the square
 * root of an integer) or pure expressions that evaluate to one
 * (`exactRealValueOf()`). When one or both are exact constant expressions
 * that are not numbers (`π`, `ln 2`; `isExactConstantExpression()`), or
 * evaluate to one (a variable that holds `ln 2`), the
 * order comes from enclosures at a raised precision
 * (`exactConstantOrder()`): the two values are equal (`0`) when, at the
 * precision limit, the enclosures still overlap and each is narrower than
 * `10^−(working + NARROW_MARGIN_DIGITS)` of their magnitude, and the order
 * is `undefined` when the enclosures are still wide there. Complex values are
 * compared by their parts (`exactComplexOrder()`), and `'unordered'` means that
 * they are different. Otherwise, `undefined`. A JavaScript number `b` is an
 * exact value only when it is a safe integer: `0.1` and `2 ** 60` are floats.
 *
 * `eq()` and `cmp()` call this function only when the two values are equal
 * within the engine tolerance, because an exact evaluation can cost much
 * more than a numeric one.
 *
 * Two exact number literals are compared at once, with no evaluation. An
 * operand that is an expression is evaluated exactly, and a comparison
 * made during that evaluation (for example, by a condition in the
 * expression) does not examine its own tie exactly: it uses the tolerance.
 * This stops a recursion with no end, because an exact evaluation can
 * compare the same values again.
 */
function exactValueOrder(
  a: Expression,
  b: number | Expression
): -1 | 0 | 1 | 'unordered' | undefined {
  const ce = a.engine;
  if (typeof b === 'number' && !Number.isSafeInteger(b)) return undefined;
  const bx = typeof b === 'number' ? ce.number(b) : b;
  if (isExactRealLiteral(a) && isExactRealLiteral(bx))
    return exactCompareNumbers(a, bx);
  // A float has no exact value: the other operand is not evaluated.
  for (const x of [a, bx])
    if (isNumber(x) && !isExactFiniteNumber(x)) return undefined;
  if (orderingExactValues.has(ce)) return undefined;
  orderingExactValues.add(ce);
  try {
    const u = exactNumberOrConstant(a.isCanonical ? a : a.canonical);
    if (u === undefined) return undefined;
    const v = exactNumberOrConstant(bx.isCanonical ? bx : bx.canonical);
    if (v === undefined) return undefined;
    // Two exact numbers are compared exactly. An exact constant expression
    // (`π`, `ln 2`) is ordered by enclosures at a raised precision. Two
    // values whose enclosures still overlap at the precision limit, and are
    // narrow there, are equal: they agree to about
    // `working + NARROW_MARGIN_DIGITS` digits (`ln 6` and `ln 2 + ln 3`).
    return exactConstantOrder(u, v) ?? exactComplexOrder(u, v);
  } finally {
    orderingExactValues.delete(ce);
  }
}

/** True when `x` is a finite exact number literal, real or complex. */
function isExactFiniteNumber(x: Expression): boolean {
  return isNumber(x) && x.isExact && x.isFinite === true;
}

/**
 * The order of the exact constants `a` and `b`, of which at least one does not
 * have a real type, by their real parts and by their imaginary parts, each pair
 * ordered by `exactConstantOrder()`:
 *
 * - `0` when both pairs are equal (`i·ln 6` and `i·ln 2 + i·ln 3`);
 * - the order of the real parts when the two imaginary parts are 0
 *   (`(1 + iπ)(1 − iπ)` and `1 + π² + 10⁻²⁰`);
 * - `'unordered'` for any other two different values.
 *
 * `undefined` for two operands with a real type, which the caller ordered with
 * `exactConstantOrder()`, and when the parts are not known: an operand has an operator that
 * `complexParts()` does not split (`√(−2)`, `Γ(i)`), or a part has no
 * enclosure. The caller then keeps its own answer. The values at a raised
 * precision do not decide instead, because some functions of a complex
 * argument have only the digits of a double at any precision, and two forms of
 * one value would then be different.
 */
function exactComplexOrder(
  a: Expression,
  b: Expression
): -1 | 0 | 1 | 'unordered' | undefined {
  if (a.type.matches('real') && b.type.matches('real')) return undefined;
  const p = exactPartsOf(a);
  if (p === undefined) return undefined;
  const q = exactPartsOf(b);
  if (q === undefined) return undefined;
  const im = exactConstantOrder(p[1], q[1]);
  if (im !== undefined && im !== 0) return 'unordered';
  const re = exactConstantOrder(p[0], q[0]);
  if (re === undefined || (re === 0 && im === undefined)) return undefined;
  if (re === 0) return 0;
  return im === 0 && exactConstantOrder(p[1], a.engine.Zero) === 0
    ? re
    : 'unordered';
}

/**
 * True when the exact constant `x` has an imaginary part that is proved not to
 * be 0: `1 + iπ/10¹⁵`. A computed value does not show it, because the rounding
 * of a real value can leave an imaginary part of that size.
 */
export function isProvedNonReal(x: Expression): boolean {
  const parts = exactPartsOf(x);
  if (parts === undefined) return false;
  const order = exactConstantOrder(parts[1], x.engine.Zero);
  return order !== undefined && order !== 0;
}

/** The real and the imaginary part of the exact constant `x`, from its
 *  evaluated form. `undefined` when they are not known, or are not exact. */
function exactPartsOf(x: Expression): [Expression, Expression] | undefined {
  const value = isNumber(x) ? x : x.evaluate();
  if (!isExactOperand(value)) return undefined;
  const parts = _complexParts(value);
  return parts?.every(isExactOperand) ? parts : undefined;
}

/**
 * The operand `x` of `exactValueOrder()` as an exact number or an exact
 * constant expression, or `undefined` when it has no such form.
 *
 * An exact constant expression that does not evaluate to an exact number
 * is given as written. Any other expression is given by its evaluated form: a
 * variable that holds `√(1 + 10⁻³⁰)` has the value of that expression.
 */
function exactNumberOrConstant(x: Expression): Expression | undefined {
  if (isNumber(x))
    return exactRealValueOf(x) ?? (isExactFiniteNumber(x) ? x : undefined);
  const value = exactSourceOf(x)?.evaluate();
  if (value !== undefined && isExactFiniteNumber(value)) return value;
  if (isExactConstantExpression(x)) return x;
  return value !== undefined &&
    isExactConstantExpression(value) &&
    hasOnlyExactValues(value)
    ? value
    : undefined;
}

/** The engines for which `exactValueOrder` is running. See
 *  `exactValueOrder`. */
const orderingExactValues = new WeakSet<Expression['engine']>();

/** The relation of `a` and `b` within `tolerance`: see `cmp`, which
 *  compares two exact numbers again with no tolerance. With a `tolerance`
 *  of 0, two values are a tie only when they are equal; `strict` is the
 *  exact order of `exactOrder()`, whose `tolerance` is 0 too. */
function cmpWithTolerance(
  a: Expression,
  b: number | Expression,
  tolerance: number,
  strict: boolean
): '<' | '=' | '>' | '>=' | '<=' | undefined {
  // A machine value's `isZeroWithTolerance(t)` tests `|x| < t`, which is
  // false for every `x` when `t` is 0. With no tolerance, only a zero is zero.
  // The engine's own tolerance is read as an exact big decimal: in the
  // `'auto'` mode above 325 digits the float `ce.tolerance` is clamped to the
  // smallest positive float, and the big decimal holds the value (`1e-398`
  // at 400 digits).
  const exactTolerance =
    tolerance === a.engine.tolerance ? a.engine._bignumTolerance : tolerance;
  const isZeroWithin = (x: NumericValue): boolean =>
    tolerance === 0 ? x.isZero : x.isZeroWithTolerance(exactTolerance);
  // Objects are UNORDERED — there is no `<` on references — so an object
  // operand answers `undefined` up front. This is a guard, not an
  // optimization: without it an object compared against a function expression
  // falls into the function branch below, which computes `a.sub(b)` and
  // `.N()`s the difference on an operand that has no numeric view at all.
  // (`docs/TYPE-SYSTEM.md`, "Equality":
  // "`cmp()` keeps returning `undefined` (objects are unordered)".)
  if (isObjectOrArray(a) || (typeof b !== 'number' && isObjectOrArray(b)))
    return undefined;

  if (isNumber(a)) {
    //
    // Special case when b is a plain machine number
    //
    if (
      typeof b !== 'number' &&
      isNumber(b) &&
      typeof b.numericValue === 'number'
    )
      b = b.numericValue;
    if (typeof b === 'number') {
      // We could be querying the sign of an EXACT number. A float is
      // compared by the code below instead.
      if (b === 0 && a.isExact) {
        const s = a.sgn;
        if (s === undefined) return undefined;
        if (s === 'zero') return '=';
        if (s === 'positive') return '>';
        if (s === 'negative') return '<';
        if (s === 'non-negative') return '>=';
        if (s === 'non-positive') return '<=';
        return undefined;
      }

      // To be mathematically equal to b, a must be a number
      const av = a.numericValue;
      if (typeof av === 'number') {
        // NaN is unordered: comparisons involving it are indeterminate
        if (Number.isNaN(av) || Number.isNaN(b)) return undefined;
        // Exact match first: `Infinity - Infinity` is NaN, so the
        // tolerance check below cannot detect equal infinities
        if (av === b) return '=';
        if (Math.abs(av - b) <= tolerance) return '=';
        return av < b ? '<' : '>';
      }
      if (av.isNaN || Number.isNaN(b)) return undefined;
      if (av.eq(b, a.engine.precision)) return '=';
      const lt = av.lt(b, a.engine.precision);
      if (lt === undefined) return undefined;
      // A tie of the difference, consistent with the machine path above and
      // the symbol branches below: two values that `isEqual` takes for
      // equal must not be ordered strictly (CM-P1-4).
      if (isZeroWithin(av.sub(a.engine._numericValue(b), a.engine.precision)))
        return '=';
      return lt ? '<' : '>';
    }

    if (!isNumber(b)) {
      // Check if b is a symbol with inequality assumptions
      if (isSymbol(b)) {
        // A non-real (complex) number cannot be ordered against a real symbol
        if (a.isComplex) return undefined;
        const aNum =
          typeof a.numericValue === 'number'
            ? a.numericValue
            : a.numericValue.re;

        if (aNum !== undefined && Number.isFinite(aNum)) {
          // We're comparing a (number) to b (symbol).
          //
          // A symbol with a known real value (e.g. Pi, or `x := 1e-12`) is
          // first compared by that value (`orderOfDoubles()`): with a
          // tolerance, a value within the tolerance of `a` is equal to it
          // (`isEqual` is `true`), so the bounds must not order it strictly
          // (CM-P1-4).
          const bSymNum = b.re;
          const bHasValue =
            typeof bSymNum === 'number' &&
            Number.isFinite(bSymNum) &&
            b.im === 0;
          if (bHasValue && !strict) {
            const o = orderOfDoubles(aNum, bSymNum, tolerance);
            if (o !== undefined) return o;
          }

          // Otherwise, the relation of `b` to `a` that the bounds of `b`
          // entail, reversed. A strict relation or an equality is final. A
          // weak one (`b ≥ a`) is returned only when the value of `b` does
          // not give a stricter one below.
          const fromBounds = relationFromSymbolBounds(b, a);
          const rel =
            fromBounds === '>'
              ? '<'
              : fromBounds === '<'
                ? '>'
                : fromBounds === '>='
                  ? '<='
                  : fromBounds === '<='
                    ? '>='
                    : fromBounds;
          if (rel === '<' || rel === '>' || rel === '=') return rel;

          // With no tolerance, the machine value of the symbol is not
          // enough: `π.re` is the float `3.141592653589793`, which is not
          // `π`. See `orderByValue`.
          if (bHasValue) return orderByValue(a, b, tolerance, strict) ?? rel;
          if (rel !== undefined) return rel;
        }
        // A signed infinity is ordered against a finite value.
        if (aNum !== undefined && isSignedInfinity(aNum))
          return orderByValue(a, b, tolerance, strict);
        return undefined;
      }
      // A function expression (`1 + π`): the branch below that orders a
      // function expression against a number answers, and its relation is
      // reversed here. Without this, `3 < 1 + π` had no answer while
      // `1 + π > 3` had one.
      if (isFunction(b)) {
        // Against a zero, `cmp(b, 0)` reads the sign of `b` first, as
        // `cmp(b, a)` with `b` a function expression does. The call is to
        // `cmpWithTolerance()`, not `cmp()`: the outer `cmp()` examines a
        // tie again exactly, and it must do so only once.
        const r = cmpWithTolerance(b, a.isSame(0) ? 0 : a, tolerance, strict);
        if (r === '<') return '>';
        if (r === '>') return '<';
        if (r === '<=') return '>=';
        if (r === '>=') return '<=';
        return r;
      }
      return undefined;
    }

    const av = a.numericValue;
    const bv = b.numericValue as NumericValue;
    // NaN is unordered: comparisons involving it are indeterminate
    if (bv.isNaN) return undefined;
    if (typeof av === 'number') {
      if (Number.isNaN(av)) return undefined;
      // Exact equality first: `Infinity - Infinity` is NaN, so the tolerance
      // check below cannot detect equal infinities.
      if (bv.eq(av, a.engine.precision)) return '=';
      const gt = bv.lt(av, a.engine.precision); // is `bv < av`? undefined when unordered (complex)
      if (gt === undefined) return undefined;
      // A tie of the difference, consistent with the machine and symbol
      // branches of cmp(): two values that `isEqual` takes for equal must
      // not be ordered strictly (CM-P1-4).
      if (isZeroWithin(bv.sub(a.engine._numericValue(av), a.engine.precision)))
        return '=';
      return gt ? '>' : '<';
    }
    if (av.isNaN) return undefined;
    if (av.eq(bv, a.engine.precision)) return '=';
    const lt = av.lt(bv, a.engine.precision);
    if (lt === undefined) return undefined;
    if (isZeroWithin(av.sub(bv, a.engine.precision))) return '=';
    return lt ? '<' : '>';
  }

  if (typeof b === 'number') {
    // Check if a is a symbol with inequality assumptions
    if (isSymbol(a)) {
      // We're comparing a (symbol) to b (number).
      //
      // A symbol with a known real value (e.g. Pi, ExponentialE, or
      // `x := 1e-12`) is first compared by that value, as in the
      // number-to-symbol branch above (CM-P1-4).
      const aNum = a.re;
      const aHasValue = !Number.isNaN(aNum) && a.im === 0;
      if (aHasValue && !strict && Number.isFinite(aNum) && Number.isFinite(b)) {
        const o = orderOfDoubles(aNum, b, tolerance);
        if (o !== undefined) return o;
      }

      // Otherwise, the relation that the bounds of `a` entail. A strict
      // relation or an equality is final. A weak one (`a ≥ b`) is returned
      // only when the value of `a` does not give a stricter one below.
      const rel = relationFromSymbolBounds(a, b);
      if (rel === '<' || rel === '>' || rel === '=') return rel;

      // Fall back to the symbol's known numeric value. With no tolerance,
      // or with a signed infinity, see `orderByValue`.
      if (aHasValue)
        return orderByValue(a, a.engine.number(b), tolerance, strict) ?? rel;
      if (rel !== undefined) return rel;
    }

    // Handle function expressions (e.g., Negate(Pi)) compared to a number
    if (isFunction(a)) {
      // Against a zero, a strict sign is final. A weak sign (`|t| ≥ 0`) is
      // returned only when the value of `a` does not give a stricter order
      // (`|sin(0.5)| > 0`).
      let weak: '>=' | '<=' | undefined = undefined;
      if (b === 0) {
        const s = a.sgn;
        if (s === 'zero') return '=';
        if (s === 'positive') return '>';
        if (s === 'negative') return '<';
        if (s === 'non-negative') weak = '>=';
        if (s === 'non-positive') weak = '<=';
      }
      if (Number.isNaN(b)) return undefined;
      return orderByValue(a, a.engine.number(b), tolerance, strict) ?? weak;
    }
    return undefined;
  }

  //
  // Do we have at least one function expression?
  //
  // Note: we could have `1-x` and `x` (a symbol), so they don't have
  // to both be function expressions.
  //
  // Tensor values first: only equality applies, and this must PRECEDE the
  // generic function branch — a tensor value is a `List` function
  // expression, and the numeric-difference logic there returns `undefined`
  // for it (the old bottom-of-function tensor branch was unreachable for
  // the same reason, for `BoxedTensor` too). Delegate to `eq` (tolerant,
  // NaN-aware, cell-type-agnostic): `[Rgb,Rgb] ≤ [Rgb,Rgb]` is `true`
  // via `=`.
  if (isTensorValue(a) && typeof b !== 'number' && isTensorValue(b))
    return eq(a, b) === true ? '=' : undefined;

  if (isFunction(a) || isFunction(b)) {
    // If the function has a special handler for equality, use it. Only a
    // definite `true` means equal; `false` (definitely not equal) and
    // `undefined` (unknown) fall through to the numeric comparison below.
    const cmp = isFunction(a) ? a.operatorDefinition?.eq?.(a, b) : undefined;
    if (cmp === true) return '=';

    // Against a zero, the sign of `a` is read first, as for the operands in
    // the other order (`cmp(0, a)`, in the number branch above). Without
    // this, `√a < 0` had no answer with `a > 0`, while `0 < √a` had one.
    if (isFunction(a) && isNumber(b) && b.isSame(0))
      return cmpWithTolerance(a, 0, tolerance, strict);

    return orderByValue(a, b, tolerance, strict);
  }

  //
  // A symbol
  //
  if (isSymbol(a)) {
    // A symbol without a value is equal to itself
    if (isSymbol(b) && a.symbol === b.symbol)
      return isSameOfName(a, b) ? '=' : undefined;

    // Symbols may have special comparision handlers
    const cmpResult = a.valueDefinition?.cmp?.(b);
    if (cmpResult) return cmpResult;
    const eqResult = a.valueDefinition?.eq?.(b);
    if (eqResult === true) return '=';

    // Symbol-vs-symbol ordering from the bounds of the two symbols (SYM
    // P2-8): e.g. `assume(s > 4); assume(t < 1)` ⇒ `s > t`. Only a bounds
    // separation decides the relation; overlapping bounds stay `undefined`
    // (fail closed). The bounds of a symbol include its declared range and
    // its sign (`symbolBounds`), so `p: integer<1..>` is greater than
    // `q: integer<..0>`.
    //
    // Against a number, the relation is the one the bounds of `a` entail.
    //
    // When both sides have a known real value, the values are compared
    // first (`orderOfDoubles()`): with a tolerance, two values within the
    // tolerance are equal (`isEqual` is `true`), so the bounds must not
    // order them strictly (CM-P1-4).
    //
    // Otherwise, a strict relation or an equality from the bounds is final.
    // A weak one (`a ≥ b`) is returned only when the values of the symbols
    // do not give a stricter one below: with `x := 0` and `y := 0`, the
    // signs give only `x ≥ y`, and the values give `x = y`.
    const aNum = a.re;
    const bx = typeof b === 'number' ? a.engine.number(b) : b;
    const bNum = bx.re;
    const haveValues =
      !Number.isNaN(aNum) && a.im === 0 && !Number.isNaN(bNum) && bx.im === 0;
    if (
      haveValues &&
      !strict &&
      Number.isFinite(aNum) &&
      Number.isFinite(bNum)
    ) {
      const o = orderOfDoubles(aNum, bNum, tolerance);
      if (o !== undefined) return o;
    }

    let rel: BoundRelation | undefined = undefined;
    if (typeof b !== 'number' && isSymbol(b)) {
      const ba = symbolBounds(a);
      const bb = symbolBounds(b);
      if (!admitsNoValue(ba) && !admitsNoValue(bb)) rel = compareBounds(ba, bb);
      // The bounds of `π` are the floats of its type, which are not its value:
      // `a ≤ 3.141592653589793` admits an exact number just above `π` that
      // rounds to that float. `cmp()` then compares `a` with the constant
      // itself (`relationAcrossBound()`).
      if (
        (rel === '<=' || rel === '>=') &&
        [a, b].some((x) => isExactConstantExpression(x) && isExactOperand(x))
      )
        rel = undefined;
    } else if (isNumber(b) && !b.isComplex) {
      // Only compare against a provably real number (a complex value is
      // unordered and its bounds relationship is indeterminate).
      rel = relationFromSymbolBounds(a, b);
    }
    if (rel === '<' || rel === '>' || rel === '=') return rel;

    // Fall back to the symbol's known numeric value (e.g. Pi, ExponentialE).
    // Only order if both sides are provably real. With no tolerance, or
    // with a signed infinity, see `orderByValue`.
    if (haveValues) return orderByValue(a, bx, tolerance, strict) ?? rel;

    return rel;
  }

  //
  // A character
  //
  // Ordered by the NFC CODE-POINT sequence of the cluster, not by
  // `String.prototype.<`: that compares UTF-16 code UNITS, which places every
  // astral character (U+10000 and above, encoded as a surrogate pair starting
  // at 0xD800) BELOW U+E000–U+FFFF — an order no reader expects. The
  // character/string bridge applies here too, so a one-cluster string on
  // either side is compared by the same rule
  // (`docs/STRING_ROADMAP.md`, decision D8).
  // The bridge stops there: a string of two or more clusters is NOT a
  // character, and ordering it against one would answer a comparison the
  // design leaves inert, so that pair yields `undefined`. A string's `count`
  // is its number of NFC grapheme clusters, which is the same "exactly one
  // character" test `isSingleGraphemeCluster` (`boxed-character.ts`) applies —
  // read here off the string's own facet, since importing that module into
  // this one would close a dependency cycle through
  // `abstract-boxed-expression.ts`.
  if (isCharacter(a) || (typeof b !== 'number' && isCharacter(b))) {
    const scalarsOf = (x: Expression): number[] | undefined => {
      if (isCharacter(x)) return x.unicodeScalars;
      if (isString(x) && x.count === 1) return x.unicodeScalars;
      return undefined;
    };
    const sa = scalarsOf(a);
    const sb = typeof b === 'number' ? undefined : scalarsOf(b);
    if (sa === undefined || sb === undefined) return undefined;
    const n = Math.min(sa.length, sb.length);
    for (let i = 0; i < n; i++) {
      if (sa[i] < sb[i]) return '<';
      if (sa[i] > sb[i]) return '>';
    }
    if (sa.length === sb.length) return '=';
    return sa.length < sb.length ? '<' : '>';
  }

  //
  // A string
  //
  if (isString(a)) {
    if (!isString(b)) return undefined;
    if (a.string === b.string) return '=';
    return a.string < b.string ? '<' : '>';
  }

  // (Tensor equality is handled ABOVE the function-expression branch —
  // a tensor value IS a function expression and never reaches this point.)

  return undefined;
}

/**
 * The order of `a` and `b` for an operator that orders values (`Max`,
 * `Min`, `Clamp`, `Sort`, `ArgMax`…): `-1`, `0` or `1`, or `undefined` when
 * the order is not known (a free symbol, a complex value).
 *
 * The order is EXACT: two different numbers are never a tie, however close
 * they are, so `Max(1e-12, 2e-12)` is `2e-12`. The relational predicates
 * (`isLess`, `isEqual`) apply the engine tolerance, and with it `1e-12` and
 * `2e-12` compare as equal. A compiled `Math.max` compares exactly too.
 *
 * Two real number literals compare by their values (`exactCompareNumbers`),
 * also when a float64 cannot hold them (`10^-400`). Other operands (`π`,
 * `√2 + 1`) compare by `cmp` with a zero tolerance: two exact values of
 * which one is an exact constant expression by enclosures at a raised
 * precision (`exactConstantOrder`), the others at working precision.
 * A weak relation (`'<='` or `'>='`, from an assumption) does not order
 * the operands and gives `undefined`.
 *
 * When the working precision does not decide the order of two constants
 * (the computed difference is not larger than the bound on its error),
 * these steps are tried, in this order:
 *
 * 1. The same comparison at a higher precision (`raisedPrecision`): two
 *    DIFFERENT constants that are closer than the rounding error of the
 *    working precision (`√(2 + 10⁻³⁰)` and `√2` at 21 digits) are ordered
 *    at 50 digits. The result is exact, as at the working precision: the
 *    order is known only when the difference is larger than its error
 *    bound. This is also done at machine precision.
 * 2. A symbolic proof that the two constants are EQUAL: `a − b` simplifies
 *    to the literal `0` (or `b − a` does). Two equal constants (`ln 6` and `ln 2 + ln 3`,
 *    `sin²1 + cos²1` and `1`) have a difference of exactly zero, and no
 *    precision can separate them: without this step, they are never
 *    ordered. The probabilistic verdict of `isIdenticallyEqual()` is not
 *    used: for two constants its sampling is a numeric evaluation, which
 *    step 3 already does.
 *
 *    Steps 1 and 2 are both exact, so they cannot disagree: a pair that the
 *    raised precision orders is not equal, and a proved-equal pair is never
 *    ordered by an error bound. Their order changes only the cost, with one
 *    exception: an error thrown by a host value function at the raised
 *    precision now reaches the caller also for a pair that the proof would
 *    have decided (a host constant that fails at a higher precision). The
 *    raised comparison runs first because it is much cheaper than a
 *    simplification and decides the common case, two constants that are
 *    close but different: a `Sort` of 200 such logarithms spent 65% of its
 *    time in failed proofs when the proof came first (measured
 *    2026-09-24). Two equal constants pay for both steps.
 * 3. Only when `options.tieWithinTolerance` is set: a TOLERANCE TIE. The
 *    two constants are a tie (`0`) when their values at the working
 *    precision differ by no more than the engine tolerance relative to
 *    `max(|a|, |b|, 1)`. This was the order of `Max`, `Min` and `Sort`
 *    before their order became exact. It is the last step because it can
 *    be wrong: two different constants within the tolerance of each other
 *    are a tie. It never orders two constants: it gives `0` or
 *    `undefined`, never `-1` or `1`. The callers that choose an extremum
 *    or sort a list set it (`Max`, `Min`, `Clamp`, `Sort`), because an
 *    answer that is one of two nearly equal values is better for them than
 *    no answer. A caller that reads a sign from the order (`Abs`, the
 *    argument of a complex number) does not set it: a tie with zero would
 *    make a negative value non-negative.
 *
 * Steps 1 and 2 are not run again inside themselves, for the same engine
 * (`resolvingTie`): the evaluations of step 1 and the simplification of
 * step 2 can evaluate an operator that calls `exactOrder` (`Abs`, `Max`),
 * and a nested run would simplify inside a simplification, which can
 * recurse without end. No simplification rule calls `exactOrder` directly;
 * it is reached from the evaluate handlers of the operators above, which a
 * simplification can call, and the guard bounds that case to one nested
 * simplification.
 */
export function exactOrder(
  a: Expression,
  b: Expression,
  options?: { tieWithinTolerance?: boolean }
): -1 | 0 | 1 | undefined {
  // A pair with a value of a value kind whose kind type declares `compare`
  // is ordered by the hooks (`kindCompare()`), for `Max`, `Min`, `Clamp`
  // and `Sort`; a pair that the hooks do not order, or that has no order
  // (`'unordered'`: a measurement with a complex nominal), is not ordered.
  // A measurement is ordered by its nominal (`MEASUREMENT_ARITHMETIC`,
  // `library/measurement-arithmetic.ts`): `min(0.1, ∫₀¹ e^(−x²) dx)` under
  // `.N()` is `0.1`, the quadrature being a measurement.
  // `'<='` and `'>='` (two enclosures that touch) are not a total order:
  // the pair is not ordered here (`orderAnswer()`).
  const kindOrder = engineHasKindValues(a.engine)
    ? kindCompare(a, b)
    : undefined;
  if (kindOrder !== undefined) return orderAnswer(kindOrder, 'total');
  const order = orderAtWorkingPrecision(a, b);
  if (order !== undefined) return order;
  const ce = a.engine;
  if (resolvingTie.has(ce) || !isRealConstantPair(a, b)) return undefined;
  resolvingTie.add(ce);
  try {
    const raised = orderAtRaisedPrecision(a, b);
    if (raised !== undefined) return raised;
    if (isProvedEqual(a, b)) return 0;
    if (options?.tieWithinTolerance === true && isWithinTolerance(a, b))
      return 0;
    return undefined;
  } finally {
    resolvingTie.delete(ce);
  }
}

/** The engines for which `exactOrder` is running its steps for an
 *  undecided order (a symbolic proof, a higher precision). See
 *  `exactOrder`. One set for all the engines, so that a comparison in one
 *  engine does not skip the steps of a comparison in another engine. */
const resolvingTie = new WeakSet<Expression['engine']>();

/**
 * The precision of the raised comparison of `exactOrder` (step 1): twice the
 * working precision, at least 50 digits and at most 100 digits. At 21
 * digits (the default), the attempt is at 50 digits: `cos(10⁻²⁰) − 1`, which
 * is `−5·10⁻⁴¹`, needs about 44 digits. A precision of 100 digits or more is
 * not raised.
 */
function raisedPrecision(digits: number): number {
  return Math.min(100, Math.max(2 * digits, 50));
}

/** The order of `a` and `b` at the working precision: see `exactOrder`,
 *  which adds the steps for an order that this one does not decide. */
function orderAtWorkingPrecision(
  a: Expression,
  b: Expression
): -1 | 0 | 1 | undefined {
  // `exactCompareNumbers()` reads a double by its shortest digits beside a
  // decimal, and by its binary value beside an exact number. With both
  // readings the order of a list is not consistent, so the binary value is
  // used here.
  const order = orderOfDoubleAndDecimal(a, b) ?? exactCompareNumbers(a, b);
  if (order !== undefined) return order;
  // Some branches of `cmp` decide only one operand order (a number against
  // a symbol with assumed bounds), so both directions are probed.
  const c = cmp(a, b, 0);
  if (c === '<') return -1;
  if (c === '>') return 1;
  if (c === '=') return 0;
  const r = cmp(b, a, 0);
  if (r === '<') return 1;
  if (r === '>') return -1;
  if (r === '=') return 0;
  return undefined;
}

/**
 * True when `a` and `b` are both constants (no unknowns) that can be real
 * numbers: the steps of `exactOrder` for an undecided order apply only to
 * them. A collection, a NaN and a value whose type is complex and not real
 * are excluded.
 */
function isRealConstantPair(a: Expression, b: Expression): boolean {
  for (const x of [a, b]) {
    if (x.unknowns.length > 0) return false;
    if (x.isCollection === true || x.isNaN === true) return false;
    if (!x.type.matches('number') || isNonRealComplex(x)) return false;
  }
  return true;
}

/**
 * True when `a − b` simplifies to the literal `0`: a proof that the
 * constants `a` and `b` are equal. The difference is built with
 * `ce.function`, not `a.sub(b)`, which can fold two exact radicals into
 * a float (see `orderByValue`).
 */
function isProvedEqual(a: Expression, b: Expression): boolean {
  // Both differences are tried: `simplify()` is not symmetric, it reduces
  // `(sin²1 + cos²1) − 1` and `ln 8 − 3 ln 2` to 0 but not `1 − sin²1 − cos²1`
  // or `3 ln 2 − ln 8`, and the answer must not depend on the order of the
  // operands.
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    const difference = a.engine.function('Subtract', [x, y]);
    if (difference.isSame(0)) return true;
    const simplified = difference.simplify();
    if (isNumber(simplified) && simplified.isSame(0)) return true;
  }
  return false;
}

/**
 * The order of the real constants `a` and `b` with the precision raised to
 * `raisedPrecision`, or `undefined` when it is not decided or when the
 * precision cannot be raised.
 *
 * The comparison at the raised precision is the part of `orderByValue`
 * (with no tolerance) that depends on the precision: the approximation of
 * each operand, then the approximation of their difference. The other
 * steps of `orderAtWorkingPrecision` do not depend on the precision, and
 * they did not decide the order.
 *
 * The precision is raised with `_withTransientPrecision`, which sets the
 * precision of the engine and of the big decimals and restores both on
 * every exit, also when a host function throws. The precision of the
 * engine must be raised too, not only the precision of the big decimals:
 * the evaluation of `sin`, `cos` and `tan` rounds a value smaller than its
 * rounding error at the precision of the engine to 0 (`chopBignumDust`),
 * and at the working precision that error is larger than the error bound at
 * the raised precision. It does not use the `precision` setter of the
 * engine: the setter resets the engine (every cached value is discarded and
 * the cache axes advance), and here it would do so twice for each
 * comparison. Without a reset, the cached values keep the working
 * precision, so the approximations do not read them: the value of a
 * constant (`π`, `e`, `γ`) is computed again from its definition at the
 * raised precision (`constantApproximation`), and the approximations are
 * kept apart from the ones at the working precision (see
 * `approximations`). The tolerance of the engine does not change.
 *
 * This is also done at machine precision. A number literal made at
 * machine precision gets its value at the raised precision: the factory
 * of its float value (`ExactNumericValue.factory`, which is
 * `ce._inexactNumericValue`) reads the precision of the engine when it is
 * called. When the factory was chosen at the precision of the literal's
 * creation, the value of such a literal was a double at any later
 * precision, with the error of a double and not the error that the bound
 * assumes, and at 50 digits the order of `√(2 + 10⁻³⁰)` against `√2` was
 * `−1`.
 *
 * This step is also done while a computation holds scratch declaration
 * scopes (`_scratchDeclarationScopes`). It was skipped there when it used
 * the `precision` setter, because the reset clears that list; without a
 * reset, the list does not change.
 */
function orderAtRaisedPrecision(
  a: Expression,
  b: Expression
): -1 | 0 | 1 | undefined {
  const ce = a.engine;
  const precision = ce.precision;
  const raised = raisedPrecision(precision);
  if (raised <= precision) return undefined;
  const atRaisedPrecision = <T>(fn: () => T): T =>
    ce._withTransientPrecision(raised, () => {
      atTransientPrecision.add(ce);
      try {
        return fn();
      } finally {
        atTransientPrecision.delete(ce);
      }
    });
  // The approximation of each operand.
  let order = atRaisedPrecision(() => orderOfApproximations(a, b));
  // The approximation of the difference `a − b`, which can be decided when
  // the operands are not: the terms that `a` and `b` have in common cancel
  // in the difference. Two complex values have no order, even when their
  // difference is real: their values are read at the working precision,
  // where the values of the constants are the ones that the engine keeps.
  if (order === undefined && isRealValue(a) && isRealValue(b))
    order = atRaisedPrecision(() => {
      const diff = a.sub(b);
      if (diff.unknowns.length > 0) return undefined;
      // A difference that `a.sub(b)` rounded to a float is not used (see
      // `orderByValue`).
      if (
        containsInexactLiteral(diff) &&
        !containsInexactLiteral(a) &&
        !containsInexactLiteral(b)
      )
        return undefined;
      return signOfApproximation(diff);
    });
  if (order === '<') return -1;
  if (order === '>') return 1;
  return undefined;
}

/**
 * The engines that compute at a precision set by `_withTransientPrecision`
 * (see `orderAtRaisedPrecision`). For them, `approximate` computes the
 * value of a constant from its definition, not from the value that the
 * engine keeps at its working precision.
 */
const atTransientPrecision = new WeakSet<Expression['engine']>();

/**
 * The number of digits added to the working precision for the first
 * enclosure of `refineExactConstants`. With these digits, the first
 * enclosure decides a value that is not within about `10⁻¹⁰` (relative) of
 * the point where the result jumps, which is the common case.
 */
const ENCLOSURE_GUARD_DIGITS = 10;

/**
 * The largest number of digits that `refineExactConstants` adds to the
 * working precision. At the default working precision (21 digits), the
 * enclosures are computed at 31, 62 and 121 digits, and a value within about
 * `10⁻¹¹⁵` (relative) of a jump is not decided. Mathematica stops at 50 extra
 * digits (`$MaxExtraPrecision`). A value that is exactly at a jump (an
 * identity such as `(√2 + √3)² − 2√6 = 5`) is never decided by an
 * enclosure, and it pays for all the levels: this limit bounds that cost.
 */
const MAX_EXTRA_DIGITS = 100;

/**
 * True when `x` is an EXACT constant expression that is not a number
 * literal: a pure function expression with no unknowns whose number
 * literals are all exact and whose symbols are all constants (`π·10³⁰`,
 * `e^10`, `√2 + √3`, `ln 2`, `sin 1`). Its value is known to any precision,
 * so a function that jumps at a point (`Floor`, `Sign`, `Less`) can decide
 * its result with `refineExactConstants`. A float literal anywhere makes the
 * expression inexact: its value is known only to the precision of the float.
 *
 * Only the leaves are read: `N(1/7)` gives `true`, although its value is a
 * float. A caller that needs an exact value evaluates `x`
 * (`exactFormOfConstant()`), and `isExactOperand()` refuses a call of `N`.
 */
export function isExactConstantExpression(x: Expression): boolean {
  if (!isFunction(x) && !isSymbol(x)) return false;
  if (x.isPure !== true || x.unknowns.length > 0) return false;
  return hasOnlyConstantLeaves(x, true);
}

/**
 * True when `x` is a constant expression that is not a number literal: a
 * pure function expression with no unknowns whose leaves are number
 * literals, exact or not, and constant symbols (`2.5/π`, `π·10³⁰`). Its
 * numeric value (`.N()`) is fixed, but with a float leaf it is known only to
 * the precision of the float. `isExactConstantExpression()` is the exact
 * case.
 */
export function isConstantExpression(x: Expression): boolean {
  if (!isFunction(x) && !isSymbol(x)) return false;
  if (x.isPure !== true || x.unknowns.length > 0) return false;
  return hasOnlyConstantLeaves(x, false);
}

/**
 * True when every leaf of `x` is a number (an exact number when `exact`) or
 * a constant. A node that the walk met before (`seen`) is not walked again:
 * an expression can use one node at many places, and the exact value of a
 * loop that reads its variable twice in each pass has twice as many paths
 * after each pass (CE-1673).
 */
function hasOnlyConstantLeaves(
  x: Expression,
  exact: boolean,
  seen: Set<Expression> = new Set()
): boolean {
  if (isNumber(x)) return !exact || x.isExact;
  if (isSymbol(x)) return x.isConstant === true;
  if (!isFunction(x)) return false;
  if (seen.has(x)) return true;
  seen.add(x);
  return x.ops.every((op) => hasOnlyConstantLeaves(op, exact, seen));
}

/**
 * The number of digits beyond the working precision to which two values
 * must agree, at the last precision of `refineExactConstants`, before a
 * caller may take them to be equal (or a value to be at a jump). At the
 * default working precision (21 digits), the enclosures must be narrower
 * than `10⁻⁷¹` (relative to the scale the caller gives). An enclosure that
 * is still wide at the last precision (the value of `sin(10⁶⁰⁰)`, whose
 * error grows with its argument) never counts as a tie: the caller keeps
 * its previous answer.
 */
const NARROW_MARGIN_DIGITS = 50;

/**
 * The largest magnitude, as a number of decimal digits, of a value that
 * `refineExactConstants` encloses. The precision limit grows with the
 * magnitude of the values (a floor of `π·10²⁰⁰` needs more than 200
 * digits), and above this magnitude the enclosures are not computed at all:
 * `Floor(π^1000000)` would need about 500000 digits.
 */
const MAX_MAGNITUDE_DIGITS = 500;

/**
 * The test that `refineExactConstants` gives to `decide`: true only at the
 * last precision, when the enclosure `[lo, hi]` is narrower than
 * `10^−(working + NARROW_MARGIN_DIGITS)` times `scale` (1 when omitted).
 */
export type NarrowAtLimit = (
  lo: BigDecimal,
  hi: BigDecimal,
  scale?: BigDecimal
) => boolean;

/**
 * The result of `decide` for the enclosures of the real constants `xs`,
 * computed at a precision that is raised until `decide` gives a result, or
 * `undefined` when the precision limit is reached first, or when an
 * operand has no enclosure.
 *
 * An enclosure is an interval `[lo, hi]` of big decimals that contains the
 * exact value. It is the value computed by `approximate` with its error
 * bound added and subtracted (the addition and the subtraction of big
 * decimals are exact). The first precision is the working precision plus
 * `ENCLOSURE_GUARD_DIGITS`, then the precision is doubled, up to the
 * limit: the working precision plus `MAX_EXTRA_DIGITS`, plus the number of
 * integer digits of the largest end of the first enclosures (a floor of
 * `π·10²⁰⁰` needs all the integer digits, and the first enclosure of
 * `sin(10²⁰⁰)` is wide because its error grows with its argument). When
 * that number of digits is more than `MAX_MAGNITUDE_DIGITS`, the result is
 * `undefined` after the first enclosures. This is how Mathematica decides
 * `Floor[Pi 10^30]`.
 *
 * `decide` gets a test, `narrowAtLimit(lo, hi, scale)`, that is true only
 * at the last precision and only when the width of `[lo, hi]` is at most
 * `10^−(working + NARROW_MARGIN_DIGITS)·scale`. When enclosures still
 * overlap (or still contain a jump) there and they are that narrow, a
 * caller can take the values to be equal, or the value to be AT the jump,
 * as Mathematica does when it reaches `$MaxExtraPrecision`
 * (`N[Floor[(Sqrt[2] + Sqrt[3])^2 - 2 Sqrt[6]]]` is `5`): the values agree
 * to about `working + NARROW_MARGIN_DIGITS` digits, and such values are
 * usually equal (an identity). The accepted consequence: two different
 * values that agree to that many digits are taken to be equal
 * (`Less(kπ, kπ + 10⁻¹⁵⁰)` is `False`). A caller that must not guess does
 * not use the test.
 *
 * The enclosure is sound under the error model of `approximate`: each
 * operator computes its value to within 100 units in the last digit of the
 * exact value of its rounded operands, at the precision that is in force.
 * An operator for which no error bound is known gives no enclosure, and
 * then the result is `undefined` at once (a higher precision does not give
 * a bound). When every operator has an error bound, an operand with no
 * enclosure is tried again at the next precision: the enclosure of a
 * denominator can contain 0 only because its terms cancel at this
 * precision (`1/(√(10⁸⁰ + 1) − 10⁴⁰)`, whose floor is `2·10⁴⁰`, has no
 * enclosure below about 81 digits).
 *
 * The precision is raised with `_withTransientPrecision` (see
 * `orderAtRaisedPrecision`): the value of a constant is computed again at
 * each precision, and no value is cached for the working precision. `decide`
 * runs at the raised precision too.
 *
 * A call made while another one runs for the same engine (an operator in
 * `xs` that calls this function when it is evaluated) gives `undefined`:
 * this stops a recursion with no end.
 *
 * `extraDigits` replaces `MAX_EXTRA_DIGITS` for a computation that can lose
 * more digits than that (the determinant of a matrix of close values).
 */
export function refineExactConstants<T>(
  xs: ReadonlyArray<Expression>,
  decide: (
    enclosures: [BigDecimal, BigDecimal][],
    narrowAtLimit: NarrowAtLimit
  ) => T | undefined,
  extraDigits = MAX_EXTRA_DIGITS
): T | undefined {
  if (xs.length === 0) return undefined;
  const ce = xs[0].engine;
  if (refiningConstants.has(ce)) return undefined;
  const working = Math.max(ce.precision, MACHINE_PRECISION);
  let limit = working + extraDigits;
  const narrowWidth = new BigDecimal(`1e${-(working + NARROW_MARGIN_DIGITS)}`);
  refiningConstants.add(ce);
  try {
    let digits = working + ENCLOSURE_GUARD_DIGITS;
    let first = true;
    while (true) {
      const step = ce._withTransientPrecision(digits, () => {
        atTransientPrecision.add(ce);
        try {
          const logUnit = logRoundingUnit(ce);
          const enclosures: [BigDecimal, BigDecimal][] = [];
          for (const x of xs) {
            const a = approximate(x, logUnit);
            if (a === undefined)
              return {
                bounded: hasErrorModel(x),
                measured: false,
                result: undefined,
              };
            const v = bigDecimalOf(a.value);
            if (!v.isFinite())
              return { bounded: false, measured: false, result: undefined };
            const e = errorBound(a.logError);
            enclosures.push([v.sub(e, digits), v.add(e, digits)]);
          }
          if (first) {
            // The number of integer digits of the largest end.
            let magnitude = 0;
            for (const [lo, hi] of enclosures)
              for (const end of [lo, hi])
                magnitude = Math.max(
                  magnitude,
                  Math.ceil(logAbs(end) / Math.LN10)
                );
            if (magnitude > MAX_MAGNITUDE_DIGITS)
              return { bounded: false, measured: true, result: undefined };
            limit += magnitude;
          }
          const atLimit = digits >= limit;
          const narrowAtLimit: NarrowAtLimit = (lo, hi, scale) =>
            atLimit &&
            hi
              .sub(lo, digits)
              .lte(scale === undefined ? narrowWidth : narrowWidth.mul(scale));
          return {
            bounded: true,
            measured: true,
            result: decide(enclosures, narrowAtLimit),
          };
        } finally {
          atTransientPrecision.delete(ce);
        }
      });
      // The magnitude is measured on the first enclosures that are computed,
      // which are not at the first precision when an operand had none there.
      if (step.measured) first = false;
      if (step.result !== undefined) return step.result;
      if (!step.bounded || digits >= limit) return undefined;
      digits = Math.min(2 * digits, limit);
    }
  } finally {
    refiningConstants.delete(ce);
  }
}

/**
 * The operators that have an error bound in `propagatedError`: the labels
 * of its `switch`. Keep the two lists the same.
 */
const OPERATORS_WITH_ERROR_BOUND = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Abs',
  'Multiply',
  'Divide',
  'Square',
  'Sqrt',
  'Root',
  'Power',
  'Exp',
  'Ln',
  'Lb',
  'Lg',
  'Log',
  'Sin',
  'Cos',
  'Tan',
  'Cot',
  'Sec',
  'Csc',
  'Arctan',
  'Arcsin',
  'Arccos',
  'Sinh',
  'Cosh',
  'Tanh',
  'Arsinh',
  'Gamma',
  'Erf',
  'Erfc',
  'Erfi',
  'Zeta',
  'Arcosh',
  'Artanh',
]);

/**
 * True when every operator in `x` has an error bound
 * (`OPERATORS_WITH_ERROR_BOUND`). Then an approximation of `x` that has no
 * bound at one precision can have one at a higher precision (see
 * `refineExactConstants`). A symbol whose value is a function expression
 * (a constant such as the golden ratio, or a symbol with an assigned
 * expression) is approximated from that expression (`computeApproximation`),
 * so the value is followed: the symbol has an error model when its value
 * has one. Any other symbol is a leaf, which has an error model.
 */
function hasErrorModel(x: Expression): boolean {
  if (isNumber(x)) return true;
  if (isSymbol(x)) {
    const value = x.value;
    return value !== undefined && isFunction(value)
      ? hasErrorModel(value)
      : true;
  }
  if (!isFunction(x) || !OPERATORS_WITH_ERROR_BOUND.has(x.operator))
    return false;
  return x.ops.every((op) => hasErrorModel(op));
}

/** The engines for which `refineExactConstants` is running. See
 *  `refineExactConstants`. */
const refiningConstants = new WeakSet<Expression['engine']>();

/**
 * A big decimal that is not less than `e^logError`: a power of 10, with a
 * margin for the machine arithmetic of the logarithms (`LOG_SLACK`). `0`
 * when the value is exact (`logError` is `-Infinity`).
 */
function errorBound(logError: number): BigDecimal {
  if (logError === -Infinity) return BigDecimal.ZERO;
  const k = Math.ceil((logError + LOG_SLACK) / Math.LN10);
  return new BigDecimal(`1e${k}`);
}

/**
 * The exact form of `x`, an exact real number literal or an exact constant
 * expression (`isExactConstantExpression`): `x` evaluated exactly, when the
 * result is an exact real number literal or an exact constant expression,
 * and `undefined` otherwise.
 *
 * The functions that refine an exact constant (`exactConstantOrder`,
 * `exactConstantValue`, and the rounding functions and `Sign` in
 * `library/arithmetic.ts`) evaluate it exactly first. An evaluation that
 * gives an exact number (`π + 10⁻¹⁵⁰ − π` is `10⁻¹⁵⁰`) is used exactly, with
 * no enclosure. Otherwise the enclosure is computed for the evaluated form,
 * which has fewer terms that cancel. Without this, the enclosure of
 * `π + 10⁻¹⁵⁰ − π` had the width of its terms (about `10⁻¹¹⁷` at 121
 * digits), and it was taken to be 0 under `.N()`, while `evaluate()` gave
 * `10⁻¹⁵⁰`. The limit that stays: a value that no evaluation simplifies,
 * and that is smaller than about `10^−(working + NARROW_MARGIN_DIGITS)`
 * times its largest term (`(√2 + √3)² − 5 − 2√6 + 10⁻¹⁵⁰`), is taken to be
 * at the jump (equal, 0) under `.N()`.
 *
 * The evaluation runs with the recursion guard of `refineExactConstants`:
 * a comparison made during it does not refine exact constants again.
 */
export function exactFormOfConstant(x: Expression): Expression | undefined {
  if (isExactRealLiteral(x)) return x;
  const ce = x.engine;
  if (refiningConstants.has(ce)) return undefined;
  refiningConstants.add(ce);
  try {
    const value = x.evaluate();
    if (isExactRealLiteral(value) || isExactConstantExpression(value))
      return value;
    return undefined;
  } finally {
    refiningConstants.delete(ce);
  }
}

/**
 * The order of the real constants `a` and `b` (each an exact constant
 * expression or an exact number literal), from their exact forms
 * (`exactFormOfConstant`): the exact order when both are exact numbers,
 * else `-1` or `1` when their
 * enclosures (`refineExactConstants`) are disjoint, and `0` when, at the
 * last precision, they still overlap and each is narrower than
 * `10^−(working + NARROW_MARGIN_DIGITS)` of the larger magnitude (at least
 * 1): the two values agree to about that many digits, and they are taken to
 * be equal, as Mathematica does (`Log[6] == Log[2] + Log[3]` is `True`).
 * So `Less(kπ, kπ + 10⁻¹⁵⁰)` is `False`. `undefined` when an operand has no
 * enclosure, or when the enclosures are still wide at the last precision
 * (`sin(10⁶⁰⁰)`): the caller keeps its own answer.
 */
export function exactConstantOrder(
  a: Expression,
  b: Expression
): -1 | 0 | 1 | undefined {
  const u = exactFormOfConstant(a);
  if (u === undefined) return undefined;
  const v = exactFormOfConstant(b);
  if (v === undefined) return undefined;
  if (isExactRealLiteral(u) && isExactRealLiteral(v))
    return exactCompareNumbers(u, v);
  return refineExactConstants(
    [u, v],
    ([[aLo, aHi], [bLo, bHi]], narrowAtLimit) => {
      if (aHi.lt(bLo)) return -1;
      if (aLo.gt(bHi)) return 1;
      let scale = BigDecimal.ONE;
      for (const end of [aLo, aHi, bLo, bHi])
        if (end.abs().gt(scale)) scale = end.abs();
      return narrowAtLimit(aLo, aHi, scale) && narrowAtLimit(bLo, bHi, scale)
        ? 0
        : undefined;
    }
  );
}

/**
 * True when `a` and `b` are both exact (an exact real number literal or an
 * exact constant expression, see `isExactConstantExpression`) and at least
 * one of them is an exact constant expression: the pairs that `cmp` and
 * `eq` order by enclosures (`exactConstantOrder`) before any comparison at
 * the working precision.
 */
function isExactConstantPair(a: Expression, b: Expression): boolean {
  const aConstant = isExactConstantExpression(a);
  const bConstant = isExactConstantExpression(b);
  if (!aConstant && !bConstant) return false;
  return (
    (aConstant || isExactRealLiteral(a)) && (bConstant || isExactRealLiteral(b))
  );
}

/**
 * The value of the real constant `x` (an exact constant expression)
 * correct to the working precision. When the exact form of `x`
 * (`exactFormOfConstant`) is an exact number, its value. Otherwise, the
 * middle of an enclosure
 * (`refineExactConstants`) whose width is at most `10^−p` of its middle,
 * where `p` is the working precision. The value is computed at a raised
 * precision, so a value that cancels at the working precision
 * (`π·10³⁰ − 3141592653589793238462643383279`) is correct.
 *
 * `0` when, at the last precision, the enclosure contains 0 and is
 * narrower than `10^−(working + NARROW_MARGIN_DIGITS)·scale` (see
 * `refineExactConstants`): the value is taken to be 0. `scale` (1 when
 * omitted) is the size of the terms of a sum that can be large and cancel.
 * `undefined` when no enclosure is narrow enough: the caller keeps its own
 * answer.
 */
export function exactConstantValue(
  x: Expression,
  scale?: BigDecimal
): BigDecimal | undefined {
  const working = Math.max(x.engine.precision, MACHINE_PRECISION);
  const relative = new BigDecimal(`1e${-working}`);
  const u = exactFormOfConstant(x);
  if (u === undefined) return undefined;
  if (isExactRealLiteral(u)) return bigDecimalOf(u.N());
  return refineExactConstants([u], ([[lo, hi]], narrowAtLimit) => {
    const prec = x.engine.precision;
    const middle = lo.add(hi, prec).div(2, prec);
    if (!middle.isZero() && hi.sub(lo, prec).lte(middle.abs().mul(relative)))
      return middle;
    if (!lo.isPositive() && !hi.isNegative() && narrowAtLimit(lo, hi, scale))
      return BigDecimal.ZERO;
    return undefined;
  });
}

/** True when the value of `x` is a finite real number. */
function isRealValue(x: Expression): boolean {
  const v = x.N();
  return isNumber(v) && !v.isComplex && v.isFinite === true;
}

/**
 * True when the values of `a` and `b` at the working precision are real and
 * differ by no more than the engine tolerance relative to
 * `max(|a|, |b|, 1)`: the tolerance tie of `exactOrder` (step 3). The
 * values are compared as big decimals, so a value outside the range of a
 * double (`10^400`) is compared too.
 */
function isWithinTolerance(a: Expression, b: Expression): boolean {
  const x = a.N();
  const y = b.N();
  if (!isNumber(x) || !isNumber(y) || x.isComplex || y.isComplex) return false;
  const u = bigDecimalOf(x);
  const v = bigDecimalOf(y);
  if (!u.isFinite() || !v.isFinite()) return false;
  let scale = u.abs();
  if (v.abs().gt(scale)) scale = v.abs();
  if (scale.lt(1)) scale = BigDecimal.ONE;
  return u
    .sub(v, a.engine.precision)
    .abs()
    .lte(scale.mul(new BigDecimal(a.engine.tolerance)));
}

/**
 * The machine value of `x` when it is a correctly rounded double: a real
 * number literal, the constants `π` and `e`, or a symbol whose value is a
 * real number literal. `undefined` otherwise, and for a value that is not a
 * finite real number.
 */
function correctlyRoundedMachineValue(x: Expression): number | undefined {
  let y: Expression | undefined = x;
  if (isSymbol(x)) {
    // A user binding of the name `Pi` or `ExponentialE` is not the
    // library constant (`isShadowedSymbol()`): its value is read below.
    if (!isShadowedSymbol(x)) {
      if (x.symbol === 'Pi') return Math.PI;
      if (x.symbol === 'ExponentialE') return Math.E;
    }
    y = x.value;
  }
  if (y === undefined || !isNumber(y) || y.isComplex) return undefined;
  const v = y.re;
  return Number.isFinite(v) ? v : undefined;
}

/**
 * The special functions whose machine value `orderOfMachineSpecialValues`
 * reads. Their machine kernels were measured against mpmath: the relative
 * error was at most `1.4·10⁻¹³` (erfc near 2, where `1 − erf(x)` cancels;
 * erfc(x) ≥ erfc(2) > 4·10⁻³ there, so the cancellation costs at most
 * `3·10⁻¹³`), except for Γ at a negative argument near a pole, which is
 * excluded.
 */
const MACHINE_SPECIAL_FUNCTIONS = new Set([
  'Gamma',
  'Erf',
  'Erfc',
  'Erfi',
  'Zeta',
]);

/** A bound on the relative error of a machine kernel of
 *  `MACHINE_SPECIAL_FUNCTIONS`: more than 30 times the largest error that
 *  was measured. */
const MACHINE_KERNEL_ERROR = 1e-11;

/**
 * The order of `a` and `b` at machine precision, from their machine values,
 * when each one is a correctly rounded value (`correctlyRoundedMachineValue`)
 * or a function of `MACHINE_SPECIAL_FUNCTIONS` applied to one. `undefined`
 * when the values are not far apart, or when the other operands are not of
 * that form.
 *
 * At machine precision, `approximate` has no bound for these functions (see
 * `propagatedError`), so without this their order was never known. The error
 * of the machine value of `f(c)` is at most `w·F + K·|f(c)|`, where `w` is
 * the rounding of `c` to a double (at most `10⁻¹⁵·|c|`), `F` is the bound on
 * `|f′|` near `c` (`logDerivativeBound`) and `K` is `MACHINE_KERNEL_ERROR`.
 * The order is known when the two values differ by more than `10⁻⁶` of the
 * larger one and each error is less than `10⁻⁹` of it: then the difference
 * is much larger than the sum of the errors. An argument where `f` is badly
 * conditioned (Γ near a pole, ζ near 1) has a large `F`, and the order is
 * not known.
 *
 * Only at machine precision: at a higher precision, `approximate` gives a
 * bound for these functions, and its values are kept for each expression,
 * where these machine values would be computed again at each comparison.
 */
function orderOfMachineSpecialValues(
  a: Expression,
  b: Expression
): '<' | '>' | undefined {
  if (a.engine.precision > MACHINE_PRECISION) return undefined;
  const x = machineSpecialValue(a);
  if (x === undefined) return undefined;
  const y = machineSpecialValue(b);
  if (y === undefined) return undefined;
  const scale = Math.max(Math.abs(x.value), Math.abs(y.value));
  const difference = x.value - y.value;
  const logLimit = Math.log(1e-9 * scale);
  if (
    !(Math.abs(difference) > 1e-6 * scale) ||
    !(x.logError < logLimit) ||
    !(y.logError < logLimit)
  )
    return undefined;
  return difference < 0 ? '<' : '>';
}

/** The machine value of `x`, and `ln` of a bound on its absolute error, for
 *  `orderOfMachineSpecialValues`. */
function machineSpecialValue(
  x: Expression
): { value: number; logError: number } | undefined {
  const leaf = correctlyRoundedMachineValue(x);
  if (leaf !== undefined)
    return {
      value: leaf,
      // A correctly rounded value is within 2⁻⁵³ of the exact value
      logError: Math.log(Math.abs(leaf)) - 53 * Math.LN2,
    };
  if (
    !isFunction(x) ||
    x.nops !== 1 ||
    !MACHINE_SPECIAL_FUNCTIONS.has(x.operator)
  )
    return undefined;
  const c = correctlyRoundedMachineValue(x.op1);
  if (c === undefined) return undefined;
  // The reflection formula of the machine Γ loses digits near a pole.
  if (x.operator === 'Gamma' && !(c > 0)) return undefined;
  const v = x.N();
  if (!isNumber(v) || v.isComplex) return undefined;
  const value = v.re;
  if (!Number.isFinite(value) || value === 0) return undefined;
  const logValue =
    Math.log(Math.abs(value)) + Math.log1p(2 * MACHINE_KERNEL_ERROR);
  const w = Math.abs(c) * 1e-15 + Number.MIN_VALUE;
  const derivative = logDerivativeBound(x.operator, c - w, c + w, logValue);
  if (derivative === undefined) return undefined;
  return {
    value,
    logError: logAdd(
      Math.log(w) + derivative,
      logValue + Math.log(MACHINE_KERNEL_ERROR)
    ),
  };
}

/**
 * The order of two numeric operands `a` and `b`, at least one of which is
 * not a number literal (`π`, `1 + π`, a symbol with a value), read from
 * their values. `undefined` when the order is not known.
 *
 * - A difference `a − b` with unknowns (`1 + y` and `x − 1`) has no value,
 *   and the order is not known. The test is made before any `.N()`: over
 *   nested user-function applications the walk of `.N()` is exponential in
 *   the nesting depth (see `constructibleValues`).
 * - Complex numbers have no order: both values must be real. The values
 *   are read, not the types, because a type such as `number` includes the
 *   complex numbers: with `z: number := 1 + i`, `z + π < z + 4` has no
 *   answer, although `(z + π) − (z + 4)` is real. Two equal complex values
 *   are `'='`. An operand without a value (`x` in `x < x + 1`) is refused
 *   only when its type is complex and not real.
 * - A signed infinity is ordered against a finite value.
 * - Without `strict`, the order is the sign of the difference at the
 *   working precision, and two values within `tolerance` are `'='` (with a
 *   `tolerance` of 0, two values whose difference is 0).
 * - With `strict` (`exactOrder`), the order is exact. An exact
 *   difference has an exact sign. Otherwise the difference is computed at
 *   the working precision together with a bound on its error
 *   (`approximate`), and the order is known only when the computed
 *   difference is larger than that bound. The error can be much larger
 *   than the difference: `c = π − 314159265358979323846264338327950289/10^35`
 *   is `−5.8·10⁻³⁶`, and at 21 digits it computes as `+2.6·10⁻²¹`. Then
 *   `exactOrder(c, 0)` is `undefined` at 21 digits and `−1` at 60 digits.
 *   A computed difference of zero is never `'='`: it can be a rounding of a
 *   value that is not zero (`sin(r)` for a rational `r` near π). The
 *   machine value of the operands is not used for the order: `π.re` is
 *   `3.141592653589793`, so `π` and that float were a tie.
 */
function orderByValue(
  a: Expression,
  b: Expression,
  tolerance: number,
  strict: boolean
): '<' | '=' | '>' | '>=' | '<=' | undefined {
  // Fast order: when the machine value of each operand is correctly rounded
  // and the two are far apart, the machine order is the exact order. This
  // holds for a real number literal, `π`, `e`, and a symbol whose value is a
  // number literal. It does NOT hold for a function expression: near a root
  // its machine value can have the wrong sign, so it takes the bound below.
  // The exception, at machine precision only, is a special function of such
  // a value, with a bound on its error: see `orderOfMachineSpecialValues`.
  if (strict) {
    const am = correctlyRoundedMachineValue(a);
    const bm = correctlyRoundedMachineValue(b);
    if (
      am !== undefined &&
      bm !== undefined &&
      Math.abs(am - bm) > 1e-12 * Math.max(Math.abs(am), Math.abs(bm), 1e-300)
    )
      return am < bm ? '<' : '>';
    const special = orderOfMachineSpecialValues(a, b);
    if (special !== undefined) return special;
  }

  // With no tolerance, two operands without unknowns are ordered by the
  // approximation of each one. This comes before `a.sub(b)`, which can
  // round (see `orderOfApproximations`) and which costs more than the
  // approximations that `Sort` keeps for each element.
  if (strict && a.unknowns.length === 0 && b.unknowns.length === 0) {
    const order = orderOfApproximations(a, b);
    if (order !== undefined) return order;
  }

  // When exactly one operand has unknowns (symbols with no value), so does
  // `a − b`, and the order is undecided: answer before building it. The
  // subtraction boxes a new expression, and boxing can infer the type of a
  // symbol it holds; a sign computation reaches this function from a type
  // handler (`lnSign()` in `library/arithmetic.ts`), where that inference
  // is a state change that the type-handler purity guard
  // (`CE_TYPE_PURITY_GUARD`, `guardedTypeHandlerCall()` in
  // `operand-descriptor.ts`, always on under test) reports. Only when both
  // operands have unknowns can they cancel, as in `(x + 1) − x`. The guard
  // needs canonical operands: `.unknowns` lists the symbols written in the
  // expression without simplifying it, so a structural `Multiply(0, x)` lists
  // `x` although its value is 0; canonical form folds such a product.
  if (
    a.isCanonical &&
    b.isCanonical &&
    a.unknowns.length > 0 !== b.unknowns.length > 0
  )
    return undefined;

  let diff0 = a.sub(b);
  if (diff0.unknowns.length > 0) return undefined;
  // `a.sub(b)` rounds a number beside a double to a double: the difference of
  // `x + h` and `x + 14/15` is 0 for `h` the double nearest to `14/15`, which
  // is above `14/15`. The difference is computed again with each double read
  // by its exact value. Its unknowns may no longer cancel: `isSame()` matches
  // `sin(x + h)` and `sin(x + 14/15)`. Two operands that `eq()` takes for one
  // tree stay equal.
  let [u, v] = [a, b];
  if (
    a.unknowns.length > 0 &&
    b.unknowns.length > 0 &&
    (strict || !isSameValueTree(a, b))
  ) {
    u = withExactDoubles(a.canonical);
    v = withExactDoubles(b.canonical);
    if (u !== a || v !== b) {
      diff0 = u.sub(v);
      if (diff0.unknowns.length > 0) return undefined;
    }
  }
  // `a.sub(b)` folds two exact radicals into one float: `√(2 + 10⁻³⁰) − √2`
  // is `−1.7·10⁻²¹` at 21 digits, with the wrong sign. The error of that
  // float is not the error of its rounding, so its sign is not used.
  const roundedDifference =
    containsInexactLiteral(diff0) &&
    !containsInexactLiteral(u) &&
    !containsInexactLiteral(v);

  // An exact difference has an exact sign (`(x + 1) − (x + 2)` is `−1`).
  if (strict && isNumber(diff0) && diff0.isExact && !diff0.isComplex) {
    if (diff0.isSame(0)) return '=';
    // A complex value that is not real has no order, also when the
    // imaginary parts cancel in the difference: `z < z + 1` is undecided
    // for a complex `z`.
    if (isNonRealComplex(a) || isNonRealComplex(b)) return undefined;
    if (diff0.isNegative === true) return '<';
    if (diff0.isPositive === true) return '>';
    return undefined;
  }

  // An operand without a value: the order comes from the difference only.
  if (a.unknowns.length > 0 || b.unknowns.length > 0) {
    if (isNonRealComplex(a) || isNonRealComplex(b)) return undefined;
    if (strict)
      return roundedDifference ? undefined : signOfApproximation(diff0);
    return orderFromDifference(diff0.N(), tolerance);
  }

  // The number that the symbol `a` holds is read before `b` is evaluated,
  // because the evaluation of an impure operand can assign the symbol.
  a = heldNumber(a) ?? a;
  // Only `cmp()` with no tolerance argument gives a `tolerance` of 0 without
  // `strict`.
  const comparesExactly = !strict && tolerance === 0;
  // An impure operand is evaluated exactly at the start, and so is an `a` that
  // the evaluation of `b` can change: see `eqImpl()`.
  const isImpureA = comparesExactly && isImpureOperand(a);
  const isImpureB = comparesExactly && isImpureOperand(b);
  if (isImpureA || (isImpureB && canChangeValue(b, a))) a = a.evaluate();
  const state = a.engine._semanticVersion;
  let aN = a.N();
  if (isImpureA || isImpureB) {
    if (isImpureB) b = b.evaluate();
    // The two values are compared as two operands given to `cmp()`. An operand
    // that is still impure (a host function that has a value only under
    // `.N()`) is not evaluated again, and nor is an `a` that can have another
    // value after the evaluation of `b`.
    if (
      !isImpureOperand(a) &&
      !isImpureOperand(b) &&
      (a.engine._semanticVersion === state || hasFixedValue(a))
    )
      return cmp(a, b);
  }
  let bN = b.N();
  if (isImpureA || isImpureB) {
    // The values already computed are compared, and no operand is evaluated
    // again, except a pure one whose `.N()` value is a measurement, which has no
    // order (the estimate of an integral).
    const numberOf = (x: Expression, value: Expression) => {
      const y = isNumber(value) ? x : withoutQuadrature(x);
      return y === x ? value : y.N();
    };
    aN = numberOf(a, aN);
    bN = numberOf(b, bN);
    if (!isNumber(aN) || !isNumber(bN))
      return isImpureOperand(aN) || isImpureOperand(bN)
        ? undefined
        : cmp(aN, bN);
    diff0 = aN.sub(bN);
  }
  if (!isNumber(aN) || !isNumber(bN)) return undefined;
  if (aN.isNaN === true || bN.isNaN === true) return undefined;
  if (comparesExactly) {
    const numbers = withNumbersOfImpureOperands(a, b, aN, bN, state);
    if (numbers !== undefined) {
      const order = cmp(numbers[0], numbers[1]);
      if (order === '<' || order === '=' || order === '>') return order;
    }
  }
  // An operand whose computed value is a machine double, beside an exact
  // operand (`EnclosureUpper(X)` and `14/15`): the exact operand is read as
  // written, not after `.N()`.
  if (strict) {
    const order =
      machineDouble(aN) !== undefined
        ? orderOfMachineDoubleAndExact(aN, b)
        : machineDouble(bN) !== undefined
          ? orderOfMachineDoubleAndExact(a, bN)
          : undefined;
    if (order !== undefined) return order < 0 ? '<' : order > 0 ? '>' : '=';
  }
  // Two values that rounding can separate, or make equal, are ordered by
  // their exact values, or by the values of their evaluated forms, as in
  // `eq()`. Only `cmp()` with no tolerance argument gives a `tolerance` of 0
  // without `strict`.
  if (!strict && tolerance === 0) {
    const order = orderOfNearPair(a, b, aN, bN);
    if (order === 'unordered') return undefined;
    if (order !== undefined) return order < 0 ? '<' : order > 0 ? '>' : '=';
  }
  if (aN.isComplex || bN.isComplex) {
    // With no tolerance, a computed zero can be the rounding of a value that
    // is not zero, so only an EXACT zero difference is a tie.
    if (strict)
      return isNumber(diff0) && diff0.isExact && diff0.isSame(0)
        ? '='
        : undefined;
    const diff = diff0.N();
    if (!isNumber(diff)) return undefined;
    const d = diff.numericValue;
    if (typeof d === 'number') return d === 0 ? '=' : undefined;
    if (d.isNaN) return undefined;
    const tie = tolerance === 0 ? d.isZero : d.isZeroWithTolerance(tolerance);
    return tie ? '=' : undefined;
  }

  const aInfinite = aN.isFinite === false;
  const bInfinite = bN.isFinite === false;
  if (aInfinite || bInfinite) {
    const sa = aInfinite ? Math.sign(aN.re) : 0;
    const sb = bInfinite ? Math.sign(bN.re) : 0;
    if (sa === sb) return '=';
    return sa < sb ? '<' : '>';
  }

  // With no tolerance, the two values at the working precision are
  // compared, as in `eq()`, so that exactly one of `<`, `=` and `>` holds.
  // A tie is ordered by the exact values when both operands have one: the
  // value of `Floor(1.5)` is the exact number 1, although its operand is a
  // float.
  if (!strict) {
    if (tolerance === 0) {
      const order = orderOfNumbers(numberBeforeN(a, aN), numberBeforeN(b, bN));
      if (order === undefined) return undefined;
      return order < 0 ? '<' : order > 0 ? '>' : orderOfTie(a, b);
    }
    return orderFromDifference(diff0.N(), tolerance);
  }
  return roundedDifference ? undefined : signOfApproximation(diff0);
}

/** True when a number literal of `x`, at any depth, is not exact (a
 *  float). The value of a symbol is not read. `seen` holds the nodes that the
 *  walk met, because an expression can hold one node at many places. */
function containsInexactLiteral(
  x: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (isNumber(x)) return !x.isExact;
  if (!isFunction(x) || seen.has(x)) return false;
  seen.add(x);
  return x.ops.some((op) => containsInexactLiteral(op, seen));
}

/**
 * The order given by the sign of the difference `diff`, or `undefined`
 * when `diff` is not a real number. A difference within the tolerance is
 * `'='`.
 */
function orderFromDifference(
  diff: Expression,
  tolerance: number
): '<' | '=' | '>' | undefined {
  if (!isNumber(diff)) return undefined;
  const v = diff.numericValue;
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return undefined;
    if (tolerance === 0 ? v === 0 : Math.abs(v) <= tolerance) return '=';
    return v < 0 ? '<' : '>';
  }
  if (v.isNaN || v.isComplex) return undefined;
  if (tolerance === 0 ? v.isZero : v.isZeroWithTolerance(tolerance)) return '=';
  return v.lt(0, diff.engine.precision) ? '<' : '>';
}

/**
 * The sign of the constant `diff`, as an order: `'<'` when it is negative,
 * `'>'` when it is positive. `undefined` when the value computed at the
 * working precision is not larger than the bound on its error
 * (`approximate`), or when no bound is known. Never `'='`: a computed
 * zero is not an exact zero.
 */
function signOfApproximation(diff: Expression): '<' | '>' | undefined {
  const approximation = approximate(diff, logRoundingUnit(diff.engine));
  if (approximation === undefined || approximation.sign === 0) return undefined;
  if (!(approximation.logMagnitude > approximation.logError + LOG_SLACK))
    return undefined;
  return approximation.sign < 0 ? '<' : '>';
}

/**
 * The order of the real constants `a` and `b`, from the approximation of
 * each one (`approximate`): the difference of the two computed values,
 * with a bound on its error that is the sum of the two bounds and of the
 * rounding of the difference. `undefined` when the difference is not larger
 * than that bound, or when there is no bound for one of the operands.
 *
 * Each operand is approximated alone, not their difference: the difference
 * of two operands built with `a.sub(b)` can fold two exact radicals into
 * one float (`√(2 + 10⁻³⁰) − √2` became `−1.7·10⁻²¹` at 21 digits, with
 * the wrong sign), and a float has only the error of its own rounding.
 * The approximation of an operand is kept (see `approximate`), so `Sort`
 * approximates each element once, not once for each comparison.
 */
function orderOfApproximations(
  a: Expression,
  b: Expression
): '<' | '>' | undefined {
  const logUnit = logRoundingUnit(a.engine);
  const x = approximate(a, logUnit);
  if (x === undefined) return undefined;
  const y = approximate(b, logUnit);
  if (y === undefined) return undefined;
  const d = bigDecimalOf(x.value).sub(
    bigDecimalOf(y.value),
    a.engine.precision
  );
  if (!d.isFinite() || d.isZero()) return undefined;
  const logError = logAdd(
    logAdd(x.logError, y.logError),
    logUnit + logAdd(x.logMagnitude, y.logMagnitude)
  );
  if (!(logAbs(d) > logError + LOG_SLACK)) return undefined;
  return d.isNegative() ? '<' : '>';
}

/**
 * The natural logarithm of the relative error allowed for one rounding at
 * the working precision: `ln 10^(2 − digits)`, that is 100 units in the
 * last digit, at the precision of the engine.
 *
 * It is a logarithm because the unit itself is not a double above 325
 * digits: `10^(2 − 326)` underflows to `0`, which made every leaf exact
 * and every enclosure a point (at precision 400, `Floor(Cos(10^-210))` was
 * `1`).
 */
function logRoundingUnit(engine: Expression['engine']): number {
  const digits = engine.precision;
  return (2 - Math.max(digits, MACHINE_PRECISION)) * Math.LN10;
}

/**
 * A margin for the comparison of a logarithm of a value with the logarithm
 * of its error bound. The bounds are computed with the logarithms of
 * values (see `Approximation`), in machine arithmetic, and the relative
 * error of that arithmetic is about `10⁻¹⁶·|logarithm|`. A margin of
 * `10⁻⁶` is much larger than that, and changes the bound by a factor of
 * only `1.000001`.
 */
const LOG_SLACK = 1e-6;

/**
 * A real value computed at the working precision, and a bound on the
 * absolute difference between it and the exact value.
 *
 * The magnitude and the error are kept as natural logarithms, so that a
 * value outside the range of a double (`π·10^400`, `e^800`) has a bound
 * too: as doubles, they were `Infinity`, and there was no bound.
 */
type Approximation = {
  /** The computed value, a real number literal */
  value: Expression;
  sign: -1 | 0 | 1;
  /** `ln |value|`, `-Infinity` when the value is 0 */
  logMagnitude: number;
  /** `ln` of the error bound, `-Infinity` when the value is exact */
  logError: number;
};

/** `ln(eˣ + eʸ)`, without overflow. */
function logAdd(x: number, y: number): number {
  if (x === -Infinity) return y;
  if (y === -Infinity) return x;
  const m = Math.max(x, y);
  return m + Math.log1p(Math.exp(Math.min(x, y) - m));
}

/** `ln(eˣ − eʸ)`, or `undefined` when `eˣ − eʸ` is not positive. */
function logSub(x: number, y: number): number | undefined {
  if (!(x > y)) return undefined;
  if (y === -Infinity) return x;
  return x + Math.log1p(-Math.exp(y - x));
}

/** `ln |d|` for a finite big decimal `d`. `-Infinity` when `d` is 0. */
function logAbs(d: BigDecimal): number {
  const s = d.significand < 0n ? -d.significand : d.significand;
  if (s === 0n) return -Infinity;
  const digits = s.toString();
  // The leading 17 digits give `ln` to the precision of a double.
  const k = Math.min(digits.length, 17);
  return (
    Math.log(Number(digits.slice(0, k))) +
    (digits.length - k + d.exponent) * Math.LN10
  );
}

/** The real part of the number literal `v`, as a big decimal. */
function bigDecimalOf(v: Expression): BigDecimal {
  if (!isNumber(v)) return BigDecimal.NAN;
  const nv = v.numericValue;
  if (typeof nv === 'number') return new BigDecimal(nv);
  return nv.bignumReAt(v.engine.precision) ?? new BigDecimal(nv.re);
}

/** The sign and `ln` of the magnitude of `v`, when it is a finite real
 *  number literal. Read on the big decimal value when there is one: its
 *  double value can be `Infinity` (`10^400`) or `0` (`10^-400`). */
function realParts(
  v: Expression
): { sign: -1 | 0 | 1; logMagnitude: number } | undefined {
  if (!isNumber(v) || v.isComplex) return undefined;
  const nv = v.numericValue;
  if (typeof nv === 'number') {
    if (!Number.isFinite(nv)) return undefined;
    return {
      sign: nv < 0 ? -1 : nv > 0 ? 1 : 0,
      logMagnitude: Math.log(Math.abs(nv)),
    };
  }
  if (nv.isNaN) return undefined;
  const big = nv.bignumReAt(v.engine.precision);
  if (big === undefined) {
    const re = nv.re;
    if (!Number.isFinite(re)) return undefined;
    return {
      sign: re < 0 ? -1 : re > 0 ? 1 : 0,
      logMagnitude: Math.log(Math.abs(re)),
    };
  }
  if (!big.isFinite()) return undefined;
  return {
    sign: big.isNegative() ? -1 : big.isZero() ? 0 : 1,
    logMagnitude: logAbs(big),
  };
}

/**
 * The approximations already computed, by expression. An approximation
 * depends only on the expression, the precision (of the engine and of the
 * big decimals) and the angular unit, when every symbol in the expression
 * is a constant. Only those approximations are kept: the value of a symbol
 * that is not a constant can change. Boxed expressions are not modified,
 * so the expression is a valid key, and the map does not keep it alive.
 *
 * Each expression keeps the approximations of its last two keys: the
 * working precision and the raised precision of `exactOrder`, which
 * alternate when `Sort` orders values that are closer than the rounding
 * error of the working precision (see `orderAtRaisedPrecision`). With one
 * approximation for each expression, each one would replace the other.
 */
const approximations = new WeakMap<
  Expression,
  { key: string; approximation: Approximation | undefined }[]
>();

/**
 * The value of the real constant `x` at the working precision, with a
 * bound on its absolute error. `undefined` when `x` is not a real
 * constant, or when no bound is known.
 *
 * `logUnit` is `ln unit`, where `unit` is the relative error of one
 * rounding (`logRoundingUnit`).
 *
 * The error model. The value is computed bottom-up, one node at a time:
 * each node is computed from the values of its operands, so every node is
 * computed once. The error of a node is the sum of:
 *
 * - the error of its operands, propagated with a bound on the derivative
 *   of the operator over the whole interval `[value − error, value + error]`
 *   of each operand (by the mean value theorem). For example, `ln u` has
 *   the error `e/(|u| − e)`, and `sin u` the error `e`. When the interval
 *   contains a point where that bound does not exist (`ln` or `1/u` of an
 *   interval that contains 0, `tan` of an interval that contains a pole),
 *   there is no bound.
 * - the rounding of the node: `|value|·unit`, and for a sum
 *   `unit·Σ|term|`, since a sum is rounded relative to its terms. A
 *   trigonometric function also reduces its argument by a multiple of π,
 *   which costs `|argument|·unit`.
 *
 * A leaf is a number literal or a constant symbol: its error is
 * `|value|·unit`, except for an integer smaller than `10^(digits − 4)`,
 * which is exact. So a literal with more digits than the precision (a
 * 37-digit rational) has the error of its rounding. A symbol with an
 * assigned value is replaced by that value.
 *
 * The magnitudes and the errors are logarithms (see `Approximation`), so a
 * value larger than a double (`e^800`) or smaller (`10^-400`) has a bound.
 *
 * Limit: the model assumes that each operator in the list below computes
 * its value to within `unit` of the exact value of its (rounded) operands,
 * which is true for the big decimal functions of this library. An operator
 * that is not in the list has no known derivative bound, so there is no
 * bound for an expression that contains it, and its order is not known.
 * The list is: `Add`, `Subtract`, `Negate`, `Multiply`, `Divide`, `Square`,
 * `Sqrt`, `Root`, `Power`, `Exp`, `Ln`, `Log`, `Lb`, `Lg`, `Abs`, `Sin`,
 * `Cos`, `Tan`, `Cot`, `Sec`, `Csc`, `Arctan`, `Arctan2`, `Arcsin`,
 * `Arccos`, `Sinh`,
 * `Cosh`, `Tanh`, `Arsinh`, `Arcosh`, `Artanh`, and, only above machine
 * precision, `Gamma`, `Erf`, `Erfc`, `Erfi`, `Zeta` (see `propagatedError`).
 */
function approximate(
  x: Expression,
  logUnit: number
): Approximation | undefined {
  return approximateNode(x, logUnit).approximation;
}

/** The approximation of `x` (see `approximate`), and whether it depends
 *  only on `x` and the precision (`pure`: every symbol is a constant). The
 *  pure approximations are kept in `approximations`. */
function approximateNode(
  x: Expression,
  logUnit: number
): { approximation: Approximation | undefined; pure: boolean } {
  const ce = x.engine;
  const key = `${ce.precision}:${ce.angularUnit}:${ce.roundingTies}`;
  const known = cacheOff('approx') ? undefined : approximations.get(x);
  const entry = known?.find((k) => k.key === key);
  if (entry !== undefined)
    return { approximation: entry.approximation, pure: true };
  const guard = beginStoreGuard();
  const result = computeApproximation(x, logUnit);
  // An approximation computed with host code that does not state its
  // purity (the value of a constant symbol can hold a host operator), or
  // with a host handler that changed state, is not kept
  // (`host-handler-changes.ts`). Nor is one computed from a provisional
  // answer (`store-guard.ts`).
  if (result.pure && guard.allowsStore()) {
    const kept = { key, approximation: result.approximation };
    // The newest entry is last: the oldest one is dropped.
    approximations.set(
      x,
      known === undefined ? [kept] : [known[known.length - 1], kept]
    );
  }
  return result;
}

function computeApproximation(
  x: Expression,
  logUnit: number
): { approximation: Approximation | undefined; pure: boolean } {
  const ce = x.engine;

  const leaf = (y: Expression, exact: boolean): Approximation | undefined => {
    const v = y.N();
    const parts = realParts(v);
    if (parts === undefined) return undefined;
    return {
      value: v,
      ...parts,
      logError: exact ? -Infinity : parts.logMagnitude + logUnit,
    };
  };

  if (isNumber(x)) {
    // An integer literal smaller than 10^(digits − 4) is converted exactly.
    const exact =
      x.isInteger === true &&
      Math.log(Math.abs(x.re)) < Math.log(0.01) - logUnit;
    return { approximation: leaf(x, exact), pure: true };
  }

  if (isSymbol(x)) {
    const transient = atTransientPrecision.has(ce);
    if (x.isConstant)
      return {
        approximation: transient
          ? constantApproximation(x, logUnit, leaf)
          : leaf(x, false),
        pure: true,
      };
    const value = x.value;
    if (value !== undefined && isFunction(value))
      return { approximation: approximate(value, logUnit), pure: false };
    // A value that is a constant symbol is approximated like the constant:
    // the value of a constant that is an expression (the golden ratio)
    // gets the error bound of its expression, not the bound of a leaf.
    if (transient && value !== undefined && isSymbol(value) && value.isConstant)
      return { approximation: approximate(value, logUnit), pure: false };
    return { approximation: leaf(x, false), pure: false };
  }

  if (!isFunction(x)) return { approximation: undefined, pure: true };

  // When an operand has no approximation, neither has `x`, whatever the
  // other operands are, so the walk stops there.
  let pure = true;
  const args: Approximation[] = [];
  for (const operand of x.ops) {
    const a = approximateNode(operand, logUnit);
    pure &&= a.pure;
    if (a.approximation === undefined)
      return { approximation: undefined, pure };
    args.push(a.approximation);
  }
  const value = ce
    .function(
      x.operator,
      args.map((a) => a.value)
    )
    .N();
  const parts = realParts(value);
  if (parts === undefined) return { approximation: undefined, pure };

  const propagated = propagatedError(
    ce,
    x.operator,
    args,
    parts.logMagnitude,
    logUnit
  );
  // `NaN` (for example `0·∞`) is not a bound either.
  if (
    propagated === undefined ||
    Number.isNaN(propagated) ||
    propagated === Infinity
  )
    return { approximation: undefined, pure };
  return {
    approximation: {
      value,
      ...parts,
      logError: logAdd(propagated, parts.logMagnitude + logUnit),
    },
    pure,
  };
}

/**
 * The approximation of the constant symbol `x` at a precision set by
 * `_withTransientPrecision`. The value that the engine keeps for `x` has the
 * working precision, so its error can be larger than the bound at the
 * current precision: the value is computed again from the definition of
 * `x` (the value of `π` is `BigDecimal.PI` at the current precision). A
 * value that is a number literal is a leaf (`leaf`); a value that is an
 * expression (the golden ratio, `(1 + √5)/2`) is approximated.
 */
function constantApproximation(
  x: Expression,
  logUnit: number,
  leaf: (y: Expression, exact: boolean) => Approximation | undefined
): Approximation | undefined {
  if (!isSymbol(x)) return undefined;
  // The type of `valueDefinition` is a structural mirror that does not
  // declare `_valueAtCurrentPrecision`; the definition object has it.
  const def = x.valueDefinition as BoxedValueDefinition | undefined;
  const value = def?._valueAtCurrentPrecision?.();
  if (value === undefined) return undefined;
  if (isNumber(value)) return leaf(value, false);
  // A constant whose value is itself has no approximation.
  if (isSymbol(value) && value.symbol === x.symbol) return undefined;
  return approximate(value, logUnit);
}

/**
 * The error of `op(args)` that comes from the errors of `args`, plus the
 * rounding that is specific to `op` (the terms of a sum, the reduction of
 * a trigonometric argument), as a natural logarithm. `logMagnitude` is
 * `ln |op(args)|`, and `logUnit` is `ln unit`. `undefined` when there is
 * no bound. See `approximate`.
 */
function propagatedError(
  ce: Expression['engine'],
  op: string,
  args: Approximation[],
  logMagnitude: number,
  logUnit: number
): number | undefined {
  const [u, w] = args;
  // `ln` of the lower bound of `|u|` over its interval, or `undefined` when
  // the interval contains 0.
  const lower = (a: Approximation): number | undefined =>
    logSub(a.logMagnitude, a.logError);
  // `ln` of the upper bound of `|u|` over its interval.
  const upper = (a: Approximation): number =>
    logAdd(a.logMagnitude, a.logError);
  // An operand that is an exact integer (`n` in `x^n`, `√[n]{x}`).
  const exactInteger = (a: Approximation | undefined): number | undefined =>
    a !== undefined && a.logError === -Infinity && Number.isInteger(a.value.re)
      ? a.value.re
      : undefined;
  // Radians per unit of angle, and the error of a trigonometric argument:
  // its own error and the reduction by a multiple of π.
  const radians = {
    rad: 1,
    deg: Math.PI / 180,
    grad: Math.PI / 200,
    turn: 2 * Math.PI,
  }[ce.angularUnit];
  const logRadians = Math.log(radians);
  const angleError = (a: Approximation): number =>
    logRadians + logAdd(a.logError, a.logMagnitude + logUnit);
  // A bound for a function `f` with `|f'| ≤ 1/g²`, where `g` is `sin` or
  // `cos` (so `|g'| ≤ 1`), `|g| = m` at the computed argument and `e` is
  // the error of the argument: `|g| ≥ m − e` over the interval, so the
  // error is at most `e/(m − e)²`. No bound when `g` can be 0 (a pole).
  // `logM` and `logE` are `ln m` and `ln e`.
  const poleBound = (logM: number, logE: number): number | undefined => {
    const gap = logSub(logM, logE);
    return gap === undefined ? undefined : logE - 2 * gap;
  };

  switch (op) {
    case 'Add':
    case 'Subtract': {
      let error = -Infinity;
      for (const a of args)
        error = logAdd(error, logAdd(a.logError, a.logMagnitude + logUnit));
      return error;
    }
    case 'Negate':
    case 'Abs':
      return u.logError;
    case 'Multiply': {
      // |Π aᵢ − Π bᵢ| ≤ Σ |aᵢ − bᵢ|·Π_{j≠i} (|aⱼ| + eⱼ)
      let error = -Infinity;
      for (let i = 0; i < args.length; i++) {
        let term = args[i].logError;
        if (term === -Infinity) continue;
        for (let j = 0; j < args.length; j++)
          if (j !== i) term += upper(args[j]);
        error = logAdd(error, term);
      }
      return logAdd(error, Math.log(args.length) + logMagnitude + logUnit);
    }
    case 'Divide': {
      const m = lower(w);
      if (m === undefined) return undefined;
      return logAdd(u.logError, logMagnitude + w.logError) - m;
    }
    case 'Square':
      return Math.LN2 + upper(u) + u.logError;
    case 'Sqrt':
      // |√x − √y| ≤ min(√|x − y|, |x − y|/√x) for x, y ≥ 0. When the
      // interval contains 0, the exact value may not be real.
      if (lower(u) === undefined) return undefined;
      return Math.min(u.logError / 2, u.logError - u.logMagnitude / 2);
    case 'Root': {
      const n = exactInteger(w);
      if (n === undefined || n < 2) return undefined;
      // An even root of an interval that contains 0 may not be real.
      const m = lower(u);
      if (n % 2 === 0 && m === undefined) return undefined;
      // |x^(1/n) − y^(1/n)| ≤ 2·|x − y|^(1/n), also for opposite signs.
      const anySign = Math.LN2 + u.logError / n;
      if (m === undefined) return anySign;
      // When the computed value x and the exact value y of the operand have
      // the same sign, with a = x^(1/n) and b = y^(1/n),
      // |x − y| = |a − b|·Σ_{k<n} |a|^k·|b|^(n−1−k). Each term of the sum is
      // at least m^((n−1)/n), where m is the lower bound of |u|, and the term
      // k = n − 1 is |x|^((n−1)/n): so the error is at most
      // |x − y|/(n·m^((n−1)/n)) and |x − y|/|x|^((n−1)/n).
      return Math.min(
        anySign,
        u.logError - Math.log(n) - ((n - 1) / n) * m,
        u.logError - ((n - 1) / n) * u.logMagnitude
      );
    }
    case 'Power': {
      const n = exactInteger(w);
      if (n !== undefined) {
        if (n === 0 || u.logError === -Infinity) return -Infinity;
        if (n > 0) return Math.log(n) + (n - 1) * upper(u) + u.logError;
        const m = lower(u);
        if (m === undefined) return undefined;
        return Math.log(-n) + (n - 1) * m + u.logError;
      }
      // A real exponent: the base must be positive.
      if (u.sign <= 0) return undefined;
      const m = lower(u);
      if (m === undefined) return undefined;
      // `ln` of the bounds of the base
      const logBases = [m, upper(u)];
      const p = w.value.re;
      const pError = Math.exp(w.logError);
      if (!Number.isFinite(p) || !Number.isFinite(pError)) return undefined;
      const exponents = [p - pError, p + pError];
      // The largest |b^x| and |b^(x − 1)| over the corners of the intervals
      // (both are monotonic in each variable), as logarithms.
      let logPower = -Infinity;
      let logPowerLess1 = -Infinity;
      for (const lb of logBases)
        for (const x of exponents) {
          logPower = Math.max(logPower, x * lb);
          logPowerLess1 = Math.max(logPowerLess1, (x - 1) * lb);
        }
      // The largest |ln b| over the interval of the base
      const log = Math.max(...logBases.map((lb) => Math.abs(lb)));
      return logAdd(
        Math.log(Math.abs(p) + pError) + logPowerLess1 + u.logError,
        logPower + Math.log(log) + w.logError
      );
    }
    case 'Exp': {
      // |eˣ − eʸ| ≤ eˣ·(e^|x − y| − 1)
      if (u.logError === -Infinity) return -Infinity;
      const e = Math.exp(u.logError);
      if (!Number.isFinite(e)) return undefined;
      // ln(e^e − 1), without overflow for a large `e` and without
      // underflow for a small one.
      const logExpm1 =
        e > 1
          ? e + Math.log1p(-Math.exp(-e))
          : u.logError + (e === 0 ? 0 : Math.log(Math.expm1(e) / e));
      return logMagnitude + logExpm1;
    }
    case 'Ln': {
      const m = lower(u);
      return m === undefined ? undefined : u.logError - m;
    }
    case 'Lb':
    case 'Lg':
    case 'Log': {
      const m = lower(u);
      if (m === undefined) return undefined;
      const lnError = u.logError - m;
      if (op === 'Lb') return lnError - Math.log(Math.LN2);
      if (op === 'Lg' || w === undefined) return lnError - Math.log(Math.LN10);
      // log_b(u) = ln u / ln b
      const mb = lower(w);
      if (mb === undefined) return undefined;
      const lnBase = Math.abs(w.logMagnitude);
      const lnBaseError = Math.exp(w.logError - mb);
      if (!(lnBase > lnBaseError)) return undefined;
      return (
        logAdd(lnError, logMagnitude + Math.log(lnBaseError)) -
        Math.log(lnBase - lnBaseError)
      );
    }
    case 'Sin':
    case 'Cos':
      return angleError(u);
    case 'Tan':
    case 'Cot':
      // |tan'| = 1/cos², and |cos| = 1/√(1 + tan²) (the same for `cot`,
      // with `sin`)
      return poleBound(-0.5 * logAdd(0, 2 * logMagnitude), angleError(u));
    case 'Sec':
    case 'Csc':
      // |sec'| ≤ 1/cos² and |csc'| ≤ 1/sin², with |cos| = 1/|sec|
      return logMagnitude > -Infinity
        ? poleBound(-logMagnitude, angleError(u))
        : undefined;
    case 'Arctan':
      return u.logError - logRadians;
    case 'Arctan2': {
      // `atan2(y, x)` with `u` = y and `w` = x. Its gradient has the norm
      // 1/r, with r the distance to the origin, so over the box of the two
      // intervals the error is at most (e_y + e_x)/r_min, where r_min is at
      // least the larger of |y| − e_y and |x| − e_x. This holds only when
      // the box does not meet the negative x-axis, where atan2 jumps by
      // 2π: the interval of y does not contain 0, or x is positive over its
      // interval. Either one also keeps the box away from the origin.
      if (w === undefined) return undefined;
      const my = lower(u);
      const mx = lower(w);
      if (my === undefined && !(mx !== undefined && w.sign === 1))
        return undefined;
      const logR = Math.max(my ?? -Infinity, mx ?? -Infinity);
      return logAdd(u.logError, w.logError) - logR - logRadians;
    }
    case 'Arcsin':
    case 'Arccos': {
      const m = upper(u);
      if (!(m < 0)) return undefined;
      // 1 − m², with `m = |u| + e`
      const oneMinusSquare = -Math.expm1(2 * m);
      return u.logError - 0.5 * Math.log(oneMinusSquare) - logRadians;
    }
    case 'Sinh':
    case 'Cosh': {
      // e·cosh(|u| + e), with ln cosh(x) = x + ln(1 + e^(−2x)) − ln 2
      const x = Math.exp(upper(u));
      if (!Number.isFinite(x)) return undefined;
      return u.logError + x + Math.log1p(Math.exp(-2 * x)) - Math.LN2;
    }
    case 'Tanh':
    case 'Arsinh':
      return u.logError;
    case 'Gamma':
    case 'Erf':
    case 'Erfc':
    case 'Erfi':
    case 'Zeta':
    case 'Arcosh':
    case 'Artanh': {
      if (args.length !== 1) return undefined;
      // The machine kernels of Γ, erf, erfc, erfi and ζ are not within
      // `unit` of the exact value everywhere: `1 − erf(x)` loses about two
      // digits near x = 2, and the reflection formula of Γ loses digits
      // near a pole. Their big decimal kernels were measured against mpmath
      // to be within `unit`, so these functions have a bound only when the
      // big decimal kernels are used. `Math.acosh` and `Math.atanh` are
      // within a few units in the last place.
      if (
        op !== 'Arcosh' &&
        op !== 'Artanh' &&
        ce.precision <= MACHINE_PRECISION
      )
        return undefined;
      const range = errorInterval(u);
      if (range === undefined) return undefined;
      // The computed value is `f(ũ)·(1 + δ)` with `|δ| ≤ unit`, so
      // `|f(ũ)| ≤ |value|·(1 + 2·unit)`.
      const derivative = logDerivativeBound(
        op,
        range[0],
        range[1],
        logMagnitude + Math.log1p(2 * Math.exp(logUnit))
      );
      return derivative === undefined ? undefined : u.logError + derivative;
    }
  }
  return undefined;
}

/**
 * The interval `[lo, hi]` of doubles that holds every real value within the
 * error bound of `a`: `value ± error`, made wider by `10⁻¹⁵·|value|` (the
 * conversion of `value` to a double and the rounding of the two ends are
 * each at most `1.2·10⁻¹⁶·|value|`), by `10⁻¹²·error` (the rounding of the
 * error bound) and by the smallest double (a value that is too small for a
 * double). `undefined` when the value or the error is not a finite double.
 */
function errorInterval(a: Approximation): [number, number] | undefined {
  const v = a.value.re;
  const e = Math.exp(a.logError);
  if (!Number.isFinite(v) || !Number.isFinite(e)) return undefined;
  const w = e * (1 + 1e-12) + Math.abs(v) * 1e-15 + Number.MIN_VALUE;
  return [v - w, v + w];
}

/** `ln(2/√π)`: `|erf′(t)| = (2/√π)·e^(−t²)` */
const LOG_TWO_OVER_SQRT_PI = Math.log(2 / Math.sqrt(Math.PI));

/**
 * `ln` of an upper bound on `|f′(t)|` for every `t` in the real interval
 * `[lo, hi]`, where `f` is the function `op` of one real argument. By the
 * mean value theorem, an error `e` of an argument in the interval gives an
 * error of at most `e` times this bound in `f`. `undefined` when there is
 * no bound: the interval contains a pole of `f`, or a point where `f` is not
 * real, or `op` is not one of the functions below.
 *
 * `logValue` is `ln |f(t₀)|`, or more, at a point `t₀` of the interval. Only
 * the bound of `Gamma` uses it.
 *
 * The bounds were checked against mpmath at 40 digits (the digamma bounds
 * at `t = 10⁻³⁰` to `10⁷` and on 60 negative unit intervals, the `ζ′` bound
 * at `s = 1 + 10⁻¹¹` to 50): the ratio of the exact value to the bound was
 * never more than 1.
 */
function logDerivativeBound(
  op: string,
  lo: number,
  hi: number,
  logValue: number
): number | undefined {
  switch (op) {
    case 'Erf':
    case 'Erfc': {
      // |erf′(t)| = |erfc′(t)| = (2/√π)·e^(−t²), which is largest at the
      // point of the interval nearest to 0.
      const m = lo > 0 ? lo : hi < 0 ? -hi : 0;
      return LOG_TWO_OVER_SQRT_PI - m * m;
    }
    case 'Erfi': {
      // erfi′(t) = (2/√π)·e^(t²), which is largest at the end of the
      // interval farthest from 0.
      const m = Math.max(-lo, hi);
      return LOG_TWO_OVER_SQRT_PI + m * m;
    }
    case 'Arcosh':
      // arcosh′(t) = 1/√((t − 1)(t + 1)) for t > 1, which decreases: it is
      // largest at `lo`. There is no bound when the interval reaches 1.
      if (!(lo > 1)) return undefined;
      return -0.5 * (Math.log(lo - 1) + Math.log(lo + 1));
    case 'Artanh': {
      // artanh′(t) = 1/((1 − t)(1 + t)) for |t| < 1, which is largest at
      // the end of the interval farthest from 0. There is no bound when the
      // interval reaches −1 or 1.
      const m = Math.max(-lo, hi);
      if (!(m < 1)) return undefined;
      return -(Math.log(1 - m) + Math.log(1 + m));
    }
    case 'Zeta': {
      // For a real s > 1, |ζ′(s)| = Σ_{n≥2} ln n/nˢ, which decreases when s
      // increases: the bound at `lo` holds on the whole interval. The terms
      // n = 2 and n = 3 are kept. For n ≥ 4, ln n/nˢ ≤ ∫_{n−1}^{n} ln t/tˢ dt,
      // because ln t/tˢ decreases for t ≥ e^(1/s), and e^(1/s) < 3. So
      // Σ_{n≥4} ln n/nˢ ≤ ∫_3^∞ ln t/tˢ dt = 3^(1−s)·(ln 3/(s − 1) + 1/(s − 1)²).
      // There is no bound when the interval reaches s = 1 (the pole), or
      // for s < 1, where ζ is not computed from this series.
      if (!(lo > 1)) return undefined;
      const s1 = lo - 1;
      const ln3 = Math.log(3);
      return logAdd(
        logAdd(Math.log(Math.LN2) - lo * Math.LN2, Math.log(ln3) - lo * ln3),
        -s1 * ln3 + Math.log(ln3 / s1 + 1 / (s1 * s1))
      );
    }
    case 'Gamma': {
      // Γ′ = Γ·ψ, where ψ is the digamma function. A bound `psi` on |ψ|
      // over the interval:
      // - For t > 0: ln t − 1/t < ψ(t) < ln t − 1/(2t), so
      //   |ψ(t)| ≤ |ln t| + 1/t ≤ max(|ln lo|, |ln hi|) + 1/lo.
      // - For t < 0 in the interval (n, n + 1), with n an integer: the
      //   reflection formula ψ(t) = ψ(1 − t) − π·cot(πt). Since 1 − t > 1,
      //   |ψ(1 − t)| ≤ ln(1 − t) + 1 ≤ ln(1 − lo) + 1. And
      //   |π·cot(πt)| ≤ π/|sin(πt)| ≤ π/(2d), where d is the smallest
      //   distance from the interval to an integer, because
      //   |sin(πt)| ≥ 2·(distance from t to the nearest integer).
      // - There is no bound when the interval contains a pole (0 or a
      //   negative integer).
      // Then ln |Γ| changes by at most psi·(hi − lo) over the interval, so
      // |Γ(t)| ≤ |Γ(t₀)|·e^(psi·(hi − lo)), and |Γ′| ≤ psi times that.
      let psi: number;
      if (lo > 0)
        psi = Math.max(Math.abs(Math.log(lo)), Math.abs(Math.log(hi))) + 1 / lo;
      else if (hi < 0) {
        const n = Math.floor(lo);
        const d = Math.min(lo - n, n + 1 - hi);
        if (!(d > 0)) return undefined;
        psi = Math.log(1 - lo) + 1 + Math.PI / (2 * d);
      } else return undefined;
      return Math.log(psi) + logValue + psi * (hi - lo);
    }
  }
  return undefined;
}

/** True for `+∞` and `−∞`. */
function isSignedInfinity(x: number): boolean {
  return x === Infinity || x === -Infinity;
}

/** True when any leaf of a (possibly nested) structure is a NaN number
 *  literal. Cheap property walk — used to preserve `NaN ≠ NaN` semantics for
 *  structurally-identical collections without paying the tolerant
 *  element-wise `eq()` walk on every identical pair. `seen` holds the nodes
 *  already read: an expression can hold one node at many places, and the
 *  number of paths to it can grow as 2^depth. */
function containsNaNLeaf(
  expr: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (isNumber(expr)) return expr.isNaN === true;
  const isCall = isFunction(expr);
  if (!isCall && !isDictionary(expr)) return false;
  if (seen.has(expr)) return false;
  seen.add(expr);
  const parts = isCall ? expr.ops : expr.values;
  return parts.some((x) => containsNaNLeaf(x, seen));
}

/**
 * True when the value of `x` is exact, as far as its form shows: an exact
 * number literal, a safe integer given as a JavaScript number, a constant
 * (`π`), a symbol whose value is an exact number literal, or an exact
 * constant expression (`√2 + 1`, `isExactConstantExpression()`). A float
 * literal, a symbol whose value is a float, and an expression that is not a
 * pure constant (`x + 1`) are not: their values are compared with no
 * tolerance (`cmp()`, `eq()`). Nor is a call of an operator that a standard
 * library did not define (`h(3)` with `h := t ↦ 0.5t`): its operands do not
 * show the numbers of its body or of its handler. Nor is a call of `N`, whose
 * value is a float although its operand is exact (`N(1/7)`).
 */
export function isExactOperand(x: number | Expression): boolean {
  if (typeof x === 'number') return Number.isSafeInteger(x);
  if (isNumber(x)) return x.isExact;
  if (isSymbol(x)) return isExactSymbol(x) && hasOnlyExactParts(x);
  // A constant declared with a float value (`g := 9.81`) makes `g + 1` a
  // float.
  return (
    isExactConstantExpression(x) &&
    hasOnlyExactValues(x) &&
    hasOnlyExactParts(x)
  );
}

/**
 * True when `x`, and the values of its symbols followed to any depth, have no
 * float and call only exact library operators. The operator of each function
 * expression has a definition that a standard library made
 * (`_standardLibrary`), and is not `N` or `NumericApproximation` (the
 * engine-internal form of `.N()`), which make a float of an exact operand. A
 * symbol whose value is `h(3)`, also inside `c + 1`, gives `false`, and so does
 * a constant whose value is a constant with a float value. A constant held
 * until `.N()` (`π`) is exact. `seen` holds the values that the walk read.
 */
function hasOnlyExactParts(
  x: Expression,
  seen: Set<Expression> = new Set()
): boolean {
  if (isSymbol(x)) {
    if (x.isConstant === true && x.valueDefinition?.holdUntil === 'N')
      return true;
    const v = x.value;
    if (v === undefined || seen.has(v)) return true;
    seen.add(v);
    return hasOnlyExactParts(v, seen);
  }
  if (isNumber(x)) return x.isExact;
  if (!isFunction(x)) return true;
  const def = x.operatorDefinition as
    { _standardLibrary?: boolean } | undefined;
  if (def?._standardLibrary !== true) return false;
  if (x.operator === 'N' || x.operator === 'NumericApproximation') return false;
  return x.ops.every((op) => hasOnlyExactParts(op, seen));
}

/**
 * The exact value of `x` when it is a pure expression over symbols with
 * exact values (`3y` with `y := 1/3` is `1`, although its value at the
 * working precision is `0.999…`), and that value is an exact real number
 * (`exactRealValueOf()`). `undefined` otherwise: `sin(x)` with `x := 1` has
 * no exact real value, and it is compared as a float. An exact constant
 * expression (`√2`, with constants only) is compared by its enclosures
 * instead (`exactConstantOrder()`).
 */
function exactValueOfExpression(x: Expression): Expression | undefined {
  if (!isFunction(x) || x.isPure !== true || x.unknowns.length > 0)
    return undefined;
  if (isExactConstantExpression(x) || !hasOnlyExactValues(x)) return undefined;
  return exactRealValueOf(x);
}

/** True when a second evaluation of the operand `x` can have another effect or
 *  give another value. */
function isImpureOperand(x: Expression): boolean {
  return (isFunction(x) || isSymbol(x)) && !isTransitivelyPure(x);
}

/**
 * True when the evaluation of `b` can change the value of `a`: `b` can write a
 * variable (`Random()` cannot), and `a` can read one.
 */
function canChangeValue(b: Expression, a: Expression): boolean {
  return !writesNoVariable(b) && !hasFixedValue(a);
}

/**
 * True when no assignment can change the value of `x`: its symbols are
 * constants and bound names (the index of a sum), and it calls only library
 * operators, because the body of another function can read a variable. `seen`
 * holds the calls that the walk accepted with no enclosing binder.
 */
function hasFixedValue(
  x: Expression,
  bound?: BinderMap,
  seen: Set<Expression> = new Set()
): boolean {
  if (isNumber(x) || isString(x)) return true;
  if (isSymbol(x)) {
    if (isBoundHere(bound?.get(x.symbol), x.valueDefinition)) return true;
    if (!x.isConstant) return false;
    // A constant can hold an expression that reads a variable
    const value = x.value;
    return value === undefined || hasFixedValue(value, undefined, seen);
  }
  if (!isFunction(x)) return false;
  if (seen.has(x)) return true;
  if (!isLibraryOperator(x)) return false;
  const inner = extendBinders(bound, boundVariableBindings(x));
  if (!x.ops.every((op) => hasFixedValue(op, inner, seen))) return false;
  if (bound === undefined) seen.add(x);
  return true;
}

/**
 * The operands `a` and `b`, with each one that is not pure replaced by its
 * numeric value, `x` or `y` (from `.N()`). `undefined` when a value is not a
 * finite real number, when the values are not close (`agreeWithinTolerance()`: they
 * then decide the comparison), and when neither operand is an impure call of a
 * host function that returned an exact number (`isHostCall()`).
 *
 * The exact order of two close values evaluates the operands again, and an
 * impure call must run only once: with `h` impure, `h(1)` whose value is the
 * exact number 1 is compared with `√(1 + 10⁻³⁰)` as the number 1 is. The value
 * of another impure expression can be a rounding, also when it is an integer
 * (`h(1) · tanh(60)` is 1), so it does not show that the value is exact.
 *
 * The callers evaluate an impure operand first, so an operand is still impure
 * here only when its evaluation gives a call again: a host function that has a
 * value only under `.N()`.
 *
 * `state` is the `_semanticVersion` of the engine before the evaluation of `a`
 * and `b`. When an evaluation changed it, a variable can have another value
 * now. The result is then `undefined` for an `a` that would be evaluated
 * again, unless it is an exact constant, and for a host call that does not
 * have constant operands only.
 */
function withNumbersOfImpureOperands(
  a: Expression,
  b: Expression,
  x: Expression,
  y: Expression,
  state: number
): [Expression, Expression] | undefined {
  if (!isNumber(x) || !isNumber(y)) return undefined;
  if (!x.isFinite || !y.isFinite) return undefined;
  if (x.isComplex || y.isComplex) return undefined;
  const changed = a.engine._semanticVersion !== state;
  const isExactCallA = x.isExact && isHostCall(a, changed);
  const isExactCallB = y.isExact && isHostCall(b, changed);
  if (!isExactCallA && !isExactCallB) return undefined;
  if (!agreeWithinTolerance(x, y)) return undefined;
  // The purity of an operand is a walk of the expression, so it is read last.
  const isImpure = (operand: Expression) =>
    !isNumber(operand) && !isTransitivelyPure(operand);
  if (!(isExactCallA && isImpure(a)) && !(isExactCallB && isImpure(b)))
    return undefined;
  if (isImpure(a)) a = x;
  else if (
    changed &&
    !isNumber(a) &&
    !(isExactConstantExpression(a) && isExactOperand(a))
  )
    return undefined;
  return [a, isImpure(b) ? y : b];
}

/**
 * True when `x` is a call of a function of the host
 * (`isHostFunctionDefinition()`), or a symbol that holds one, and `.N()` gives
 * the function the exact values of its operands. A number that such a call
 * returns is not rounded. `h(tanh(60))` is refused: under `.N()`, the operand
 * is the rounded number 1. The operands are read and not evaluated, because an
 * exact evaluation can be slow: each one is a string, a number that `.N()`
 * keeps, a symbol that holds one, or such a call. With `changed`, a symbol can
 * have another value than during the call, and is refused.
 */
function isHostCall(x: Expression, changed: boolean): boolean {
  if (isSymbol(x)) {
    const value = changed ? undefined : x.value;
    return (
      value !== undefined && isFunction(value) && isHostCall(value, changed)
    );
  }
  return (
    isFunction(x) &&
    isHostFunctionDefinition(x.operatorDefinition) &&
    x.ops.every((op) => {
      if (isString(op) || isHostCall(op, changed)) return true;
      const v = changed && isSymbol(op) ? undefined : heldNumber(op);
      return v !== undefined && v.N().isSame(v);
    })
  );
}

/**
 * The order of `a` and `b`, when their numeric values `x` and `y` (from
 * `.N()`) are too close to decide the comparison: they agree within the
 * engine tolerance (`agreeWithinTolerance()`). The order is the one of their
 * exact values (`exactOrderOfNearPair()`), else the one of their evaluated
 * forms (`orderOfEvaluatedPair()`). `'unordered'` for two different values of
 * which one is complex. `undefined` when the numeric values are not close,
 * when neither order is known, and when the caller compares the two operands
 * exactly already (`isExactOperand()`): the caller then compares `x` and `y`.
 *
 * An evaluation can cost much more than a numeric one
 * (`∑_{n=1}^{10000} 1/n`), so it is done only for such a pair, and not for
 * two operands that are the same expression. A comparison of the same pair
 * made during that evaluation gives `undefined`: this stops a recursion with
 * no end. Another pair compared during it is not affected.
 */
function orderOfNearPair(
  a: Expression,
  b: Expression,
  x: Expression,
  y: Expression
): -1 | 0 | 1 | 'unordered' | undefined {
  if (isNumber(a) && isNumber(b)) return undefined;
  if (!isNumber(x) || !isNumber(y) || !agreeWithinTolerance(x, y))
    return undefined;
  if (isExactOperand(a) && isExactOperand(b)) return undefined;
  if (a.isSame(b)) return undefined;
  if (
    activeNearPairs.some(
      ([c, d]) => (a.isSame(c) && b.isSame(d)) || (a.isSame(d) && b.isSame(c))
    )
  )
    return undefined;
  activeNearPairs.push([a, b]);
  try {
    return exactOrderOfNearPair(a, b) ?? orderOfEvaluatedPair(a, b, x, y);
  } finally {
    activeNearPairs.pop();
  }
}

/** The pairs that `orderOfNearPair()` is evaluating. */
const activeNearPairs: [Expression, Expression][] = [];

/**
 * The order of the evaluated forms of `a` and `b`, when their numeric values
 * `x` and `y` differ. `undefined` when `x` and `y` are equal, and when an
 * operand cannot be evaluated again (it is not pure).
 *
 * `.N()` rounds at each operation of the expression as written, so two forms
 * of one value can differ in the last digit: `5/2 · (1/π)` is rounded twice
 * and `2.5/π` once. The operators `Equal`, `Less`… compare the operands after
 * their evaluation, where these forms are `5/(2π)` and `2.5/π`, whose values
 * are equal. The methods give the same answer. There is no tolerance: two
 * evaluated forms with different values are ordered.
 *
 * When `x` and `y` are equal, the methods answer "equal" with no evaluation,
 * so that a pure `a` is always equal to `a.N()` (an impure one is compared by
 * its evaluated form, as the operators do). The operators can then give another
 * answer when an evaluation rounds in another order than `.N()`. For a product
 * this is rare, because the decimal of a root (`rootDigits()`) and the product
 * with a fraction keep digits past the working precision: the value must be
 * within that rounding error of the middle of two decimals.
 */
function orderOfEvaluatedPair(
  a: Expression,
  b: Expression,
  x: Expression,
  y: Expression
): -1 | 0 | 1 | 'unordered' | undefined {
  if (
    equalAtWorkingPrecision(numberBeforeN(a, x), numberBeforeN(b, y)) !== false
  )
    return undefined;
  for (const operand of [a, b])
    if (!isTransitivelyPure(operand)) return undefined;
  const u = a.evaluate();
  const v = b.evaluate();
  if (u.isSame(a) && v.isSame(b)) return undefined;
  if (isExactOperand(u) && isExactOperand(v))
    return isNumber(u) && isNumber(v)
      ? (exactCompareNumbers(u, v) ?? 'unordered')
      : (exactConstantOrder(u, v) ?? exactComplexOrder(u, v));
  const p = numberBeforeN(u, u.N());
  const q = numberBeforeN(v, v.N());
  const equal = equalAtWorkingPrecision(p, q);
  if (equal === undefined) return undefined;
  return equal ? 0 : (orderOfNumbers(p, q) ?? 'unordered');
}

/**
 * The order of the exact values of `a` and `b`, two operands whose numeric
 * values are close (`orderOfNearPair()`). `'unordered'` for two different
 * values of which one is complex. `undefined` when an operand has no exact
 * value, and when no exact order is known.
 *
 * The terms of `∑_{n=1}^{40} 3^{-n}` are rounded one by one under `.N()`, so
 * its last digit is not the one of `(1 − 3^{-40})/2`, which is its exact
 * value. An exact value is an exact number, real or complex, or an exact
 * constant expression (`y·ln 6` with `y := 1/3` is `ln(6)/3`). The result
 * never comes from the tolerance: two constants that `exactConstantOrder()`
 * does not order (`LambertW(1)/3` and `LambertW(1)/3 + 10⁻¹⁵`) give
 * `undefined`.
 */
function exactOrderOfNearPair(
  a: Expression,
  b: Expression
): -1 | 0 | 1 | 'unordered' | undefined {
  if (!hasNoInexactLeaf(a) || !hasNoInexactLeaf(b)) return undefined;
  const u = exactFormOfOperand(a);
  if (u === undefined) return undefined;
  const v = exactFormOfOperand(b);
  if (v === undefined) return undefined;
  if (u.isSame(v)) return 0;
  if (isNumber(u) && isNumber(v))
    return exactCompareNumbers(u, v) ?? 'unordered';
  return exactConstantOrder(u, v) ?? exactComplexOrder(u, v);
}

/** The exact value of `x` as a finite exact number or an exact constant
 *  expression, or `undefined`: see `orderOfNearPair()`. */
function exactFormOfOperand(x: Expression): Expression | undefined {
  const exactNumberOrNone = (v: Expression) =>
    isExactFiniteNumber(v) ? v : undefined;
  if (isNumber(x)) return exactNumberOrNone(x);
  if (!isTransitivelyPure(x)) return undefined;
  const value = x.evaluate();
  if (isNumber(value)) return exactNumberOrNone(value);
  return isExactConstantExpression(value) && hasOnlyExactValues(value)
    ? value
    : undefined;
}

/**
 * True when the finite numbers `x` and `y` agree within the engine
 * tolerance, part by part, relative to the largest part when it is above 1.
 *
 * Below 1, the tolerance is absolute: the terms of a sum can cancel, and the
 * rounding error of its value is then relative to the terms, not to the
 * value (`∑_{n=1}^{40} 3^{-n} − (1 − 3^{-40})/2` is `−10⁻²¹`, and its exact
 * value is 0). The cost is that two values below the tolerance are always
 * evaluated exactly.
 */
function agreeWithinTolerance(x: Expression, y: Expression): boolean {
  let scale = BigDecimal.ONE;
  const differences: BigDecimal[] = [];
  for (const part of ['re', 'im'] as const) {
    const u = valueAtWorkingPrecision(x, part);
    const v = valueAtWorkingPrecision(y, part);
    if (u === undefined || v === undefined) return false;
    if (u.abs().gt(scale)) scale = u.abs();
    if (v.abs().gt(scale)) scale = v.abs();
    differences.push(u.sub(v).abs());
  }
  const limit = scale.mul(x.engine._bignumTolerance);
  return differences.every((d) => d.lte(limit));
}

/**
 * True when no number that `x` shows is a float: in its literals and in the
 * values of its symbols, followed to any depth. A bound name (the index of a
 * sum, the parameter of a function literal) has no value of its own. The body
 * of a function that `x` calls is not read. `seen` holds the values that the
 * walk read.
 */
function hasNoInexactLeaf(
  x: Expression,
  bound?: BinderMap,
  seen: Set<Expression> = new Set()
): boolean {
  if (isNumber(x)) return x.isExact;
  if (isSymbol(x)) {
    if (isBoundHere(bound?.get(x.symbol), x.valueDefinition)) return true;
    if (isExactSymbol(x)) return true;
    const value = x.value;
    if (value === undefined || seen.has(value)) return true;
    seen.add(value);
    return hasNoInexactLeaf(value, undefined, seen);
  }
  if (!isFunction(x)) return true;
  const inner = extendBinders(bound, boundVariableBindings(x));
  return x.ops.every((op) => hasNoInexactLeaf(op, inner, seen));
}

/** True when every number literal of `x` is exact and every symbol of `x`
 *  has an exact value (`isExactSymbol()`). */
function hasOnlyExactValues(x: Expression): boolean {
  if (isNumber(x)) return x.isExact;
  if (isSymbol(x)) return isExactSymbol(x);
  if (isFunction(x)) return x.ops.every(hasOnlyExactValues);
  return false;
}

/**
 * True when the value of the symbol `x` is exact: a constant whose value is
 * held until `.N()` (`π`, `e`: its value is the float of an exact number),
 * or a symbol whose value is an exact number or an exact constant
 * expression. A constant declared with a float value (`g := 9.81`) is not.
 * The definition of a function expression of `isExactOperand()` is the
 * same, see `hasOnlyExactValues()`. `isExactOperand()` also requires that the
 * value of the symbol, followed to any depth, has no float and calls only
 * library operators other than `N` (`hasOnlyExactParts()`); a caller that
 * evaluates the value exactly, body of a user function included, does not
 * need that test.
 */
export function isExactSymbol(x: Expression): boolean {
  if (!isSymbol(x)) return false;
  if (x.isConstant === true && x.valueDefinition?.holdUntil === 'N')
    return true;
  const v = x.value;
  if (v === undefined) return false;
  return isNumber(v) ? v.isExact : isExactConstantExpression(v);
}

/**
 * The order of the finite doubles `x` and `y` of two values, or `undefined`
 * when the doubles do not decide it. With a `tolerance` above 0, two doubles
 * within the tolerance are a tie. With a `tolerance` of 0, the doubles
 * decide only when they are well apart: a double has 16 digits, so `π` and
 * the 21-digit float `3.14159265358979323846` have the same one, and their
 * order comes from their big decimals (`orderByValue()`).
 */
function orderOfDoubles(
  x: number,
  y: number,
  tolerance: number
): '<' | '=' | '>' | undefined {
  if (tolerance > 0) {
    if (Math.abs(x - y) <= tolerance) return '=';
    return x < y ? '<' : '>';
  }
  const apart =
    Math.abs(x - y) > 1e-12 * Math.max(Math.abs(x), Math.abs(y), 1e-300);
  return apart ? (x < y ? '<' : '>') : undefined;
}

/**
 * True when the values `x` and `y` (the operands `a` and `b` after `.N()`)
 * are equal.
 *
 * - Two exact numbers, real or complex, with no tolerance: their exact values
 *   are equal, as `orderOfNumbers()` orders two real ones. The value of a call
 *   of an impure function can be an exact number, and the call is not
 *   evaluated again to examine a tie.
 * - Two exact operands (`isExactOperand()`), and a caller that compares
 *   within the tolerance (`eqWithinTolerance()`): the difference is zero
 *   within the engine tolerance. `eq()` reaches this test for two exact
 *   operands only when the enclosures of `exactConstantOrder()` do not
 *   order them, and it then examines the tie again (`exactValuesDiffer()`).
 * - Otherwise, with no tolerance: two numbers are equal when their values
 *   at the working precision are (`valueAtWorkingPrecision()`), part by
 *   part, and any other pair when its difference is 0. A number literal is
 *   read as it is, as `orderOfValues()` reads it, not after `.N()`: `.N()` of
 *   `1/7` at 16 digits is rounded to 16 digits, and it is another number than
 *   `1/7` beside a double of an engine with more digits.
 */
function equalValues(
  x: Expression,
  y: Expression,
  a: Expression,
  b: Expression,
  withinTolerance: boolean
): boolean {
  const ce = x.engine;
  const p = numberBeforeN(a, x);
  const q = numberBeforeN(b, y);
  if (!withinTolerance && isNumber(p) && isNumber(q) && p.isExact && q.isExact)
    return p.isSame(q) || exactCompareNumbers(p, q) === 0;
  if (withinTolerance || (isExactOperand(a) && isExactOperand(b))) {
    const diff = x.sub(y).N();
    if (!isNumber(diff)) return false;
    const n = diff.numericValue;
    if (typeof n === 'number') return ce.chop(n) === 0;
    // The exact big-decimal tolerance: see `cmpWithTolerance`.
    return n.isZeroWithTolerance(ce._bignumTolerance);
  }
  const equal = equalAtWorkingPrecision(p, q);
  if (equal !== undefined) return equal;
  const diff = x.sub(y).N();
  if (!isNumber(diff)) return false;
  const n = diff.numericValue;
  return typeof n === 'number' ? n === 0 : n.isZero;
}

/**
 * The value of the canonical operand `x` that `eq()` compares: its exact
 * evaluation when it is a pure set that evaluates to a set literal (a set
 * literal with unknowns is not evaluated), `x` itself when it has unknowns,
 * its exact evaluation when it is a pure indexed collection, and `x.N()`
 * otherwise.
 *
 * The evaluated collection gives evaluated elements, and the element walk
 * of `eqImpl()` compares them one by one, each by `eq()`. So a collection
 * is not given to `.N()` whole: `[1, 2, 3]/3` is
 * `[1/3, 2/3, 1]`, but under `.N()` its last element is `0.999…`; and the
 * elements of `Map(k ↦ ∫₀^∞ e^{-kt} dt, [2, 3])` are `1/2` and `1/3`, but
 * under `.N()` they are the values of a numeric quadrature, and the
 * elements are compared with no tolerance. An integral that is not in an
 * indexed collection: see `operandForComparison()`.
 */
function valueForEquality(x: Expression): Expression {
  // The elements of two set literals are compared one by one too
  // (`eqSetLiterals()`), also when they have unknowns: `Union({x}, {1})` is
  // `{x, 1}`, whose number of elements depends on `x`. Another set (an
  // interval) keeps its `.N()` value.
  const hasUnknowns = x.unknowns.length > 0;
  if (
    (isFunction(x) || isSymbol(x)) &&
    !(hasUnknowns && isSetLiteral(x)) &&
    x.type.matches('set<any>') &&
    x.isPure === true
  ) {
    const value = x.evaluate();
    if (isSetLiteral(value)) return value;
  }
  if (hasUnknowns) return x;
  // `isCollection` is false for `Multiply(1/3, [1, 2, 3])`: its type is
  // read instead.
  if (
    isFunction(x) &&
    x.type.matches('indexed_collection<any>') &&
    x.isPure === true
  )
    return x.evaluate();
  return x.N();
}

/** True when `x` is a set written as its elements: not a comprehension, and
 *  not a progression with an ellipsis (see `isUnorderedSet()`, which is
 *  false for a set of fewer than two elements). */
function isSetLiteral(
  x: Expression
): x is Expression & { readonly ops: ReadonlyArray<Expression> } {
  if (!isFunction(x, 'Set')) return false;
  if (x.nops === 0) return true;
  if (x.nops === 1) return !isContinuationOperand(x.op1);
  return isUnorderedSet('Set', x.ops);
}

/**
 * Whether two set literals have the same elements: `true` when the value of
 * each element of one is the value of an element of the other, `false` when
 * an element is known to differ from every element of the other set, and
 * `undefined` otherwise (`{x, 1}` and `{2, 1}`).
 *
 * An element is compared first with the elements of the other set that have
 * its hash (`isSameValue()`, as the `eq` handler of `Set` does), and then,
 * when none is the same, with the others. Two number literals that are not the
 * same, and are not both exact, are equal when their values at the working
 * precision are, as in `equalValues()`: at 16 digits, `1/7` and its `.N()`.
 * Any other two literals (numbers or strings) that are not the same are two
 * values, also with `withinTolerance`. `NaN` is the same element as `NaN`, in
 * a set, as it is for the `eq` handler.
 *
 * An element that is not pure is not evaluated here, since each pair would
 * evaluate it again: its pairs are undecided.
 */
function eqSetLiterals(
  a: Expression & { readonly ops: ReadonlyArray<Expression> },
  b: Expression & { readonly ops: ReadonlyArray<Expression> },
  prover: boolean,
  withinTolerance: boolean
): boolean | undefined {
  const isLiteral = (x: Expression): boolean => isNumber(x) || isString(x);
  const hasOnePrecision = [b, ...a.ops, ...b.ops].every(
    (x) => x.engine.precision === a.engine.precision
  );
  // Two draws with one tree are two values (`isMergeable()`)
  let hasDraw = false;
  /** The elements of `xs` that are not the same as an element of `ys`, and are
   *  not a number equal to a number of `ys`. */
  const notIn = (
    xs: ReadonlyArray<Expression>,
    ys: ReadonlyArray<Expression>
  ): Expression[] => {
    const byHash = new Map<number, Expression[]>();
    for (const y of ys) {
      const bucket = byHash.get(y.hash);
      if (bucket === undefined) byHash.set(y.hash, [y]);
      else bucket.push(y);
    }
    const notSame = xs.filter((x) => {
      const same = byHash
        .get(x.hash)
        ?.find((y) => isSameValue(x, y, withinTolerance));
      if (same === undefined) return true;
      if (!isMergeable(x) || !isMergeable(same)) hasDraw = true;
      return false;
    });
    if (!notSame.some((x) => isNumber(x))) return notSame;

    // Two exact numbers that are not the same are not equal, although they can
    // have one value at the working precision.
    if (!hasOnePrecision)
      return notSame.filter(
        (x) =>
          !isNumber(x) ||
          !ys.some(
            (y) =>
              isNumber(y) &&
              !(x.isExact && y.isExact) &&
              equalAtWorkingPrecision(x, y) === true
          )
      );

    // The numbers of `ys` are looked up by their value, so that the cost is
    // linear.
    const values = new Set<string>();
    const inexactValues = new Set<string>();
    for (const y of ys) {
      const key = keyAtWorkingPrecision(y);
      if (key === undefined) continue;
      values.add(key);
      if (isNumber(y) && !y.isExact) inexactValues.add(key);
    }
    return notSame.filter((x) => {
      if (!isNumber(x)) return true;
      const key = keyAtWorkingPrecision(x);
      if (key === undefined) return true;
      return !(x.isExact ? inexactValues : values).has(key);
    });
  };
  const onlyInA = notIn(a.ops, b.ops);
  const onlyInB = notIn(b.ops, a.ops);

  // A literal of one set that is not in the other must be the value of an
  // element that is not a literal, and an element has one value: `{x, 1}` and
  // `{x, 2}` are not equal, since `x` is not both 1 and 2. A draw can have a
  // different value in each set, so the count does not apply to it. Numbers
  // with one value at the working precision count as one: a float can be equal
  // to each of them. With two precisions, whether two numbers have one value
  // depends on the number they are compared with, so they are not counted.
  if (!hasDraw && hasOnePrecision) {
    const literals = new Set(
      [...onlyInA, ...onlyInB]
        .filter(isLiteral)
        .map((x) => keyAtWorkingPrecision(x) ?? x)
    );
    const others = [...a.ops, ...onlyInB].filter((x) => !isLiteral(x)).length;
    if (literals.size > others) return false;
  }

  // Once a pair is undecided, only an element that differs from every
  // element of the other set changes the answer, so the comparison of each
  // later element stops at its first undecided pair.
  let undecided = hasDraw;
  for (const [xs, ys] of [
    [onlyInA, b.ops],
    [onlyInB, a.ops],
  ]) {
    const nonLiterals = ys.filter((y) => !isLiteral(y));
    for (const x of xs) {
      let found: boolean | undefined = false;
      for (const y of isLiteral(x) ? nonLiterals : ys) {
        const cmp =
          x.isPure === true && y.isPure === true
            ? eqImpl(x, y, prover, withinTolerance)
            : undefined;
        if (cmp === false) continue;
        found = cmp;
        if (cmp === true || undecided) break;
      }
      if (found === false) return false;
      if (found === undefined) undecided = true;
    }
  }
  return undecided ? undefined : true;
}

/**
 * The canonical operand `x` of a comparison, as the expression to compare
 * (`exact`) and its value (`value`, see `valueForEquality()`).
 *
 * Under `.N()`, a definite integral is computed by a quadrature, and its
 * value is an estimate with an uncertainty, a `Measurement`:
 * `∫₀^∞ e^{-3t} dt` is `0.33333333333333337 ± 3·10⁻¹⁶`. A comparison has no
 * tolerance, so this estimate is not equal to `1/3`. When `.N()` gives such
 * an estimate, `x` is evaluated, and the comparison uses its exact value,
 * `1/3`.
 *
 * The evaluated form is used only when it is made of numbers and constants
 * (`isGroundValue()`). An integral with no closed form stays an integral, and
 * in the evaluation of a call `f(3)` that integral can name the parameter of
 * `f` without its argument. The estimate without its uncertainty, a float, is
 * then both `exact` and `value`, since a comparison of measurements reads only
 * their nominals: with `f(3)` as `exact`, which holds no float, the
 * comparison would use the engine tolerance.
 *
 * The value of a tuple is the tuple of the operands that its components give
 * (`comparedComponent()`), which `eqImpl()` compares one by one: under `.N()`,
 * the tuple `(3y, 2)` with `y := 1/3` is `(0.999…, 2)`. Another
 * expression whose value is a tuple (`y·(3, 6)`) is evaluated first, and a
 * component whose evaluated form is not made of numbers and constants keeps
 * its `.N()` value, for the reason given above.
 *
 * The result of `.N()` is tested, not the operator of `x`: the integral can
 * be in the value of a symbol or in the body of a function that `x` calls.
 * A measurement that remains after the evaluation was written by the user,
 * and `x` is then compared by the rules of the value kinds. An operand that
 * is not pure is not evaluated a second time.
 */
function operandForComparison(x: Expression): {
  exact: Expression;
  value: Expression;
} {
  const ce = x.engine;
  // A symbol that holds a tuple is read, not evaluated: the exact evaluation
  // of a component such as `∑ 1/n` can be much slower than its `.N()`.
  const tuple = isSymbol(x) ? (x.value ?? x) : x;
  if (isLibraryTuple(tuple) && x.unknowns.length === 0 && isTransitivelyPure(x))
    return {
      exact: x,
      value: ce._fn('Tuple', tuple.ops.map(comparedComponent)),
    };

  const value = valueForEquality(x);
  if (value === x) return { exact: x, value };
  const isTupleValue = isLibraryTuple(value);
  if (!isTupleValue && !holdsMeasurement(value)) return { exact: x, value };
  if (!isTransitivelyPure(x)) return { exact: x, value };

  const exact = x.evaluate();
  if (isTupleValue) {
    if (!isLibraryTuple(exact) || exact.nops !== value.nops)
      return { exact: x, value };
    const components = exact.ops.map((component, i) =>
      isGroundComponent(component) ? comparedComponent(component) : value.ops[i]
    );
    return { exact: x, value: ce._fn('Tuple', components) };
  }
  if (holdsMeasurement(exact)) return { exact: x, value };
  if (isGroundValue(exact)) {
    const exactValue = valueForEquality(exact);
    if (!holdsMeasurement(exactValue)) return { exact, value: exactValue };
  }
  if (!isFunction(value) || !isMeasurementValue(value))
    return { exact: x, value };
  return { exact: value.op1, value: value.op1 };
}

/** True when `x` is a call of the library operator `Tuple`. */
function isLibraryTuple(x: Expression): x is Expression & {
  readonly ops: ReadonlyArray<Expression>;
  readonly nops: number;
} {
  return isFunction(x, 'Tuple') && isLibraryOperator(x, 'Tuple');
}

/**
 * The component `x` of a tuple, as the expression that `eqImpl()` compares:
 *
 * - its exact value when it has one: with `y := 1/3`, `3y` is `1`, not
 *   `0.999…`;
 * - its evaluated form when that is an exact constant: `y·ln 6` is `ln(6)/3`,
 *   which `eqImpl()` compares by enclosures. The evaluated form is tested,
 *   not only `x`: a call `f(3)` does not show a float in the body of `f`;
 * - `x` itself when its value is any other number (a finite sum, `2.5/π`):
 *   `eqImpl()` evaluates it only when its value is close to the other one
 *   (`orderOfNearPair()`);
 * - its evaluated form when its value is of another kind (a quantity), and
 *   `x` itself for a dictionary, which compares its own entries;
 * - otherwise its value, as `operandForComparison()` gives it: a tuple or a
 *   collection.
 *
 * A value that holds a `NaN` is always given as that value, since
 * `eqImpl()` looks for a `NaN` literal in two identical tuples.
 */
function comparedComponent(x: Expression): Expression {
  if (isNumber(x) || isString(x)) return x;
  const exactComponent = exactValueOfExpression(x);
  if (exactComponent !== undefined) return exactComponent;
  const { exact, value } = operandForComparison(x);
  if (exact !== x) return exact;
  if (value === x || containsNaNLeaf(value) || !isTransitivelyPure(x))
    return value;
  if (isNumber(value)) {
    if (!hasOnlyExactValues(x)) return x;
    const evaluated = x.evaluate();
    const isExact = isNumber(evaluated)
      ? evaluated.isExact
      : isExactConstantExpression(evaluated);
    return isExact ? evaluated : x;
  }
  if (isDictionary(value)) return x;
  if (
    isLibraryTuple(value) ||
    value.type.matches('indexed_collection<any>') ||
    value.type.matches('set<any>')
  )
    return value;
  const evaluated = x.evaluate();
  return isGroundComponent(evaluated) ? evaluated : value;
}

/** True when `x` is a ground value (`isGroundValue()`), or a value of a kind
 *  with a ground first operand: the unit of a quantity is a symbol that is not
 *  a constant, so only the magnitude is tested. */
function isGroundComponent(x: Expression): boolean {
  if (isGroundValue(x)) return true;
  return (
    isFunction(x) &&
    isKindValue(x) &&
    x.unknowns.length === 0 &&
    isGroundValue(x.op1)
  );
}

/** True when `x` is made only of number and string literals, constants, and
 *  operators applied to them: it has no bound name, and no name whose value
 *  can change. */
function isGroundValue(x: Expression): boolean {
  if (isNumber(x) || isString(x)) return true;
  if (isSymbol(x)) return x.isConstant === true;
  return isFunction(x) && x.ops.every(isGroundValue);
}

/** True when `x` is a value of the library operator `Measurement`. */
function isMeasurementValue(x: Expression): boolean {
  return isFunction(x, 'Measurement') && isLibraryOperator(x, 'Measurement');
}

/** True when `x` is a measurement or has one among its operands, at any
 *  depth. The value of a symbol is not read. */
function holdsMeasurement(x: Expression): boolean {
  if (!isFunction(x) || !engineHasKindValues(x.engine, 'measurement'))
    return false;
  return isMeasurementValue(x) || x.ops.some(holdsMeasurement);
}

/**
 * The operand `x` of `cmp()` as a number or an exact constant expression,
 * when its `.N()` value is the estimate of a quadrature
 * (`operandForComparison()`), and `x` itself otherwise. An operand that is
 * not pure is not evaluated again.
 */
function withoutQuadrature(x: Expression): Expression {
  if (!isFunction(x) && !isSymbol(x)) return x;
  const canonical = x.isCanonical ? x : x.canonical;
  if (canonical.unknowns.length > 0) return x;
  if (!isTransitivelyPure(canonical)) return x;
  const { exact, value } = operandForComparison(canonical);
  // A call `f(3)` is itself an exact constant expression
  if (
    exact !== canonical &&
    (isNumber(exact) || isExactConstantExpression(exact))
  )
    return exact;
  return isNumber(value) ? value : x;
}

/**
 * True when `x` is a number literal, a JavaScript number, or a symbol whose
 * value is a number literal or that is a constant (`π`): an operand whose
 * value `cmp()` reads at once, with no evaluation.
 */
function isLiteralValue(x: number | Expression): boolean {
  if (typeof x === 'number') return true;
  if (isNumber(x)) return true;
  if (!isSymbol(x)) return false;
  if (x.isConstant === true) return true;
  const v = x.value;
  return v !== undefined && isNumber(v);
}

/**
 * The order of the values of `a` and `b` with no tolerance: each value is
 * read at the working precision (`valueAtWorkingPrecision()`), and the two
 * big decimals are compared exactly. So `1/10` is equal to `0.1`, `π` is
 * equal to the float `3.14159265358979323846` at 21 digits, and `1e-12` is
 * greater than `0`. `undefined` when the two operands are exact
 * (`isExactOperand()`), which `cmp()` orders by their exact values, and
 * when a value is not a finite real number. A JavaScript number is read as
 * the literal that the engine makes of it, as `eq()` reads it.
 */
function orderOfValues(
  a: Expression,
  b: number | Expression
): '<' | '=' | '>' | undefined {
  if (isExactOperand(a) && isExactOperand(b)) return undefined;
  const x = realNumberOfOperand(a);
  if (x === undefined) return undefined;
  const y = realNumberOfOperand(typeof b === 'number' ? a.engine.number(b) : b);
  if (y === undefined) return undefined;
  const order = orderOfParts(x, y, 're');
  if (order === undefined) return undefined;
  return order < 0 ? '<' : order > 0 ? '>' : '=';
}

/**
 * The order of the real number literals `x` and `y` with no tolerance: two
 * exact numbers by their exact values (`exactCompareNumbers()`), any other
 * pair by their values at the working precision
 * (`valueAtWorkingPrecision()`), as `cmp()` orders them. `undefined` when a
 * value is not a finite real number.
 */
export function orderOfNumbers(
  x: Expression,
  y: Expression
): -1 | 0 | 1 | undefined {
  if (!isNumber(x) || !isNumber(y)) return undefined;
  if (x.isComplex || y.isComplex) return undefined;
  if (x.isFinite !== true || y.isFinite !== true) return undefined;
  if (x.isExact && y.isExact) return exactCompareNumbers(x, y);
  return orderOfParts(x, y, 're');
}

/**
 * The exact order of `a` and `b` when one is a machine double
 * (`machineDouble()`) and the other is exact (`isExactOperand()`: an integer,
 * a rational, `√2`, `π`), above machine precision: the double is read as its
 * binary value, an exact rational, and neither operand is rounded. The double
 * below `3π` prints as `9.42477796076938`, which is above `3π`. `undefined`
 * for any other pair, and when the exact order is not decided.
 */
function orderOfMachineDoubleAndExact(
  a: number | Expression,
  b: number | Expression
): -1 | 0 | 1 | undefined {
  const da = machineDouble(a);
  const double = da ?? machineDouble(b);
  if (double === undefined) return undefined;
  const ce = double.engine;
  if (ce.precision <= MACHINE_PRECISION) return undefined;
  const other = da !== undefined ? b : a;
  // An expression over symbols with exact values is read through its exact
  // value (`2w` with `w := 1/20`)
  const x =
    typeof other === 'number'
      ? ce.number(other)
      : isExactOperand(other)
        ? other
        : exactValueOfExpression(other);
  if (x === undefined || !isExactOperand(x)) return undefined;
  const q = exactNumber(ce, double.re);
  const order =
    da !== undefined ? exactValueOrder(q, x) : exactValueOrder(x, q);
  return order === 'unordered' ? undefined : order;
}

/**
 * The exact order of the numbers that `a` and `b` hold (`heldNumber()`), when
 * at least one is a machine double, at any precision: the double is read by its
 * binary value, beside an exact number and beside a decimal. `undefined` when
 * an operand holds no number. The computed value of an expression is not read
 * here: it can be a rounding (`π` at machine precision).
 */
function orderOfHeldDouble(
  a: number | Expression,
  b: number | Expression
): -1 | 0 | 1 | undefined {
  const u = heldNumber(a);
  const v = heldNumber(b);
  if (u === undefined || v === undefined) return undefined;
  if (machineDouble(u) === undefined && machineDouble(v) === undefined)
    return undefined;
  return orderOfDoubleAndDecimal(u, v) ?? exactCompareNumbers(u, v);
}

/** The number literal `x`, or the number literal that is the value of the
 *  symbol `x`, else `undefined`. A constant held until `N` (`π`) is not read:
 *  its value is a rounding. */
function heldNumber(x: number | Expression): Expression | undefined {
  if (typeof x === 'number') return undefined;
  if (
    isSymbol(x) &&
    !(x.isConstant === true && x.valueDefinition?.holdUntil === 'N')
  ) {
    const v = x.value;
    return v !== undefined && isNumber(v) ? v : undefined;
  }
  return isNumber(x) ? x : undefined;
}

/** The number that `x` holds (`heldNumber()`) when it is a finite real machine
 *  double (`MachineNumericValue`), else `undefined`. */
function machineDouble(x: number | Expression): Expression | undefined {
  const v = heldNumber(x);
  if (v === undefined || !isNumber(v)) return undefined;
  const nv = v.numericValue;
  if (!(nv instanceof MachineNumericValue) || nv.im !== 0) return undefined;
  return Number.isFinite(nv.re) ? v : undefined;
}

/**
 * The canonical expression `x` with each finite machine number
 * (`MachineNumericValue`, real or complex), a literal or the value of a
 * symbol, replaced by its binary value, an exact rational, so that the
 * arithmetic of the engine does not round the other numbers to doubles. `x`
 * itself when it holds no machine number, and at machine precision, where
 * every number is read as a double.
 *
 * `seen` keeps the result for each function expression: an expression can hold
 * one node at many places, and the number of paths to it can grow as 2^depth.
 */
function withExactDoubles(
  x: Expression,
  seen: Map<Expression, Expression> = new Map()
): Expression {
  const ce = x.engine;
  if (ce.precision <= MACHINE_PRECISION) return x;
  if (!isFunction(x)) {
    const v = heldNumber(x);
    if (v === undefined || !isNumber(v)) return x;
    const nv = v.numericValue;
    if (!(nv instanceof MachineNumericValue)) return x;
    if (!Number.isFinite(nv.re) || !Number.isFinite(nv.im)) return x;
    const re = exactNumber(ce, nv.re);
    return nv.im === 0 ? re : re.add(exactNumber(ce, nv.im).mul(ce.I));
  }
  const known = seen.get(x);
  if (known !== undefined) return known;
  const operands = new Map(x.ops.map((y) => [y, withExactDoubles(y, seen)]));
  let result: Expression = x;
  // `map()` calls the function for each operand, then for the rebuilt node,
  // which is not an operand and is kept.
  if ([...operands].some(([y, z]) => y !== z))
    result = x.map((y) => operands.get(y) ?? y, {
      canonical: x.isCanonical,
      recursive: false,
    });
  seen.set(x, result);
  return result;
}

/** The operand `x` as a number literal: `x` itself, or the value of a symbol.
 *  `undefined` when it is not one. */
function numberOfOperand(x: Expression): Expression | undefined {
  if (isObjectOrArray(x)) return undefined;
  let v: Expression | undefined = x;
  if (isSymbol(x)) v = x.isConstant === true ? x.N() : x.value;
  return v !== undefined && isNumber(v) ? v : undefined;
}

/** The number literal that the operand `x` gives before `.N()`, or `value`,
 *  the value of `x` after `.N()`, when `x` gives none. The evaluation of the
 *  other operand can assign the symbol `x`: its number is used only when it
 *  still has the value `value`. */
function numberBeforeN(x: Expression, value: Expression): Expression {
  const v = numberOfOperand(x);
  if (v === undefined) return value;
  return v === x || v.N().isSame(value) ? v : value;
}

/** The operand `x` of `orderOfValues()` as a finite real number literal, or
 *  `undefined` when it is not one. */
function realNumberOfOperand(x: Expression): Expression | undefined {
  const v = numberOfOperand(x);
  if (v === undefined || !isNumber(v)) return undefined;
  return v.isComplex || v.isFinite !== true ? undefined : v;
}
