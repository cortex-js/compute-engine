import { activeQuotationOperands } from './quotation-operands.js';
import type { FormulaHead } from './quotation.js';
import { isHiddenCoefficient } from './hidden-values.js';
import { ruleWildcardNames } from './pattern-utils.js';
import { isLiteralUnitOperand } from './operand-evaluation.js';
import { BigDecimal } from '../../big-decimal/index.js';
import { runWithEvaluationEffects } from '../effects-registry.js';

import type {
  MathJsonExpression,
  MathJsonSymbol,
} from '../../math-json/types.js';

// To avoid circular dependency issues we have to import the following
// function *after* the class definition

import type { EffectLabel, Type, TypeString } from '../../common/type/types.js';
import { BoxedType } from '../../common/type/boxed-type.js';

import type {
  BoxedSubstitution,
  Metadata,
  Substitution,
  CanonicalOptions,
  BoxedRuleSet,
  Rule,
  BoxedBaseDefinition,
  BoxedValueDefinition,
  BoxedOperatorDefinition,
  EvaluateOptions,
  ExpressionInput,
  Sign,
  Expression,
  IdentityCheck,
  JsonSerializationOptions,
  PatternMatchOptions,
  SimplifyOptions,
  ExplainOperation,
  ExplainOptions,
  Explanation,
  ExplainStep,
  IComputeEngine as ComputeEngine,
  Scope,
  Tensor,
  TensorDataType,
  ParseDiagnostic,
  StaticShape,
} from '../global-types.js';
import { collectionElementType } from '../../common/type/utils.js';

import type { NumericValue } from '../numeric-value/types.js';
import type { SmallInteger } from '../numerics/types.js';

import { toAsciiMath, type AsciiMathOptions } from './ascii-math.js';
// Dynamic import for serializeJson to avoid circular dependency
import { checkIdentity, cmp, eq, eqIdentical, same } from './compare.js';
import { CancellationError } from '../../common/interruptible.js';
import {
  isSymbol,
  isString,
  isCharacter,
  isNumber,
  isFunction,
  isDictionary,
  isMutableArray,
  isObject,
  operandsForCanonicalRebuild,
  isFreeName,
  readBinding,
} from './type-guards.js';
import {
  functionLiteralParameterNames,
  optionalParameterDefault,
} from './function-literal.js';
import {
  bindingInContext,
  withBorrowedBinding,
  withCallableBinding,
} from './binders.js';
import {
  binderBoundAt,
  bindsStatementTargets,
  declaredBinders,
  implicitFormulaVariables,
  flatBoundIndexAt,
  integralPointVariables,
  nodeAtPath,
  ownIndexClauseAt,
  rawClauseOrdering,
  scopeForRebuild,
  setBuilderVariables,
  type DeclaredBinders,
} from './binding-sites.js';
import { withHeldConstants } from './held-constants.js';
import { extractIntervalBounds } from './inequality-bounds.js';
import { labelFor } from './explain-labels.js';
import { latexSerializeOptions } from './latex-serialize-options.js';
import { isFiniteCount } from './collection-count.js';
import { isLibraryConstant } from '../library-shadowing.js';
import { recordObjectRead } from './object-deps.js';
import {
  containsObject,
  displayReferenceJson,
  type DisplayJsonSerializationOptions,
} from './object-walk.js';
import {
  declarationReadsOuterNames,
  statementDeclaredNames,
  tuplePatternPlaces,
  typedStatement,
} from './tuple-pattern.js';
import {
  implicitVariableCandidatesFrom,
  isLibraryDefinition,
} from './implicit-variable-rule.js';
import { isComparableKindValue, kindEqual, kindIs } from './kind-compare.js';

// Lazy reference to break circular dependency:
// serialize → numerics → utils → abstract-boxed-expression
type SerializeJsonFn = (
  ce: ComputeEngine,
  expr: Expression,
  options: Readonly<JsonSerializationOptions>
) => MathJsonExpression;
let _serializeJson: SerializeJsonFn;
/** @internal */
export function _setSerializeJson(fn: SerializeJsonFn) {
  _serializeJson = fn;
}

type ExpandFn = (expr: Expression) => Expression;
let _expandForIs: ExpandFn;
/** @internal */
export function _setExpandForIs(fn: ExpandFn) {
  _expandForIs = fn;
}

// Lazy reference to break circular dependency:
// abstract-boxed-expression → polynomials → arithmetic-add → boxed-tensor → abstract-boxed-expression
type GetPolynomialCoefficientsFn = (
  expr: Expression,
  variable: string
) => Expression[] | null;
let _getPolynomialCoefficients: GetPolynomialCoefficientsFn;
/** @internal */
export function _setGetPolynomialCoefficients(fn: GetPolynomialCoefficientsFn) {
  _getPolynomialCoefficients = fn;
}

// Lazy reference to break circular dependency for polynomialDegree
type GetPolynomialDegreeFn = (expr: Expression, variable: string) => number;
let _getPolynomialDegree: GetPolynomialDegreeFn;
/** @internal */
export function _setGetPolynomialDegree(fn: GetPolynomialDegreeFn) {
  _getPolynomialDegree = fn;
}

// Lazy reference to break circular dependency for findUnivariateRoots
type FindUnivariateRootsFn = (
  expr: Expression,
  variable: string
) => ReadonlyArray<Expression>;
let _findUnivariateRoots: FindUnivariateRootsFn;
/** @internal */
export function _setFindUnivariateRoots(fn: FindUnivariateRootsFn) {
  _findUnivariateRoots = fn;
}

const EXPANDABLE_OPS = ['Multiply', 'Power', 'Negate', 'Divide'];

/**
 * Lazy-collection operator heads whose *operator form* serializes faithfully
 * (i.e. `parse(serialize(x))` is the same expression). For these, the `latex`
 * getter and `toLatex` serialize the operator form directly rather than
 * materializing the collection to a (possibly lossy or corrupt) preview List.
 *
 * Materialization of a lazy collection is lossy in two ways:
 * - it drops the operator identity (a `Map`/`Filter`/`Range` becomes a bare
 *   `List` of values, so `.latex` no longer round-trips), and
 * - when the body can't fully evaluate (a free/undetermined symbol), the
 *   preview leaks unsubstituted lambda bodies (see Tycho item 26), or bakes in
 *   assigned values, both of which corrupt the serialization.
 *
 * `Comprehension` was the original member (Tycho item 22); the rest share the
 * same faithful-operator-form property.
 */
const LATEX_FAITHFUL_LAZY_HEADS = new Set([
  'Comprehension',
  'Map',
  'Filter',
  'Zip',
  'Tabulate',
  'Range',
  'Linspace',
]);

/**
 * The strings of the `latex` getter, by boxed expression (ROADMAP CE-438,
 * Tycho row 444). A boxed expression does not change, but its LaTeX also
 * depends on the engine: the serializer reads definitions, types and
 * assumptions in the current scope (a shadowed library name, a point-list
 * operand, the sign of a term), and the precision and the LaTeX options. A
 * string is reused only while none of these changed:
 *
 * - the engine's cache generation is the same (`_cacheGeneration()`: the
 *   `any` version, which advances on every declaration, assignment,
 *   assumption, inference and configuration change, `precision` included,
 *   with the facts-hidden bit and the key of an active value shield);
 * - the current scope is the same scope object at the same depth of the
 *   context stack (entering an existing scope advances no version);
 * - no shadowed-parameter frame is active (the cache is not used then);
 * - the LaTeX syntax is the same instance with the same dictionary
 *   (`addEntries()` changes the dictionary of the instance in place, and
 *   gives `dictionary` a new array to say so);
 * - the LaTeX options hold the same values, an array option compared by its
 *   elements (the options object and its arrays can be changed in place).
 *
 * An expression that contains a boxed object is not stored: a field of an
 * object can change without any version advancing. A `WeakMap`, so that a
 * box carries no extra field and a dropped box drops its string.
 */
const latexStrings = new WeakMap<
  object,
  {
    latex: string;
    generation: number;
    scope: object;
    depth: number;
    syntax: object;
    dictionary: unknown;
    options: object;
    optionValues: Record<string, unknown>;
  }
>();

/** Whether `v` is a plain object (an object literal), such as the
 * `{ fractional: 2 }` value of the `digits` option. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A copy of the LaTeX options for `sameOptionValues()`. An array value and
 * a plain-object value (`digits: { fractional: 2 }`) are copied one level
 * deep, so that a later change made in place (`digits.fractional = 3`) is
 * seen as a change. */
function snapshotOptionValues(
  options: Record<string, unknown>
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(options)) {
    const v = options[key];
    values[key] = Array.isArray(v) ? [...v] : isPlainObject(v) ? { ...v } : v;
  }
  return values;
}

/** Whether the LaTeX options `options` hold the values `values` (a
 * snapshot from `snapshotOptionValues()`): the same keys, each with the same
 * value, with an array of the same elements, or with a plain object of the
 * same keys and field values. */
function sameOptionValues(
  options: Record<string, unknown>,
  values: Record<string, unknown>
): boolean {
  const keys = Object.keys(options);
  if (keys.length !== Object.keys(values).length) return false;
  for (const key of keys) {
    const a = options[key];
    const b = values[key];
    if (a === b) continue;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length || a.some((x, k) => x !== b[k])) return false;
      continue;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
      const aKeys = Object.keys(a);
      if (
        aKeys.length !== Object.keys(b).length ||
        aKeys.some((k) => a[k] !== b[k])
      )
        return false;
      continue;
    }
    return false;
  }
  return true;
}

/**
 * The `repeatingDecimal` option of the MathJSON that the `latex` getter and
 * `toLatex()` give to the LaTeX serializer.
 *
 * In MathJSON, a number string with a repetend in parentheses (`"0.(3)"`) is
 * an exact rational, and the LaTeX serializer writes it with an overline
 * (`0.\overline{3}`), which parses back as an exact rational. A boxed exact
 * rational serializes as `["Rational", 1, 3]`, never as such a string: the
 * string comes only from the digits of a float, when the MathJSON serializer
 * finds a repeating pattern in them. So the pattern search of the MathJSON
 * serializer is on only when the LaTeX `repeatingDecimal` style asks for a
 * repetend mark on a float (`'vinculum'`, `'dots'`, `'parentheses'`,
 * `'arc'`). With `'auto'` (the default) or `'none'`, a float keeps its
 * digits, and a LaTeX round trip keeps it a float.
 */
function jsonRepeatingDecimal(
  ce: ComputeEngine,
  options?: Record<string, any>
): boolean {
  const style =
    options?.repeatingDecimal ?? ce.latexOptions.repeatingDecimal ?? 'auto';
  return style !== 'auto' && style !== 'none';
}

/** Return true if at least one side contains an operator where expansion could
 *  produce a structurally different result.  Uses `.has()` which recursively
 *  walks the expression tree, so nested cases like `Add(Multiply(a, Add(b,c)), 1)`
 *  are detected. */
function _couldBenefitFromExpand(
  a: _BoxedExpression,
  b: Expression | number | bigint | boolean | string
): boolean {
  if (a.has(EXPANDABLE_OPS)) return true;
  if (typeof b === 'object' && b !== null && 'has' in b)
    return (b as _BoxedExpression).has(EXPANDABLE_OPS);
  return false;
}

/**
 * The preview that `toString()`, the `latex` getter and `toLatex()` (without a
 * `materialization` option) give of a lazy collection: the first 5 and the
 * last 5 elements of a finite indexed collection, with a
 * `ContinuationPlaceholder` between them, or the first 5 elements and a
 * placeholder for any other collection. The `materialization: true` evaluate
 * option is NOT this preview: it asks for every element of a finite
 * collection.
 */
export const DISPLAY_MATERIALIZATION: readonly [number, number] = Object.freeze(
  [5, 5] as const
);

/** Console output uses a prefix, independently of evaluation thresholds. */
export const PRINT_LIMIT = 100;
export const PRINT_MATERIALIZATION: readonly [number, number] = Object.freeze(
  [PRINT_LIMIT, 0] as const
);

export function isDisplayMaterialization(option: unknown): boolean {
  return option === DISPLAY_MATERIALIZATION || option === PRINT_MATERIALIZATION;
}

/**
 * The textual form of `expr`, the text of `toString()`, written by
 * `toAsciiMath` with `options`. A lazy collection shows the preview of
 * `DISPLAY_MATERIALIZATION`. The function never throws: a failure, such as
 * a time limit while a lazy collection is listed, gives the text of the
 * error, and the collection is not listed a second time.
 */
export function textualForm(
  expr: Expression,
  options?: Partial<AsciiMathOptions>,
  printing = false
): string {
  try {
    // If this is a lazy collection, we need to force evaluation.
    // Exception: a symbol always serializes as its name — its spelling must
    // not depend on what the name currently holds (Tycho item 100).
    if (expr.isLazyCollection && !isSymbol(expr)) {
      const materialized = expr.evaluate({
        materialization: printing ? PRINT_MATERIALIZATION : DISPLAY_MATERIALIZATION,
      });
      if (!materialized.isLazyCollection) expr = materialized;
    }

    if (!printing || expr.isLazyCollection) return toAsciiMath(expr, options);

    // Evaluation already attempted to list nested views under one shared
    // budget. Never restart a deferred walk here. A range is a value that
    // the listing deliberately preserves, so it still needs its prefix.
    const item = (x: Expression) =>
      x.isLazyCollection && !isFunction(x, 'Range')
        ? toAsciiMath(x, options)
        : textualForm(x, options, true);
    if (isFunction(expr, 'List') && expr.nops > PRINT_LIMIT) {
      const shown: string[] = [];
      for (let i = 0; i < PRINT_LIMIT; i++)
        shown.push(item(expr._numericStore ? expr.at(i + 1)! : expr.ops[i]));
      return '[' + shown.join(',') + ',...]';
    }
    return toAsciiMath(expr, options, 0, item);
  } catch (e) {
    // Because `toString()` can be called by the debugger, we want to
    // be extra robust.
    if (e instanceof CancellationError) {
      const msg = e.message ?? '<canceled>';
      return e.cause ? `${msg}: ${e.cause}` : `${msg}`;
    }
    if (e instanceof Error && e.message) return e.message;
    return '<error>';
  }
}

/**
 * _BoxedExpression
 *
 * @internal
 */

export abstract class _BoxedExpression implements Expression {
  readonly _kind: string = 'expression';

  /** Only a number literal carries a handler-visible literal type
   * (`BoxedNumber` overrides this); see the `Expression` interface doc. */
  get _literalType(): Type | undefined {
    return undefined;
  }

  abstract readonly hash: number;
  abstract readonly digest: string;
  abstract readonly json: MathJsonExpression;
  abstract isCanonical: boolean;

  abstract match(
    pattern: string | ExpressionInput,
    options?: PatternMatchOptions
  ): BoxedSubstitution | null;

  // The fields that reach the engine, a scope, a definition or an environment
  // are `#private`, behind an accessor: `util.inspect` with
  // `customInspect: false`, which `node:assert` uses to write the message of
  // a failed comparison, and a deep comparison walk only the own enumerable
  // properties, and from the engine they walked the whole engine
  // (`expression-inspect-size.test.ts`).
  readonly #engine: ComputeEngine;

  get engine(): ComputeEngine {
    return this.#engine;
  }

  /** Verbatim LaTeX, obtained from a source, i.e. from parsing,
   *  not generated synthetically
   */
  readonly verbatimLatex?: string;
  readonly sourceOffsets?: [start: number, end: number];

  /**
   * Opt-in parse-time diagnostics, attached by `ce.parse(…, {
   * diagnostics: true })` to the top-level result only. `undefined` otherwise.
   * See {@link ParseDiagnostic}.
   */
  parseDiagnostics?: ReadonlyArray<ParseDiagnostic>;

  /**
   * @internal
   * Return an instance safe to annotate with top-level parse metadata
   * (`parseDiagnostics`) without mutating a shared/interned expression.
   *
   * Function expressions are always freshly constructed, so the base
   * implementation returns `this`. Interned leaf literals (small integers,
   * cached constants) override this to return a fresh copy so that tagging the
   * result of `ce.parse('4', { diagnostics: true })` never pollutes the shared
   * `4` returned elsewhere.
   */
  _unshared(): _BoxedExpression {
    return this;
  }

  /** The binding environment captured by a parse with external symbol facts.
   * Rebuilding a function must retain its head's signature as well as the
   * bindings of its operands. Raw nodes remain unbound until rebuilt. */
  #parseScope: Scope | undefined = undefined;

  get _parseScope(): Scope | undefined {
    return this.#parseScope;
  }
  set _parseScope(scope: Scope | undefined) {
    this.#parseScope = scope;
  }

  /** Retain bindings on function nodes and unbound descendants. Canonical
   * leaves already carry their bindings and can be shared or interned. */
  _retainParseScope(scope: Scope): void {
    const pending: [Expression, Scope][] = [[this, scope]];
    const seen = new Set<Expression>();
    while (pending.length) {
      const [expr, inherited] = pending.pop()!;
      if (seen.has(expr)) continue;
      seen.add(expr);
      if (!isFunction(expr) && expr.isCanonical) continue;
      const node = expr as _BoxedExpression;
      const captured = node._parseScope ?? inherited;
      node._parseScope = captured;
      if (isFunction(expr)) {
        // A canonical binder's children were bound in its own scope. Keep
        // that scope when an operand is extracted and rebuilt on its own.
        const childScope = expr.localScope ?? captured;
        for (const op of expr.ops) pending.push([op, childScope]);
      }
    }
  }

  /** Rebuild with the expression's retained bindings, and with the constants
   * recorded for a held operand (`held-constants.ts`). @internal */
  _withParseScope(rebuild: () => Expression): Expression {
    const f = (): Expression => withHeldConstants(this, rebuild);
    const captured = this._parseScope;
    if (!captured) return f();
    // A binder created while rebuilding this expression must retain its own
    // local bindings above the captured environment.
    for (
      let scope: Scope | null = this.engine.context.lexicalScope;
      scope;
      scope = scope.parent
    )
      if (scope === captured) {
        const result = f();
        (result as _BoxedExpression)._retainParseScope(
          this.engine.context.lexicalScope
        );
        return result;
      }
    const result = this.engine._inScope(captured, f);
    (result as _BoxedExpression)._retainParseScope(captured);
    return result;
  }

  constructor(ce: ComputeEngine, metadata?: Metadata) {
    this.#engine = ce;
    if (metadata?.latex !== undefined) this.verbatimLatex = metadata.latex;
    if (metadata?.sourceOffsets !== undefined)
      this.sourceOffsets = metadata.sourceOffsets;
  }

  /**
   *
   * `Object.valueOf()`: return a JavaScript primitive value for the expression
   *
   * Primitive values are: boolean, number, bigint, string, null, undefined
   *
   */
  valueOf(): number | number[] | number[][] | number[][][] | string | boolean {
    try {
      if (isLibraryConstant(this, 'True')) return true;
      if (isLibraryConstant(this, 'False')) return false;
      if (isLibraryConstant(this, 'NaN')) return NaN;
      if (isLibraryConstant(this, 'PositiveInfinity')) return Infinity;
      if (isLibraryConstant(this, 'NegativeInfinity')) return -Infinity;
      if (isLibraryConstant(this, 'ComplexInfinity')) return '~oo';
      if (this.isInfinity) {
        // Project only a *proven* direction. For an infinity, non-negative
        // implies `+∞` and non-positive implies `-∞` (an infinity cannot be
        // zero, and either predicate implies the value is real).
        if (this.isPositive === true) return Infinity;
        if (this.isNegative === true) return -Infinity;
        if (this.isNonNegative === true) return Infinity;
        if (this.isNonPositive === true) return -Infinity;
        // `~oo` only when the value is provably non-real. Otherwise fall
        // through: a direction-unproven real infinity is not complex infinity.
        if (this.isExtendedReal === false) return '~oo'; // ComplexInfinity
      }
      if (typeof this.string === 'string') return this.string;
      if (typeof this.symbol === 'string')
        return this.value?.valueOf() ?? this.symbol;

      // Numeric values are handled in the BoxedNumber class

      return toAsciiMath(this);
    } catch (e) {
      // Because `valueOf()` can be called by the debugger, we want to
      // be extra robust.
      if (e instanceof CancellationError) {
        const msg = e.message ?? '<canceled>';
        return e.cause ? `${msg}: ${e.cause}` : `${msg}`;
      }
      if (e instanceof Error && e.message) return e.message;
      return '<error>';
    }
  }

  [Symbol.toPrimitive](
    hint: 'number' | 'string' | 'default'
  ): number | string | null {
    if (hint === 'number') {
      const v = this.valueOf();
      return typeof v === 'number' ? v : null;
    }
    return this.toString();
  }

  /** Object.toString() */
  toString(): string {
    return textualForm(this);
  }

  /**
   * Return a LaTeX representation of this expression.
   *
   * This is a convenience getter that delegates to the standalone
   * `serialize()` function from the `latex-syntax` module.
   *
   * Uses `toMathJson()` (not `.json`) so that the serialized form
   * reflects the canonical/simplified structure, matching the behavior
   * of the engine-based serializer.
   *
   * Numbers are written with the engine-wide `ce.latexOptions.digits`. When
   * it is not set, they are rounded to `ce.precision` significant digits
   * (`digits: 'auto'`), so that noise digits from precision-bounded
   * operations are not displayed.
   */
  get latex(): string {
    // Materialize lazy collections before serializing.
    // Exception: `Comprehension` has a faithful serializer that round-trips
    // (`body \operatorname{for} x = domain`). Materializing it would replace
    // it with an elided preview List (e.g. `[1, 4, …, 62500]`) that re-parses
    // to a corrupt finite List, so serialize it directly instead.
    // Exception: a symbol always serializes as its name — its spelling must
    // not depend on what the name currently holds (Tycho item 100).
    if (
      this.isLazyCollection &&
      this.symbol === undefined &&
      !LATEX_FAITHFUL_LAZY_HEADS.has(this.operator)
    ) {
      // Materialization EVALUATES, and evaluation can fail on an expression
      // that is nonetheless perfectly printable — a comprehension over an
      // unresolvable binding raises "Condition must evaluate to True or
      // False" from its `Which`, and that would otherwise escape a *formatting*
      // call (Tycho item 168). An unresolvable binding is not a formatting
      // error, so fall through to the symbolic spelling instead: it is exactly
      // what the same expression prints with nothing bound. Callers who want
      // the un-materialized form by contract rather than by fallback should
      // pass `toLatex({ materialization: false })`, which never evaluates.
      // A CancellationError is deliberately NOT swallowed: deadlines are
      // installed only by an enclosing `ce.withTimeLimit()` span, and a caller
      // who set a budget must see it expire rather than get a silently
      // degraded spelling.
      try {
        const materialized = this.evaluate({
          materialization: DISPLAY_MATERIALIZATION,
        });
        if (!materialized.isLazyCollection) return materialized.latex;
      } catch (e) {
        if (e instanceof CancellationError) throw e;
      }
    }
    const ce = this.engine;
    const syntax = ce._requireLatexSyntax();
    const options = ce.latexOptions as Record<string, unknown>;
    const useCache = !ce._hasShadowedParameterFrame();
    const generation = ce._cacheGeneration();
    const scope = ce.context.lexicalScope;
    const depth = ce._evalContextStack.length;
    const cached = useCache ? latexStrings.get(this) : undefined;
    if (
      cached !== undefined &&
      cached.generation === generation &&
      cached.scope === scope &&
      cached.depth === depth &&
      cached.syntax === syntax &&
      cached.dictionary === syntax.dictionary &&
      cached.options === options &&
      sameOptionValues(options, cached.optionValues)
    )
      return cached.latex;
    // The engine-wide `ce.latexOptions.digits` chooses the number of digits;
    // without it, numbers are rounded to the engine precision. The cache
    // check above compares the values of `ce.latexOptions`, so a change of
    // this setting is not served from the cache.
    // A long array is written as its type and count, and no cell of it is
    // read (`displayReferenceJson()`, spec section 8).
    const jsonOptions: DisplayJsonSerializationOptions = {
      prettify: true,
      digits: (options.digits as JsonSerializationOptions['digits']) ?? 'auto',
      repeatingDecimal: jsonRepeatingDecimal(ce),
      _referenceJson: displayReferenceJson,
      _display: true,
    };
    const json = this.toMathJson(jsonOptions);
    let hasHostFact = false;
    const latex = syntax.serialize(
      json,
      latexSerializeOptions(ce, undefined, this, jsonOptions, () => {
        hasHostFact = true;
      })
    );
    // The serialization can itself declare or infer, which advances the
    // generation: the string is then not stored, and the next read
    // serializes again. The same holds for a string that depends on an
    // answer of the host's `resolveSymbol` handler, which can change.
    if (
      useCache &&
      !hasHostFact &&
      ce._cacheGeneration() === generation &&
      !containsObject(this)
    )
      latexStrings.set(this, {
        latex,
        generation,
        scope,
        depth,
        syntax,
        dictionary: syntax.dictionary,
        options,
        optionValues: snapshotOptionValues(options),
      });
    return latex;
  }

  /**
   * Return a LaTeX representation of this expression with custom
   * serialization options.
   *
   * This delegates to `LatexSyntax.serialize()` with the provided options.
   * Uses `toMathJson()` to get the canonical/simplified form.
   *
   * Numeric values are rounded to `ce.precision` significant digits
   * (via `digits: 'auto'`) unless `options.digits` says otherwise.
   *
   * If `options.verbatim` is `true` and `verbatimLatex` is set on this
   * expression (i.e. it was parsed with `preserveLatex: true`), return
   * the verbatim source instead of re-serializing. Falls through to
   * re-serialization if no verbatim is available.
   */
  toLatex(options?: Record<string, any>): string {
    if (options?.verbatim === true && this.verbatimLatex !== undefined)
      return this.verbatimLatex;

    // Materialize lazy collections before serializing.
    // Exception: heads with a faithful round-trip serializer (see the `latex`
    // getter above) stay in operator form BY DEFAULT — but an explicitly
    // supplied `materialization` option (documented: `true` materializes all
    // elements, a number bounds the preview) takes precedence over the
    // faithful-head exemption.
    // A symbol always serializes as its name — its spelling must not depend
    // on what the name currently holds (Tycho item 100).
    // `materialization: false` is the by-contract opt-out: the expression is
    // serialized as it stands and NOTHING is evaluated. It used to reach the
    // `evaluate()` call below with the flag set to `false`, which skips the
    // materialization step but still evaluates the operands — for
    // `Join(p)` with `p` bound to an unevaluated chain `m(m(m(p_0)))`, that
    // evaluated the whole chain to print the 18-character `\mathrm{Join}(p)`
    // (Tycho item 247: seconds, then minutes, per serialization).
    const explicitMaterialization = options?.materialization !== undefined;
    if (
      options?.materialization !== false &&
      this.isLazyCollection &&
      this.symbol === undefined &&
      (explicitMaterialization || !LATEX_FAITHFUL_LAZY_HEADS.has(this.operator))
    ) {
      // See the `latex` getter: materialization evaluates, and a printable
      // expression whose evaluation fails must still print (Tycho item 168).
      // A CancellationError still propagates.
      try {
        const materialized = this.evaluate({
          materialization: options?.materialization ?? DISPLAY_MATERIALIZATION,
        });
        if (!materialized.isLazyCollection)
          return materialized.toLatex(options);
      } catch (e) {
        if (e instanceof CancellationError) throw e;
      }
    }

    // Round numbers when they are serialized to MathJSON, where `'auto'` can
    // read the engine precision. The LaTeX serializer receives the same
    // `digits` and rounds a float again, which gives the same digits. The
    // per-call `digits` wins, then the engine-wide `ce.latexOptions.digits`,
    // then `'auto'` (round to the engine precision).
    const jsonOptions: DisplayJsonSerializationOptions = {
      prettify: options?.prettify ?? true,
      digits: options?.digits ?? this.engine.latexOptions.digits ?? 'auto',
      repeatingDecimal: jsonRepeatingDecimal(this.engine, options),
      _referenceJson: displayReferenceJson,
      _display: true,
    };
    const json = this.toMathJson(jsonOptions);

    const syntax = this.engine._requireLatexSyntax();
    return syntax.serialize(
      json,
      latexSerializeOptions(this.engine, options, this, jsonOptions)
    );
  }

  /** Called by `JSON.stringify()` when serializing to json.
   *
   * Note: this is a standard method of JavaScript objects.
   *
   * Returns the full raw value with no precision rounding, identical to
   * `.json`. This preserves data fidelity for lossless round-tripping.
   * For precision-rounded MathJSON, use `toMathJson({ digits: 'auto' })`.
   */
  toJSON(): MathJsonExpression {
    return this.json;
  }

  /**
   * Serialize to MathJSON with configurable options.
   *
   * The `digits` option controls how many digits are emitted for a number
   * (see `DisplayDigits`):
   * - `'max'` (default): all available digits, no rounding
   * - `'auto'`: round to `ce.precision` significant digits
   * - `{ significant: n }`: round to `n` significant digits
   * - `{ fractional: n }`: exactly `n` digits after the decimal point
   *
   * A float keeps its digits by default. With `repeatingDecimal: true`, the
   * repeating digits of a float are written as a repetend (`"0.(3)"`), which
   * `ce.box()` reads back as an exact rational.
   */
  toMathJson(
    options?: Readonly<Partial<JsonSerializationOptions>>
  ): MathJsonExpression {
    const defaultOptions: JsonSerializationOptions = {
      exclude: [],
      shorthands: ['function', 'symbol', 'string', 'number', 'dictionary'],
      metadata: [],
      digits: 'max',
      repeatingDecimal: false,
      prettify: true,
    };

    if (options) {
      if (
        (typeof options.shorthands === 'string' &&
          options.shorthands === 'all') ||
        options.shorthands?.includes('all')
      ) {
        defaultOptions.shorthands = [
          'function',
          'symbol',
          'string',
          'number',
          'dictionary',
        ];
      } else if (Array.isArray(options.shorthands)) {
        defaultOptions.shorthands = options.shorthands;
      }
      if (
        (typeof options.metadata === 'string' && options.metadata === 'all') ||
        options.metadata?.includes('all')
      ) {
        defaultOptions.metadata = ['latex', 'wikidata', 'sourceOffsets'];
      } else if (Array.isArray(options.metadata)) {
        defaultOptions.metadata = options.metadata;
      }
      if (options.digits !== undefined) defaultOptions.digits = options.digits;
    }
    const opts: JsonSerializationOptions = {
      ...defaultOptions,
      ...options,
      digits: defaultOptions.digits,
      shorthands: defaultOptions.shorthands,
      metadata: defaultOptions.metadata,
    };
    // The public `objects` function is asked at each object and array, by
    // the internal hook of the walk: it first, then the display rule of a
    // caller that passes one (`.latex`). When both are present, an
    // expression that `objects` returns for a value wins.
    const objects = options?.objects;
    if (objects !== undefined) {
      const display = (options as DisplayJsonSerializationOptions)
        ._referenceJson;
      (opts as DisplayJsonSerializationOptions)._referenceJson =
        display === undefined
          ? objects
          : (value) => objects(value) ?? display(value);
    }

    return _serializeJson(this.engine, this, opts);
  }

  print(): void {
    // Make sure the console.log is not removed by minification
    const log = console['info'];
    log?.(this.toString());
  }

  get isStructural(): boolean {
    return true;
  }

  get canonical(): Expression {
    return this;
  }

  get structural(): Expression {
    return this;
  }

  get isValid(): boolean {
    return true;
  }

  /** Derived from the effect channel below, so the two views of the same
   * question cannot contradict each other: purity is "this expression fires
   * nothing when evaluated", i.e. an empty computed effect set. Producing an
   * effectful function is not invoking it, which is exactly what the `effects`
   * default encodes. Every concrete subclass overrides this today; the
   * derivation is what keeps a future one honest. */
  get isPure(): boolean {
    return this.effects === undefined;
  }

  /** The default answer for everything that is not an application: evaluating
   * a number, a string or a symbol merely PRODUCES a value, and producing a
   * value fires nothing — even when the value is an effectful function
   * (`docs/EFFECTS-MODEL.md`, worked example 4: the latent set lives on the
   * arrow, reachable as `.type.effects`). `BoxedFunction` overrides this with
   * the projection rule, and `BoxedDictionary` with the union of the effects
   * of its values, which its evaluation evaluates. */
  get effects(): ReadonlyArray<EffectLabel> | 'any' | undefined {
    return undefined;
  }

  get isConstant(): boolean {
    return true;
  }

  get isNumberLiteral(): boolean {
    return false;
  }

  get numericValue(): number | NumericValue | undefined {
    return undefined;
  }

  toNumericValue(): [NumericValue, Expression] {
    return [this.engine._numericValue(1), this];
  }

  get isEven(): boolean | undefined {
    return undefined;
  }

  get isOdd(): boolean | undefined {
    return undefined;
  }

  get re(): number {
    return NaN;
  }

  get im(): number {
    return NaN;
  }

  get bignumRe(): BigDecimal | undefined {
    return undefined;
  }

  get bignumIm(): BigDecimal | undefined {
    return undefined;
  }

  get sgn(): Sign | undefined {
    return undefined;
  }

  // x > 0
  get isPositive(): boolean | undefined {
    return undefined;
  }

  // x >= 0
  get isNonNegative(): boolean | undefined {
    return undefined;
  }

  // x < 0
  get isNegative(): boolean | undefined {
    return undefined;
  }

  // x <= 0
  get isNonPositive(): boolean | undefined {
    return undefined;
  }

  //
  // Algebraic operations
  //
  neg(): Expression {
    return this.engine.NaN;
  }

  inv(): Expression {
    return this.engine.NaN;
  }

  abs(): Expression {
    return this.engine.NaN;
  }

  add(_rhs: number | Expression): Expression {
    return this.engine.NaN;
  }

  sub(rhs: Expression): Expression {
    return this.add(rhs.neg());
  }

  mul(_rhs: NumericValue | number | Expression): Expression {
    return this.engine.NaN;
  }

  div(_rhs: number | Expression): Expression {
    return this.engine.NaN;
  }

  pow(_exp: number | Expression): Expression {
    return this.engine.NaN;
  }

  root(_exp: number | Expression): Expression {
    return this.engine.NaN;
  }

  sqrt(): Expression {
    return this.engine.NaN;
  }

  ln(_base?: number | Expression): Expression {
    return this.engine.NaN;
  }

  get numerator(): Expression {
    return this;
  }

  get denominator(): Expression {
    return this.engine.One;
  }

  get numeratorDenominator(): [Expression, Expression] {
    return [this, this.engine.One];
  }

  toRational(): [number, number] | null {
    return null;
  }

  factors(): ReadonlyArray<Expression> {
    return [this];
  }

  polynomialCoefficients(
    variable?: string | string[]
  ): ReadonlyArray<Expression> | undefined {
    let vars: string[];

    if (variable === undefined) {
      const unknowns = this.unknowns;
      if (unknowns.length !== 1) return undefined;
      vars = [unknowns[0]];
    } else if (typeof variable === 'string') {
      vars = [variable];
    } else {
      if (variable.length === 0) return undefined;
      vars = variable;
    }

    // Validate polynomial in all variables
    for (const v of vars) {
      if (_getPolynomialDegree(this, v) < 0) return undefined;
    }

    // Decompose by the first variable
    const coeffs = _getPolynomialCoefficients(this, vars[0]);
    if (coeffs === null) return undefined;
    return coeffs.reverse();
  }

  polynomialRoots(variable?: string): ReadonlyArray<Expression> | undefined {
    if (variable === undefined) {
      const unknowns = this.unknowns;
      if (unknowns.length !== 1) return undefined;
      variable = unknowns[0];
    }

    // Check it's a polynomial first
    if (_getPolynomialDegree(this, variable) < 0) return undefined;

    return _findUnivariateRoots(this, variable);
  }

  is(
    other: Expression | number | bigint | boolean | string,
    tolerance?: number
  ): boolean {
    // Fast path: exact structural/value check
    if (this.isSame(other)) return true;

    // A value of a value kind: `Equal` decides when the kind type declares
    // `compare`, `isSame` otherwise (`kindIs()`). The `compare` hook gets the
    // tolerance (`ArithmeticContext.tolerance`): the `tolerance` argument,
    // else `engine.tolerance`, since `.is()` compares within a tolerance.
    const kindTolerance = tolerance ?? this.engine.tolerance;
    const kindAnswer = kindIs(this, other, kindTolerance);
    if (kindAnswer !== undefined) return kindAnswer;

    // Try expansion — catches equivalences like (x+1)^2 vs x^2+2x+1
    // even when the expression has free variables (where the numeric
    // fallback below would bail out).
    //
    // Only expand when at least one side contains Multiply, Power, or
    // Negate — those are the only operators where expansion can produce
    // a structurally different result. This avoids needlessly
    // reconstructing Add trees (expand recurses into Add operands).
    if (_expandForIs && _couldBenefitFromExpand(this, other)) {
      const expandedThis = _expandForIs(this);
      if (expandedThis !== this && expandedThis.isSame(other)) return true;
      if (other instanceof _BoxedExpression) {
        const expandedOther = _expandForIs(other);
        if (expandedThis.isSame(expandedOther)) return true;
      }
    }

    // Follow the *other* side's symbol binding, mirroring `BoxedSymbol.is`.
    // Without this, `.is()` is asymmetric for expression-valued bindings:
    // with `g := x²+1`, `g.is(x²+1)` is `true` (BoxedSymbol.is follows `g`'s
    // value) but `(x²+1).is(g)` would bail at the free-variable check below.
    // Recursing on `other.value` restores the documented symmetry.
    if (other instanceof _BoxedExpression && isSymbol(other)) {
      const otherVal = other.value;
      if (otherVal && otherVal !== (other as unknown))
        return this.is(otherVal, tolerance);
    }

    // A value of a kind whose kind type declares `compare` (a quantity),
    // compared with an expression that is not a value as written (`π`,
    // `0.05 + 0.01`, a symbol whose value is `0.06`): the expression is
    // evaluated, and the pair is compared by the kinds as `isEqual()`
    // compares it (`kindIs()`). The unit symbols of a quantity are free
    // variables, so the numeric check below would answer `false`: `180 deg`
    // is `π`, and `6 percent` is `0.05 + 0.01`, in both directions. The
    // tolerance applies, as for `kindIs()` above.
    if (
      other instanceof _BoxedExpression &&
      (isComparableKindValue(this) || isComparableKindValue(other))
    ) {
      const kindAnswer = kindEqual(this.evaluate(), other.evaluate(), {
        tolerance: kindTolerance,
      });
      if (kindAnswer === true || kindAnswer === false) return kindAnswer;
    }

    // Numeric fallback only when there are no free variables
    if (this.freeVariables.length > 0) return false;

    // Only attempt numeric comparison for numeric arguments
    if (typeof other === 'number' || typeof other === 'bigint') {
      const n = this.N();
      if (n === this) return false; // .N() returned self — can't evaluate
      if (!isNumber(n)) return false;
      const tol = tolerance ?? this.engine.tolerance;
      const nRe = n.re;
      const nIm = n.im;
      if (typeof other === 'number') {
        if (Number.isNaN(other)) return Number.isNaN(nRe);
        if (!Number.isFinite(other)) return nRe === other; // ±Infinity exact
        return Math.abs(nRe - other) <= tol && Math.abs(nIm) <= tol;
      }
      // bigint
      return Math.abs(nRe - Number(other)) <= tol && Math.abs(nIm) <= tol;
    }

    // Expression argument: evaluate both sides
    if (other instanceof _BoxedExpression) {
      if (other.freeVariables.length > 0) return false;
      const nThis = this.N();
      const nOther = other.N();
      // A kind value that only the evaluation made: `ResidueClass(1, 5) + 1`
      // is `ResidueClass(2, 5)`, `GF8(1) + GF8(2)` is `GF8(3)`. The
      // tolerance applies, as for `kindIs()` above.
      const evaluatedKindAnswer = kindIs(nThis, nOther, kindTolerance);
      if (evaluatedKindAnswer !== undefined) return evaluatedKindAnswer;
      if (!isNumber(nThis) || !isNumber(nOther)) return false;
      const tol = tolerance ?? this.engine.tolerance;
      return (
        Math.abs(nThis.re - nOther.re) <= tol &&
        Math.abs(nThis.im - nOther.im) <= tol
      );
    }

    return false;
  }

  isSame(other: Expression | number | bigint | boolean | string): boolean {
    if (typeof other === 'number' || typeof other === 'bigint') return false;
    if (other === null || other === undefined) return false;
    if (typeof other === 'boolean') {
      const val = this.value;
      if (other === true) return isSymbol(val, 'True');
      if (other === false) return isSymbol(val, 'False');
      return false;
    }
    if (typeof other === 'string') {
      const val = this.value;
      // A CHARACTER answers this too: its content is text, and the string/
      // character bridge in `same()` makes the two kinds equal values whenever
      // their content matches, so the primitive overload must not disagree.
      return isString(val) || isCharacter(val) ? val.string === other : false;
    }
    return same(this, other);
  }

  isEqual(other: number | Expression): boolean | undefined {
    // An operation runs in an operation environment of its own (rule 8 of
    // `docs/plans/2026-11-09-binding-units-slice-1-spec.md`, see
    // `ce._opensOperation()`).
    if (this.engine._opensOperation(false))
      return this.engine._withOperation(
        typeof other === 'number' ? this : [this, other],
        () => this.isEqual(other)
      );
    const equal = eq(this, other);
    if (equal !== undefined) return equal;
    // `eq()` reads no bounds. Two assumptions (`b ≥ 0` and `b ≤ 0`) that
    // bound a symbol from both sides at the same number pin it (CE-104).
    // Only a symbol is read: the comparison methods have no meaning for a
    // relation such as `x < 5`. The symbol can be either operand, so that
    // `a.isEqual(b)` and `b.isEqual(a)` agree.
    if (
      this.symbol !== undefined &&
      this.isGreaterEqual(other) === true &&
      this.isLessEqual(other) === true
    )
      return true;
    if (
      typeof other !== 'number' &&
      isSymbol(other) &&
      other.isGreaterEqual(this) === true &&
      other.isLessEqual(this) === true
    )
      return true;
    return undefined;
  }

  isIdenticallyEqual(other: number | Expression): boolean | undefined {
    return eqIdentical(this, other);
  }

  checkIdentity(other: number | Expression): IdentityCheck {
    return checkIdentity(this, other);
  }

  // `cmp()` may return a weak/indeterminate relation (`'<='` or `'>='`, e.g.
  // from an assumption like `x >= 3`). A strict or opposite predicate that the
  // weak relation does not resolve must return `undefined`, not a definitive
  // `false` — these predicates feed sign inference throughout the engine.
  isLess(other: number | Expression): boolean | undefined {
    const c = cmp(this, other);
    if (c === '<') return true;
    if (c === '>' || c === '>=' || c === '=') return false;
    return undefined; // '<=' or undefined: strictness unknown
  }

  isLessEqual(other: number | Expression): boolean | undefined {
    const c = cmp(this, other);
    if (c === '<' || c === '<=' || c === '=') return true;
    if (c === '>') return false;
    return undefined; // '>=' or undefined
  }

  isGreater(other: number | Expression): boolean | undefined {
    const c = cmp(this, other);
    if (c === '>') return true;
    if (c === '<' || c === '<=' || c === '=') return false;
    return undefined; // '>=' or undefined: strictness unknown
  }

  isGreaterEqual(other: number | Expression): boolean | undefined {
    const c = cmp(this, other);
    if (c === '>' || c === '>=' || c === '=') return true;
    if (c === '<') return false;
    return undefined; // '<=' or undefined
  }

  get symbol(): string | undefined {
    return undefined;
  }

  get tensor(): Tensor<TensorDataType> | undefined {
    return undefined;
  }

  get string(): string | undefined {
    return undefined;
  }

  getSubexpressions(operator: MathJsonSymbol): ReadonlyArray<Expression> {
    return getSubexpressions(this, operator);
  }

  get subexpressions(): ReadonlyArray<Expression> {
    return this.getSubexpressions('');
  }

  get symbols(): ReadonlyArray<string> {
    const set = new Set<string>();
    getSymbols(this, set);
    return Array.from(set).sort();
  }

  get unknowns(): ReadonlyArray<string> {
    const set = new Set<string>();
    getUnknowns(this, set);
    return Array.from(set).sort();
  }

  get freeVariables(): ReadonlyArray<string> {
    return this.unknowns;
  }

  get defines(): ReadonlyArray<string> {
    const set = new Set<string>();
    getDefines(this, set);
    return Array.from(set).sort();
  }

  get referencedFunctions(): ReadonlyArray<string> {
    const set = new Set<string>();
    getReferencedFunctions(this, set);
    return Array.from(set).sort();
  }

  get references(): ReadonlyArray<string> {
    const set = new Set<string>();
    getReferences(this, set, set, new Map(), 'references');
    for (const name of definitionOnlyNames(this)) set.delete(name);
    return Array.from(set).sort();
  }

  get _referencesWithConstants(): ReadonlyArray<string> {
    const set = new Set<string>();
    getReferences(this, set, set, memoWithConstants(), 'references');
    for (const name of definitionOnlyNames(this)) set.delete(name);
    return Array.from(set).sort();
  }

  get errors(): ReadonlyArray<Expression> {
    return this.getSubexpressions('Error');
  }

  get isFunctionExpression(): boolean {
    return false;
  }

  // Only return non-undefined for functions
  get ops(): ReadonlyArray<Expression> | undefined {
    return undefined;
  }

  get isScoped(): boolean {
    return false;
  }
  get localScope(): Scope | undefined {
    return undefined;
  }

  abstract readonly operator: string;

  get nops(): SmallInteger {
    return 0;
  }

  get op1(): Expression {
    return this.engine.Nothing;
  }

  get op2(): Expression {
    return this.engine.Nothing;
  }

  get op3(): Expression {
    return this.engine.Nothing;
  }

  get isNaN(): boolean | undefined {
    return undefined;
  }

  get isInfinity(): boolean | undefined {
    return undefined;
  }

  // Not +- Infinity, not NaN
  get isFinite(): boolean | undefined {
    return undefined;
  }

  get shape(): number[] {
    return [];
  }

  get rank(): number {
    return 0;
  }

  subs(
    _sub: Substitution,
    options?: { canonical?: CanonicalOptions }
  ): Expression {
    return options?.canonical === true ? this.canonical : this;
  }

  map(
    fn: (x: Expression) => Expression,
    options?: { canonical: CanonicalOptions; recursive?: boolean }
  ): Expression {
    return this._withParseScope(() => this._mapInParseScope(fn, options));
  }

  private _mapInParseScope(
    fn: (x: Expression) => Expression,
    options?: { canonical: CanonicalOptions; recursive?: boolean }
  ): Expression {
    if (!this.ops) return fn(this);
    // No explicit form request: preserve the receiver's form — canonical
    // stays canonical, structural stays structural, raw stays raw (the same
    // contract as `subs()`; a structural receiver used to fall into the raw
    // arm and come back unbound).
    const structuralForm =
      options?.canonical === undefined &&
      !this.isCanonical &&
      this.isStructural;
    const canonical = options?.canonical ?? this.isCanonical;
    const recursive = options?.recursive ?? true;

    const ops = this.ops.map((x) => (recursive ? x.map(fn, options) : fn(x)));

    // No operand was rewritten and the node is already in the form the
    // rebuild would produce: hand `this` to `fn` instead of reconstructing
    // (and re-canonicalizing) an identical node. (A `CanonicalForm[]` request
    // is a transformation pipeline, not a plain form, so it always rebuilds.)
    if (
      (canonical === true
        ? this.isCanonical
        : structuralForm ||
          (canonical === false && !this.isCanonical && !this.isStructural)) &&
      ops.every((x, i) => x === this.ops![i])
    )
      return fn(this);

    // Rebuilt onto the node's OWN scope — the same rule `subs()` follows, and
    // for the same reason: a scoped node given a fresh scope is parented at
    // the rewriting site, so a binder nested inside it keeps a `parent`
    // pointing at the original outer scope while this node advertises a
    // different one. The chain from the inner body then no longer reaches the
    // outer binder's index, and an index colliding with a library constant
    // resolves to the CONSTANT (`docs/SCOPING-MODEL.md`, "Rebuilding a scoped
    // node"). `scopeForRebuild` withholds the reuse when `fn` renamed the
    // binding site, which would otherwise declare the new name into the
    // original expression's live scope.
    //
    // A call is rebuilt with the function it was written with, not with the
    // function that its name has in the current scope, as `subs()` does
    // (`withCallableBinding()`). A node that `fn` returns keeps the binding
    // that `fn` gave it.
    const form = structuralForm
      ? 'structural'
      : canonical
        ? 'canonical'
        : 'raw';
    return fn(
      withCallableBinding(this, () =>
        this.engine.function(
          this.operator,
          form === 'canonical' ? operandsForCanonicalRebuild(this, ops) : ops,
          {
            form,
            scope: scopeForRebuild(
              this.localScope,
              this.engine,
              this.operator,
              ops
            ),
          }
        )
      )
    );
  }

  solve(
    _vars?: Iterable<string> | string | Expression | Iterable<Expression>
  ):
    | null
    | ReadonlyArray<Expression>
    | Record<string, Expression>
    | Array<Record<string, Expression>> {
    return null;
  }

  replace(_rules: BoxedRuleSet | Rule | Rule[]): null | Expression {
    return null;
  }

  has(_v: string | string[]): boolean {
    return false;
  }

  get description(): string[] | undefined {
    if (!this.baseDefinition) return undefined;
    if (!this.baseDefinition.description) return undefined;
    if (typeof this.baseDefinition.description === 'string')
      return [this.baseDefinition.description];
    return this.baseDefinition.description;
  }

  get url(): string | undefined {
    return this.baseDefinition?.url ?? undefined;
  }

  get wikidata(): string | undefined {
    return this.baseDefinition?.wikidata ?? undefined;
  }
  // set wikidata(val: string | undefined) {}

  get complexity(): number | undefined {
    return undefined;
  }

  get baseDefinition(): BoxedBaseDefinition | undefined {
    return undefined;
  }

  get valueDefinition(): BoxedValueDefinition | undefined {
    return undefined;
  }

  get operatorDefinition(): BoxedOperatorDefinition | undefined {
    return undefined;
  }

  _infer(
    _t: () => Type,
    _inferenceMode?: 'narrow' | 'widen' | 'replace'
  ): boolean {
    // The thunk is never called: nothing is inferred here, so the caller's
    // type computation is skipped along with the write it would have fed.
    return false; // The inference was ignored if false
  }

  _bind(): void {
    return;
  }

  _reset(): void {
    return;
  }

  get value(): Expression | undefined {
    return undefined;
  }

  set value(_value: unknown) {
    throw new Error(`Can't change the value of \\(${this.toString()}\\)`);
  }

  get constantValue(): number | boolean | string | object | undefined {
    return this.isConstant ? this.value : undefined;
  }

  get type(): BoxedType {
    return BoxedType.unknown;
  }

  set type(_type: Type | TypeString | BoxedType) {
    throw new Error(`Can't change the type of \\(${this.toString()}\\)`);
  }

  get isNumber(): boolean | undefined {
    return undefined;
  }

  get isInteger(): boolean | undefined {
    return undefined;
  }

  get isRational(): boolean | undefined {
    return undefined;
  }

  get isExtendedReal(): boolean | undefined {
    return undefined;
  }

  get isFunction(): boolean | undefined {
    const t = this.type;
    if (t.isUnknown) return undefined;
    return t.matches('function');
  }

  toSignedFunction(): Expression | undefined {
    const op = this.operator;
    if (op === undefined || this.ops === undefined || this.ops.length < 2) {
      return undefined;
    }
    const [lhs, rhs] = this.ops;
    const engine = this.engine;
    switch (op) {
      case 'Equal':
      case 'NotEqual':
      case 'Less':
      case 'LessEqual':
        return engine.function('Subtract', [lhs, rhs]);
      case 'Greater':
      case 'GreaterEqual':
        return engine.function('Subtract', [rhs, lhs]);
      default:
        return undefined;
    }
  }

  getInterval(symbol: string) {
    return extractIntervalBounds(this, symbol);
  }

  simplify(_options?: Partial<SimplifyOptions>): Expression {
    return this;
  }

  // Trivial default for expressions with no simplification machinery
  // (strings, dictionaries). Subclasses with a real trace (functions,
  // symbols, numbers, tensors) override this with `explainExpression()`,
  // which this base class cannot import (it would recreate the
  // abstract-boxed-expression → rules → box circular dependency).
  explain(operation?: ExplainOperation, options?: ExplainOptions): Explanation {
    operation ??= 'simplify';
    if (operation !== 'simplify') {
      throw new Error(
        `\`explain("${operation}")\` is not supported here: use \`"simplify"\`, \`"solve"\`, \`"D"\` or \`"Integrate"\` on a function expression`
      );
    }
    const initial = this.canonical;
    const result = this.simplify(options);
    const steps: ExplainStep[] = [];
    if (!result.isSame(initial)) {
      const { id, description } = labelFor('simplify-terms');
      steps.push({ value: result, id, description });
    }
    return { operation, initial, result, steps };
  }

  evaluate(_options?: Partial<EvaluateOptions>): Expression {
    return this.simplify();
  }

  // The options are forwarded: a leaf (a number, a symbol, a string) has no
  // asynchronous work of its own, but `numericApproximation` and the other
  // options decide WHAT it evaluates to, and dropping them made
  // `[1/3].evaluateAsync({ numericApproximation: true })` keep the rational
  // where the synchronous route floats it.
  //
  // A symbol reads its value through the current scope, which is the top of
  // the engine's evaluation-context stack. Inside a scoped operator (the
  // index of a `Sum`), an asynchronous evaluation keeps its scopes on its
  // own stack (`EvaluateOptions._contextStack`), so that stack is put in
  // place of the engine's stack while the leaf is evaluated.
  //
  // Inside the window of a `N(x, p)` call with more digits than the engine
  // has (`EvaluateOptions._precisionWindow`), the leaf is evaluated at the
  // working precision: a symbol's `N()` computes the value of a constant at
  // that precision.
  evaluateAsync(options?: Partial<EvaluateOptions>): Promise<Expression> {
    const contextStack = options?._contextStack;
    const window = options?._precisionWindow;
    if (contextStack === undefined && window === undefined)
      return Promise.resolve(this.evaluate(options));
    const engine = this.engine;
    return Promise.resolve(
      runWithEvaluationEffects(
        engine,
        options?._effects ?? engine._evaluationEffects ?? engine.effects,
        () => this.evaluate(options),
        contextStack,
        window
      )
    );
  }

  N(): Expression {
    return this.evaluate({ numericApproximation: true });
  }

  get isCollection(): boolean {
    return false;
  }

  /** The elements as machine numbers, for a `List` whose elements all are
   * machine numbers; `undefined` for every other expression. See
   * `BoxedFunction.array`. */
  get array(): readonly number[] | undefined {
    return undefined;
  }

  /** Whether re-boxing the machine value reproduces this expression,
   * exactness included: `true` for a number that is a float, an integer a
   * double holds, `NaN` or an infinity, and for a `List` of such numbers.
   * `false` for every other expression. See `BoxedFunction.isMachineNumeric` and
   * `BoxedNumber.isMachineNumeric`. */
  get isMachineNumeric(): boolean {
    return false;
  }

  get isIndexedCollection(): boolean {
    return false;
  }

  get isLazyCollection(): boolean {
    return false;
  }

  contains(_rhs: Expression): boolean | undefined {
    return undefined;
  }

  subsetOf(_target: Expression, _strict: boolean): boolean | undefined {
    return undefined;
  }

  // Base contract: nothing to walk and no declared size to fall back on.
  // Subclasses that CAN answer from a declaration override this — see
  // `BoxedSymbol.count`. The default deliberately stays `undefined` rather
  // than consulting `this.type`: `BoxedFunction` must NOT answer from its
  // type, because an application's collection type can be an artifact of the
  // vacuous lift rather than a promise, and a base class that answered would
  // make that an easily-missed opt-OUT instead of an explicit opt-in. The
  // shape that a type promises is read by `staticShape`, not here.
  get count(): number | bigint | undefined {
    return undefined;
  }

  // The shape of a collection value (a list, a string, a dictionary) is the
  // answer of its own collection facets. `BoxedSymbol` and `BoxedFunction`
  // add the shape that a declared or static type promises when no value is
  // present to answer.
  get staticShape(): StaticShape | undefined {
    if (!this.isCollection) return undefined;
    return {
      indexed: this.isIndexedCollection,
      count: this.count,
      elementType: collectionElementType(this.type.type),
    };
  }

  // These stay gated on `isCollection`, deliberately: a DECLARED size does not
  // make a valueless collection answer them. Much of the library uses
  // `isFiniteCollection === true` as its sole precondition for "I may walk
  // this now" (`Sort`, `Unique`, `Tally`, `Chunk`, `Partition`,
  // `RandomShuffle`, the statistics helpers via `flattenArguments`), so
  // answering `true` for a symbol whose `each()` yields nothing turns those
  // into definite wrong values — an empty walk baked into `[]`, a
  // `(NaN, NaN, NaN)` quartile tuple, or a crash when `at(i)` returns
  // `undefined`. `count` may answer from the type (it is not a walk gate);
  // these two may not until every such caller also consults
  // `isEnumerableCollection`.
  get isEmptyCollection(): boolean | undefined {
    if (!this.isCollection) return undefined;
    const count = this.count;
    if (count === undefined) return undefined;
    return count === 0;
  }

  get isFiniteCollection(): boolean | undefined {
    if (!this.isCollection) return undefined;
    const count = this.count;
    if (count === undefined) return undefined;
    return isFiniteCount(count);
  }

  // Base contract: a self-contained collection (a dictionary, a string, a
  // tensor) holds its elements, so a walk of it is faithful; anything that is
  // not a collection has nothing to walk. Subclasses whose elements may be
  // out of reach (a valueless symbol, an operator over symbolic bounds)
  // override this.
  get isEnumerableCollection(): boolean | undefined {
    return this.isCollection;
  }

  each(): Generator<Expression> {
    return (function* () {})();
  }

  at(_index: number): Expression | undefined {
    return undefined;
  }

  get(_key: string | Expression): Expression | undefined {
    return undefined;
  }

  indexWhere(predicate: (element: Expression) => boolean): number | undefined {
    // Default for any finite indexed collection that does not supply a
    // dedicated `indexWhere` handler (e.g. a shaped `List` tensor): scan
    // the elements and return the 1-based index of the first match, or
    // `undefined` if none. Non-collections keep returning `undefined`.
    if (!this.isIndexedCollection || this.isFiniteCollection !== true)
      return undefined;
    let i = 1;
    for (const x of this.each()) {
      if (predicate(x)) return i;
      i += 1;
    }
    return undefined;
  }
}

/**
 * The subexpressions of `expr` whose operator is `name` (all of them when
 * `name` is empty), `expr` included, in pre-order.
 *
 * The walk continues into the operands of a function expression and into
 * the VALUES of a dictionary (the keys are strings, not expressions).
 *
 * A function expression or a dictionary that is reached several times (a
 * shared operand: a user function applied to its own previous result
 * embeds that result once per mention of the parameter) is listed and
 * walked only the first time. Otherwise the walk is exponential in the
 * nesting depth of the sharing.
 */
export function getSubexpressions(
  expr: Expression,
  name: MathJsonSymbol
): ReadonlyArray<Expression> {
  const result: Expression[] = [];
  collectSubexpressions(expr, name, result, new Set());
  return result;
}

function collectSubexpressions(
  expr: Expression,
  name: MathJsonSymbol,
  result: Expression[],
  visited: Set<Expression>
): void {
  const isNode = isFunction(expr) || isDictionary(expr);
  if (isNode) {
    if (visited.has(expr)) return;
    visited.add(expr);
  }
  if (!name || expr.operator === name) result.push(expr);
  if (isFunction(expr))
    for (const op of expr.ops) collectSubexpressions(op, name, result, visited);
  else if (isDictionary(expr))
    for (const value of expr.values)
      collectSubexpressions(value, name, result, visited);
}

/**
 * True if `root` includes the symbol `v`, or a node whose operator is `v`.
 * When `v` is an array, true if `root` includes any of the names in `v`.
 * This is the body of `has()` for function expressions and dictionaries.
 *
 * A dictionary is a node too: its operator is `Dictionary`, and the walk
 * continues into the VALUES of its entries. The keys are strings, not
 * symbols, so a key never matches.
 *
 * The walk is explicit, with ONE visited set for the function nodes and the
 * dictionaries. It does not ask each operand or value for its own `has()`,
 * because each such call would start a new walk with a new visited set. An
 * expression that shares its operands (a user function applied to its own
 * previous result embeds that result once per mention of the parameter, and
 * a dictionary can hold the same dictionary under several keys) unfolds
 * exponentially in the nesting depth, so each node must be asked once.
 */
export function hasSymbolOrOperator(
  root: Expression,
  v: string | string[]
): boolean {
  const matches =
    typeof v === 'string'
      ? (name: string) => name === v
      : (name: string) => v.includes(name);
  const visited = new Set<Expression>();
  const pending: Expression[] = [root];
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (isFunction(e)) {
      if (visited.has(e)) continue;
      visited.add(e);
      if (matches(e.operator)) return true;
      // A store-backed list has only number operands, which never match a
      // name, so it is not walked (and not boxed).
      if (e._numericStore !== undefined) continue;
      for (const op of e.ops) pending.push(op);
    } else if (isDictionary(e)) {
      if (visited.has(e)) continue;
      visited.add(e);
      if (matches(e.operator)) return true;
      for (const value of e.values) pending.push(value);
    } else if (isObject(e)) {
      // A mutable object is opaque as a node (its operator is a display word
      // that never matches), but its field values are read, as the values of a
      // dictionary are. The visited set also stops a cycle through a field
      // that holds the object itself. (CE-99.2)
      if (visited.has(e)) continue;
      visited.add(e);
      // Reading the fields is an object read: a cached answer derived from
      // this walk must record the object's version, because a store changes
      // the fields without advancing any engine cache generation.
      recordObjectRead(e, e._version);
      for (const value of e._slots.values()) pending.push(value);
    } else if (isMutableArray(e)) {
      // The cells of an array are read as the fields of an object are.
      // Scalar machine cells hold numbers, which match no name. A cell of the
      // tuple of four bytes reads as `Pixel(r, g, b, a)` or `Tuple(…)`: a
      // non-empty array of them holds that head, matched once with no cell
      // read; its elements are numbers. A `color` cell reads as `Rgb(…)`.
      if (visited.has(e)) continue;
      visited.add(e);
      recordObjectRead(e, e._version);
      if (e._storage === 'expression')
        for (let i = 0; i < e.count; i++) pending.push(e._peek(i));
      else if (e._tuple && e.count > 0 && matches(e._tupleTag!)) return true;
      else if (e._color && e.count > 0 && matches('Rgb')) return true;
    } else if (isSymbol(e)) {
      if (matches(e.symbol)) return true;
    }
  }
  return false;
}

/**
 * Return the symbols in the expression, recursively. This does not include
 * the symbols used as operator names, e.g. `Add`, `Sin`, etc...
 *
 * The values of a dictionary are walked; its keys are strings, not symbols.
 */
function getSymbols(
  expr: Expression,
  result: Set<string>,
  // A subtree reached through several operands contributes the same names
  // each time, so it is walked once (see `getReferences` on why that walk
  // is otherwise exponential on a value that shares its operands).
  visited: Set<Expression> = new Set()
): void {
  if (isSymbol(expr)) {
    result.add(expr.symbol);
    return;
  }

  if (isDictionary(expr)) {
    if (visited.has(expr)) return;
    visited.add(expr);
    for (const value of expr.values) getSymbols(value, result, visited);
    return;
  }

  if (!isFunction(expr) || visited.has(expr)) return;
  visited.add(expr);
  // A store-backed list (`ce.list()`) holds numbers only: no symbol to
  // collect, and walking it would box every element. Other written-out data
  // (a list of numbers and failed cells, `_isLiteralData()`) holds no symbol
  // either.
  if (expr._numericStore !== undefined || expr._isLiteralData()) return;
  // The type of a declaration is not a symbol of the expression.
  const declaration = declarationOperands(expr);
  if (declaration !== undefined) {
    getSymbols(expr.ops[0], result, visited);
    for (const op of declaration) getSymbols(op, result, visited);
    return;
  }
  for (const op of expr.ops) getSymbols(op, result, visited);
}

/**
 * Return the unknowns in the expression, recursively.
 *
 * An unknown is symbol that is not bound to a value.
 *
 */
function getUnknowns(expr: Expression, result: Set<string>): void {
  getReferences(expr, result, new Set<string>());
}

type DocumentReferenceNames = {
  values: ReadonlySet<string>;
  /** The rows that hold a function: a call of such a name reads the row. The
   * test can read the body of the row, so it runs only for the heads of the
   * walk. */
  callables: Pick<ReadonlySet<string>, 'has'>;
  /** The rows already declared in the scope of the walk that hold no
   * function: a call of such a name calls the library operator of that name,
   * which can quote its operands (`Hold(V)` with `Hold = 5`). The binding of
   * the row shadows the library operator in a lookup, so the walk reads the
   * call as the qualified call of the library operator. It runs only for
   * the heads of the walk that are not callables. */
  library?: Pick<ReadonlySet<string>, 'has'>;
};

/** A raw walk knows the draft's accepted head roles before CE owns slots. */
export function draftReferences(
  expr: Expression,
  names: DocumentReferenceNames
): string[] {
  const found = new Set<string>();
  const memo: ReferencesMemo = Object.assign(new Map(), {
    documentNames: names,
  });
  getReferences(expr, found, found, memo, 'references');
  for (const name of definitionOnlyNames(expr)) found.delete(name);
  return [...found].sort();
}

/**
 * The memo of `getReferences`: the free variables and the referenced
 * functions of each function node or dictionary already walked. Only `get`
 * and `set` are used, so a `Map` (for one walk) or a `WeakMap` (kept between
 * walks, without keeping the expressions alive) can be one.
 */
export type ReferencesMemo = {
  documentNames?: DocumentReferenceNames;
  /** In the `'references'` mode, list the constants too, with those of a
   * library (`_referencesWithConstants`). */
  withConstants?: boolean;
  get(key: Expression): readonly [Set<string>, Set<string>] | undefined;
  set(key: Expression, value: readonly [Set<string>, Set<string>]): unknown;
};

function memoWithConstants(): ReferencesMemo {
  return Object.assign(new Map(), { withConstants: true });
}

/**
 * Which names the walk of `getReferences` collects. A memo holds the result
 * of one mode only, so a memo is never shared between the two.
 *
 * - `'unknowns'`: the symbols that have no value (`unknowns`,
 *   `freeVariables`). A symbol with a value, or bound to a function
 *   definition, is resolved and not listed. The applied functions are not
 *   collected.
 * - `'references'`: every user name that the expression reads, whether it
 *   has a value or a definition (`references`, `referencedFunctions`): the
 *   in-edges of a dependency graph keyed on cells. A name defined by a
 *   library (`isLibraryDefinition()`), a constant, and a name bound
 *   by the expression itself (a parameter, an index, a `Block` local) are not
 *   listed. (User decision 2026-10-25, option (a) of CE-499 in
 *   `ROADMAP.md`.)
 */
type ReferenceMode = 'unknowns' | 'references';

/**
 * Return the applied user functions in the expression, recursively. See
 * {@link getReferences} for the shared traversal and scoping rules.
 */
function getReferencedFunctions(expr: Expression, result: Set<string>): void {
  getReferences(expr, new Set<string>(), result, new Map(), 'references');
}

/**
 * Is the operator of the function application `expr` a user function that
 * the expression references, as opposed to an operator of a library or a
 * constant? A user function is listed whether it is undefined, declared, or
 * defined (`f(x) := …`, `ce.assign()`), and whether its binding holds a value
 * or not.
 *
 * The head is classified by the definition the application is bound to,
 * when it is bound: a name can have a binding that the call does not use
 * (with `N := 85`, the application `N(x)` still calls the library `N`,
 * because the number is not callable). An unbound application (a raw form)
 * is classified by the definition its name resolves to. The def-kind checks
 * are inlined rather than using the `isValueDef`/`isOperatorDef` guards from
 * `./utils` to avoid an import cycle (`utils` imports this module).
 */
function isReferencedFunctionHead(expr: Expression): boolean {
  const head = expr.operator;
  if (head === 'Unknown' || head === 'Nothing') return false;

  const engine = expr.engine;
  const def = expr.operatorDefinition ?? engine.lookupDefinition(head);
  if (def === undefined) return true;
  // A constant value (`Pi`, `ExponentialE`, …).
  if ('value' in def && def.value.isConstant) return false;
  return !isLibraryDefinition(engine, head, def);
}

/**
 * The **index variables** this node binds, according to its operator
 * definition's binding-site selectors — the one place binder knowledge lives
 * (`binding-sites.ts`). `undefined` when this node declares none.
 *
 * The selectors read the RAW operand shapes — a bare symbol, `Tuple`,
 * `Element`, `Limits`, held or not — so a STRUCTURAL tree answers the same as
 * a canonical one: a structural
 * `["Sum", ["Power","n",2], ["Tuple","n",1,10]]` binds its index `n`.
 *
 * Only `clauseLocal` sites count — the *indexing-set* clauses (`Sum`,
 * `Product`, `Integrate`, the quantifiers, `Comprehension`, …). A binder
 * whose variable is a plain operand (`D`'s differentiation variable,
 * `Series`' expansion variable) is NOT an index: the variable survives into
 * the result, so it is deliberately reported as free (pinned by
 * `expression-properties.test.ts`, "D: differentiation variable remains
 * free").
 */
function bindingSiteNames(
  expr: Expression & { ops: ReadonlyArray<Expression> }
): DeclaredBinders | undefined {
  // This function returns the sites of a BOUND node only. For a node with
  // no operator definition (`canonical: false`), the caller reads the sites
  // with `rawClauseOrdering()`, which finds the selector by the operator
  // name. No other spelling of a clause is recognized.
  if (expr.operatorDefinition === undefined) return undefined;
  const binders = declaredBinders(expr, 'post');
  return binders === undefined || binders.clauseLocal.size === 0
    ? undefined
    : binders;
}

/**
 * Shared traversal of the names an expression reads. What it collects
 * depends on `mode` (`ReferenceMode`):
 *
 * - `'unknowns'`: into `freeVars`, the operand symbols that have no value and
 *   no function definition (`unknowns`, `freeVariables`). `refFns` is not
 *   filled.
 * - `'references'`: into `freeVars`, every operand symbol that is a user
 *   name, with a value or not; into `refFns`, every applied head that is a
 *   user function (`isReferencedFunctionHead`). A name of a library and a
 *   constant are left out. Passing the same set for both arguments yields
 *   their union (the `references` accessor).
 *
 * In both modes, a name bound by the expression itself is left out: the
 * parameters of a `Function`, the index variables of `Sum`, `Product` or
 * `Integrate`, the locals of a `Block`.
 *
 * `memo` records, per function node, the two sets the node contributes, for
 * one mode: a memo is never used with the other mode. What a
 * node contributes depends only on the node (its own binders filter its
 * operands' references before they reach the caller), so a subtree reached
 * through several operands is walked once per call, not once per path: a
 * user function applied to its own previous result embeds that result as
 * many times as its body mentions the parameter, and the walk over such a
 * value is exponential in the nesting depth without the memo — one
 * `unknowns` read of a four-level heightmap chain ran for minutes. The memo
 * is per CALL, never module-level: a symbol's freeness is read off the
 * engine's current definitions, which a later call may see changed.
 */
function getReferences(
  expr: Expression,
  freeVars: Set<string>,
  refFns: Set<string>,
  memo: ReferencesMemo = new Map(),
  mode: ReferenceMode = 'unknowns'
): void {
  // A dictionary is memoized as a function node is: the same dictionary can
  // be the value of several keys, or of several dictionaries.
  if (isFunction(expr) || isDictionary(expr)) {
    // A store-backed list (`ce.list()`) holds numbers only: nothing to
    // reference, and walking it would box every element. Other written-out
    // data (a list of numbers and failed cells, `_isLiteralData()`) holds no
    // symbol either. Each `Error` node of a list in which every cell failed
    // was walked, with two lookups of its operator, at each read.
    if (
      isFunction(expr) &&
      (expr._numericStore !== undefined || expr._isLiteralData())
    )
      return;
    const hit = memo.get(expr);
    if (hit !== undefined) {
      for (const s of hit[0]) freeVars.add(s);
      for (const s of hit[1]) refFns.add(s);
      return;
    }
    const own: readonly [Set<string>, Set<string>] = [new Set(), new Set()];
    collectReferences(expr, own[0], own[1], memo, mode);
    memo.set(expr, own);
    for (const s of own[0]) freeVars.add(s);
    for (const s of own[1]) refFns.add(s);
    return;
  }
  collectReferences(expr, freeVars, refFns, memo, mode);
}

/** The body of {@link getReferences}: one node's own contribution. */
function collectReferences(
  expr: Expression,
  freeVars: Set<string>,
  refFns: Set<string>,
  memo: ReferencesMemo,
  mode: ReferenceMode,
  qualifiedFormula?: FormulaHead
): void {
  if (isSymbol(expr)) {
    const s = expr.symbol;
    if (s === 'Unknown' || s === 'Nothing') return;

    const constant = expr.valueDefinition;
    if (constant?.isConstant) {
      // A constant is an unknown while the solver hides its value.
      if (mode === 'unknowns' && isHiddenCoefficient(constant)) freeVars.add(s);
      if (mode === 'references' && memo.withConstants) freeVars.add(s);
      return;
    }

    // Every user name read is a reference, with a value or not, a function
    // or not (`ReferenceMode`). Only a name of the standard library is left
    // out: the `Add` of `Reduce(L, Add)`.
    if (mode === 'references') {
      if (
        memo.documentNames?.values.has(s) &&
        expr.baseDefinition === undefined
      ) {
        freeVars.add(s);
        return;
      }
      const bound = expr.valueDefinition ?? expr.operatorDefinition;
      // An unbound occurrence (a raw form) has no definition of its own: the
      // binding its name resolves to says whether it is a constant (a bound
      // constant was left out above).
      // A free name (`isFreeName()`, `binding-unit.ts`) reads the binding
      // that its name resolves to (`readBinding()`), which skips a library
      // operator that it reads as a variable (`N` in `N + 1`).
      const looked =
        bound !== undefined
          ? undefined
          : isFreeName(expr)
            ? readBinding(expr)
            : expr.engine.lookupDefinition(s);
      if (
        looked !== undefined &&
        'value' in looked &&
        looked.value.isConstant
      ) {
        if (memo.withConstants) freeVars.add(s);
        return;
      }
      if (!isLibraryDefinition(expr.engine, s, bound ?? looked))
        freeVars.add(s);
      return;
    }

    if (expr.operatorDefinition) return;

    // A single scope-chain lookup serves both remaining cases (so the common
    // free-variable path pays one walk, not two — this avoided a separate
    // `_getSymbolValue` scope traversal).
    //
    // The walk is the one the evaluator uses to read the value of this
    // occurrence (`bindingInContext`), not a plain lookup by name. Inside
    // the call of a user function, the scope chain holds the parameters of
    // the function. An argument of the call can hold a symbol of the caller
    // with the name of a parameter: in `f(y, x)` for `f = (x, y) ↦ x = y`,
    // the `x` of the second argument is the free `x` of the caller. A
    // lookup by name finds the parameter `x`, which has a value, and
    // reported no unknowns, so `Equal` compared two "constants" and
    // answered `False`. `bindingInContext` skips a parameter of a call
    // frame that is not the binding this occurrence denotes, as the
    // evaluator does. An occurrence of the parameter itself in the body
    // still resolves to the parameter's value in the call frame.
    //
    // An UNBOUND occurrence (a raw operand held by a lazy operator) keeps the
    // lookup by name. It denotes no binding in particular, and evaluating it
    // binds it in the current scope first, so inside a call it reads the
    // parameter of the same name. `bindingInContext` would skip that
    // parameter whenever an outer binding of the name exists, and report as
    // free a symbol that evaluates to the parameter's value.
    const own = expr.valueDefinition;
    // A free name (`isFreeName()`, `binding-unit.ts`) reads the binding
    // that its name resolves to (`readBinding()`): never a parameter or the
    // variable of a binder, and not a library operator when the occurrence
    // was boxed as a variable.
    const def = isFreeName(expr)
      ? readBinding(expr)
      : own === undefined
        ? expr.engine.lookupDefinition(s)
        : bindingInContext(expr.engine, s, own);

    // An unbound symbol operand that names an operator — e.g. the `Add` of
    // `Reduce(L, Add)`, held raw by a lazy operator so it carries no bound
    // definition — is a function reference, not a free variable. (The
    // def-kind check is inlined, as in `isReferencedFunctionHead`, to avoid
    // an import cycle.)
    //
    // An occurrence BOUND to a value definition is a value, never the
    // operator of the same name. The name lookup can still find an operator
    // when the occurrence's own binding is not reachable from the current
    // scope: `x + N` parsed with `{ scope: ce.createScope() }` binds `N` in
    // that scope, and read outside it the name finds the library operator
    // `N`. The evaluator reads the binding found from the current scope,
    // which holds no value, so it keeps such an `N` as a symbol even when
    // its own definition holds one, and `subs()` replaces it: it is free.
    // (A constant was left out above.)
    if (def !== undefined && 'operator' in def) {
      if (own !== undefined) freeVars.add(s);
      return;
    }

    // A name bound to a value is resolved, not free (mirrors
    // `_getSymbolValue`: only a value definition carries a value). A name
    // that resolves to a constant is not free either, with a value or not:
    // an unbound occurrence of `Integers` (a raw node, or an operand of
    // `Condition`) has no definition of its own, so the
    // `expr.valueDefinition?.isConstant` test at the top of this branch does
    // not leave it out, and the constant `Integers` has no value. The
    // `'references'` mode tests the same.
    if (def !== undefined && 'value' in def) {
      if (def.value.isConstant) return;
      if (def.value.value !== undefined) return;
      // The library symbol `Missing` holds no value because it is itself a
      // value, the absent one: no assignment gives it another. A user
      // declaration of the same name is a variable.
      if (s === 'Missing' && isLibraryDefinition(expr.engine, s, def)) return;
    }
    freeVars.add(s);
    return;
  }

  // A dictionary binds no name: it references what its values reference. Its
  // keys are strings, not symbols.
  if (isDictionary(expr)) {
    for (const value of expr.values)
      getReferences(value, freeVars, refFns, memo, mode);
    return;
  }

  if (!isFunction(expr)) return;

  // A head that a row of the document defines as a function is a call of that
  // function, whatever the library operator of the same name does with its
  // operands: it quotes nothing and binds nothing. The row is not declared
  // yet, so a lookup of the name still finds the library operator.
  // `Function` is left out: it is also the head of each row that is walked.
  // A qualified call (`Apply(Module("D"), …)`) names the library operator.
  // `box()` binds an `ErrorCode` node to the library in every form, so the
  // binding of such a node does not tell that the call is already resolved.
  if (
    !qualifiedFormula &&
    (expr.baseDefinition === undefined || expr.operator === 'ErrorCode') &&
    expr.operator !== 'Function' &&
    memo.documentNames?.callables.has(expr.operator)
  ) {
    refFns.add(expr.operator);
    for (const op of expr.ops) getReferences(op, freeVars, refFns, memo, mode);
    return;
  }
  // A call of a row that holds no function calls the library operator of
  // that name (`DocumentReferenceNames.library`): the operands that it quotes
  // are read from its qualified form. The row is still a reference, as for
  // any call of a user name. Any other operand is walked as the operands of
  // `expr`, so that a binder of that name (`Block`) binds its locals. A call
  // of `Apply` is already read as a qualified call when it is one
  // (`Apply(Module("Hold"), V)`), whatever binding `Apply` has.
  let quoted: Expression = expr;
  if (
    !qualifiedFormula &&
    expr.baseDefinition === undefined &&
    expr.operator !== 'Function' &&
    expr.operator !== 'Apply' &&
    memo.documentNames?.library?.has(expr.operator)
  ) {
    refFns.add(expr.operator);
    const ce = expr.engine;
    const module = ce.function('Module', [ce.symbol(expr.operator)], {
      form: 'raw',
    });
    quoted = ce.function('Apply', [module, ...expr.ops], { form: 'raw' });
  }

  // Quoted names are data. Only escape arguments read the enclosing
  // scope. An ordinary release also reads the code beneath an inline Hold.
  const reads = qualifiedFormula
    ? undefined
    : activeQuotationOperands(quoted, (pattern, rhs) => {
        // Pattern captures bind only the replacement. Escapes in the pattern
        // and the predicate function are read in the enclosing scope.
        const inner = new Set<string>();
        const calls = new Set<string>();
        getReferences(rhs, inner, calls, memo, mode);
        for (const name of ruleWildcardNames(pattern)) {
          inner.delete(name);
          calls.delete(name);
        }
        for (const name of inner) freeVars.add(name);
        for (const name of calls) refFns.add(name);
      });
  if (reads !== undefined) {
    for (const arg of reads) getReferences(arg, freeVars, refFns, memo, mode);
    // Formula requests above read the enclosing scope, including a name
    // bound by the formula itself. Keep the usual binder walk for the
    // mathematical free variables and the scope of each bound.
    if (!reads.formula) return;
    // Before canonicalization, a qualified call is Apply(Module(name), ...).
    // Apply has no integration limits. Ask the library binder about the
    // original operands without canonicalizing the formula or its requests.
    if (quoted.operator === 'Apply' && isFunction(quoted)) {
      const call = expr.engine.function(reads.formula, quoted.ops.slice(1), {
        form: 'raw',
      });
      return collectReferences(
        call,
        freeVars,
        refFns,
        memo,
        mode,
        reads.formula
      );
    }
  }

  // The operator head is an applied user function when it passes the same
  // predicate a free variable would. It is referenced at *this* level, so it
  // is added directly (an enclosing binder filters it via the inner-set
  // threading below, exactly like a free variable).
  if (
    !qualifiedFormula &&
    !reads?.formula &&
    mode === 'references' &&
    isReferencedFunctionHead(expr)
  )
    refFns.add(expr.operator);

  // A `Function` literal `["Function", body, ...params]` binds its trailing
  // operands (the parameters) in the body. Recurse into the body and drop the
  // parameters. (Previously the parameters leaked, e.g. the `x` of
  // `["Function", body, "x"]`.) A parameter operand may be a bare symbol OR
  // the annotated spelling `["Typed", "x", type]` that canonicalization
  // produces for `x: type` — `functionLiteralParameterName` unwraps both; a
  // bare-symbol-only check left every annotated parameter leaking as an
  // unknown (`Map(_ ↦ _^2, xs)` reported `_` free, because `Map`'s callback
  // canonicalizes with a typed parameter).
  if (expr.operator === 'Function') {
    const ops = expr.ops;
    // A DESTRUCTURING parameter (`((p, q)) => …`) binds every leaf of its
    // pattern, which is why the names come from
    // `functionLiteralParameterNames` (plural) rather than the single-name
    // accessor: reading only the latter left `p` and `q` reported free.
    const params = new Set<string>();
    for (let i = 1; i < ops.length; i++)
      for (const name of functionLiteralParameterNames(ops[i]))
        params.add(name);
    const innerFree = new Set<string>();
    const innerRef = new Set<string>();
    if (ops.length > 0) getReferences(ops[0], innerFree, innerRef, memo, mode);
    for (const s of innerFree) if (!params.has(s)) freeVars.add(s);
    for (const s of innerRef) if (!params.has(s)) refFns.add(s);
    // The default operand of a parameter `["Optional", k, d]` is read where
    // the literal is called, outside the parameters' scope: a symbol default
    // (`d`) is a free variable of the literal, not one of its parameters.
    for (let i = 1; i < ops.length; i++) {
      const d = optionalParameterDefault(ops[i]);
      if (d !== undefined) getReferences(d, freeVars, refFns, memo, mode);
    }
    return;
  }

  // The type of a declaration names no symbol of the program: the walk reads
  // the other operands only (`declarationOperands()`).
  const declaration = declarationOperands(expr);
  if (
    mode === 'references' &&
    declaration !== undefined &&
    (isSymbol(expr.op1) || isFunction(expr.op1, 'Tuple'))
  ) {
    // A declaration target is a write. The enclosing sequence decides
    // whether a read of the same spelling is local or external.
    for (const op of declaration)
      getReferences(op, freeVars, refFns, memo, mode);
    return;
  }

  // A destructuring target (`(q, _) := v`) is a pattern, not a value: its
  // `_` positions bind nothing and read nothing, so they are not symbols of
  // the walk. Each other leaf is walked as a plain symbol target is, and the
  // enclosing `Block` drops it when it is a local of the block
  // (`statementDeclaredNames()`).
  if (
    (expr.operator === 'Assign' || expr.operator === 'Declare') &&
    isFunction(expr.op1, 'Tuple')
  ) {
    const walkPattern = (p: Expression): void => {
      if (isFunction(p, 'Tuple')) for (const el of p.ops) walkPattern(el);
      else if (!isSymbol(p, '_'))
        getReferences(p, freeVars, refFns, memo, mode);
    };
    walkPattern(expr.op1);
    for (const op of declaration ?? expr.ops.slice(1))
      getReferences(op, freeVars, refFns, memo, mode);
    return;
  }

  // A declaration has no binder: its target and its other operands are read
  // as the operands of any other function are, without its type.
  if (declaration !== undefined) {
    getReferences(expr.ops[0], freeVars, refFns, memo, mode);
    for (const op of declaration)
      getReferences(op, freeVars, refFns, memo, mode);
    return;
  }

  // Otherwise, collect the variables bound by this expression's structure.
  // This must NOT be gated on `isScoped`: `Integrate` is not scoped yet binds
  // its integration variable.
  //   - index variables — Sum/Product/Integrate, the quantifiers, `Loop`:
  //     the operator definition's binding-site selectors answer this, on a
  //     canonical tree AND on a raw or structural one (they read the raw
  //     operand spellings: a bare symbol, `Tuple`, `Element`, `Limits`, held
  //     or not). A raw node, which has no definition, reads the selectors of
  //     the definition of its name through `rawClauseOrdering()`. An
  //     `Element` or `Limits` operand at a position that is not a clause
  //     binds nothing: the first operand of `Exists(y < x, Element(x, S))`
  //     is not a clause, and the evaluator reads `Element(x, S)` as the
  //     body, with `x` free. `x ∈ ℤ ∧ x > 0` binds nothing either.
  //   - the variables of a set-builder (`setBuilderVariables()`): bound in
  //     both operands of the `Set`, as a local of a `Block` is.
  //   - local variables — Block: its `Declare`, `DefineFunction` and
  //     `Assign` statements introduce locals, on the rules of
  //     `addBlockLocals()`. `Block` is `scoped: true` with no binding sites,
  //     so this stays a structural recognition, and it applies to a `Block`
  //     only (`bindsStatementTargets`): the `z` of
  //     `If(z > 0, Assign(z, 5), 0)` is free.
  // The variable of an INDEFINITE integral is not bound: the value of the
  // integral is a function of it (`integralPointVariables`).
  // A raw node (a raw `Sum`, `Loop` or quantifier) has no operator
  // definition: its sites are read by the selector of the definition that
  // its name has (`rawClauseOrdering()`, `binding-sites.ts`), so that the raw
  // form has the same free variables as the canonical form: the `x` of the
  // upper bound of `Sum(x + 1, Limits(x, 1, x + 1))` is free.
  // A selector looks up its head by name. Borrow the library definition
  // for the selector only. Unqualified calls inside the operands still
  // resolve in the caller's scope.
  // A call of a row that holds no function borrows the library definition of
  // its name in the same way (`quoted`, above): `Sum(k, Limits(k, 1, 3))`
  // with a row `Sum = 5` binds `k`.
  const formula = qualifiedFormula ?? reads?.formula;
  const libraryName: string | undefined =
    formula ?? (quoted !== expr ? expr.operator : undefined);
  const library =
    libraryName &&
    expr.engine._evalContextStack[0].lexicalScope.bindings.get(libraryName);
  const borrow =
    libraryName &&
    library &&
    expr.engine.lookupDefinition(libraryName) !== library;
  // The selector can also ask for the implicit variable of a raw formula.
  // Compute the candidates with the caller's definitions still in scope.
  const asWritten = formula === 'Integrate' || formula === 'Limit';
  const candidates =
    borrow && qualifiedFormula && asWritten && expr.nops
      ? implicitCandidatesInWalk(expr.op1, memo, mode, true)
      : undefined;
  const selector = () => ({
    sites: bindingSiteNames(expr) ?? rawClauseOrdering(expr),
    indefinite: integralPointVariables(expr),
    implicit: implicitFormulaVariables(
      expr,
      (body) =>
        candidates ?? implicitCandidatesInWalk(body, memo, mode, asWritten)
    ),
  });
  const { sites, indefinite, implicit } = borrow
    ? withBorrowedBinding(expr.engine, libraryName, library, selector)
    : selector();
  const siteVars = sites?.clauseLocal;
  const indexVars = new Set<string>(siteVars);
  // The variables of the definite limits of an `Integrate` that name no
  // variable are bound in the integrand (operand 0) only: in
  // `Integrate(Function(x·y, x), Limits(Nothing, 0, 1))`, `x` is bound and
  // `y` is free, as with `Limits(x, 0, 1)`. The variable of the implicit
  // form of a `Limit`, `NLimit`, `ND` or `NIntegrate` that is not canonical
  // (`Limit(sin(y)/y, 0)`) is bound in its formula only too
  // (`implicitFormulaVariables()`).
  // Is the index `name` in scope in operand `i`? Always, for a structurally
  // recognized index; for a clause site, from its own clause onward and in
  // the body (every operand before the first clause) — the clause ordering
  // `bindBindingSites` canonicalized against (`binderBoundAt`).
  // A bound of a clause in the flat spelling (`Sum(k, k, 1, k)`) is outside
  // the scope of the index of that clause (`flatBoundIndexAt()`).
  const flatOwner =
    sites === undefined
      ? undefined
      : expr.ops.map((_, i) => flatBoundIndexAt(expr, i, sites));
  const boundIn = (name: string, i: number): boolean =>
    !indefinite?.has(name) &&
    (sites === undefined ||
      (binderBoundAt(sites, name, i) && flatOwner?.[i] !== name));
  const builder = setBuilderVariables(expr);
  const localVars = new Set<string>(builder?.names);
  const block = bindsStatementTargets(expr);
  if (block) addBlockLocals(expr.ops, expr.localScope, localVars, memo, mode);
  // A `Program` runs in the caller scope: its statements write names there,
  // on the rules of `addBlockLocals()` for a program.
  else if (expr.operator === 'Program')
    addBlockLocals(expr.ops, undefined, localVars, memo, mode, true, true);
  // A raw sequence may include a duplicate that canonicalization refuses.
  const declared =
    block && mode === 'references' ? new Set<string>() : undefined;

  const ops = expr.ops;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (isLiteralUnitOperand(expr, i, op)) continue;
    // The bounds of a `Limits` clause and the collection of an `Element`
    // clause are outside the scope of the clause's own index
    // (`ownIndexClause()`, `binding-sites.ts`): with `k` free, `∫₀ᵏ k dk`
    // reads the free `k` in its upper bound.
    const own = ownIndexClauseAt(expr, i, sites);
    if (own !== undefined && isFunction(op)) {
      op.ops.forEach((child, j) => {
        const childFree = new Set<string>();
        const childRef = new Set<string>();
        getReferences(child, childFree, childRef, memo, mode);
        const bound = (s: string): boolean =>
          (indexVars.has(s) &&
            boundIn(s, i) &&
            !(own.outside(j) && own.names.includes(s))) ||
          localVars.has(s);
        for (const s of childFree) if (!bound(s)) freeVars.add(s);
        for (const s of childRef) if (!bound(s)) refFns.add(s);
      });
      continue;
    }
    const innerFree = new Set<string>();
    const innerRef = new Set<string>();
    // When this expression has index variables (e.g. an `Integrate`), a
    // `Function` operand is the integrand. `Integrate` over-lists *every*
    // referenced symbol as an integrand parameter (not just the integration
    // variable), so its parameter list is unreliable: recurse into the body
    // and rely on the index variables for binding. This keeps a free
    // coefficient (e.g. `a` in `∫ a·sin(x) dx`) reported as free. An
    // indefinite `Integrate` (`Limits(Nothing, Nothing, Nothing)`) has no
    // index variable, but its integrand is read the same way, so that its
    // variable, which the literal lists as a parameter, stays free
    // (`integralPointVariables()`).
    if (
      (indexVars.size > 0 || indefinite !== undefined) &&
      isFunction(op) &&
      op.operator === 'Function' &&
      op.ops.length > 0
    )
      getReferences(op.ops[0], innerFree, innerRef, memo, mode);
    else getReferences(op, innerFree, innerRef, memo, mode);
    if (i === 0 && implicit !== undefined)
      for (const s of implicit) {
        innerFree.delete(s);
        innerRef.delete(s);
      }
    if (indexVars.size === 0 && localVars.size === 0) {
      for (const s of innerFree) freeVars.add(s);
      for (const s of innerRef) refFns.add(s);
    } else {
      const statement = declared ? typedStatement(op) : undefined;
      let outerNames: readonly string[] | undefined;
      if (declared && isDeclarationStatement(statement)) {
        const names = statementDeclaredNames(statement);
        if (!names.some((name) => declared.has(name))) {
          for (const name of names) declared.add(name);
          if (declarationReadsOuterNames(statement.ops)) outerNames = names;
          else {
            const scope = expr.localScope;
            if (scope !== undefined)
              outerNames = names.filter(
                (name) =>
                  (innerFree.has(name) || innerRef.has(name)) &&
                  readsEnclosingDefinition(statement.ops, scope, name)
              );
          }
        }
      } else if (declared && isFunction(statement, 'DefineFunction')) {
        for (const name of statementDeclaredNames(statement))
          declared.add(name);
      }
      const bound = (name: string): boolean =>
        (indexVars.has(name) && boundIn(name, i)) ||
        (localVars.has(name) && !outerNames?.includes(name));
      for (const s of innerFree) if (!bound(s)) freeVars.add(s);
      for (const s of innerRef) if (!bound(s)) refFns.add(s);
    }
  }

  // The domain `S` of a membership `Element(v, S)` of a set-builder is read
  // in the enclosing scope: the walk above left out its `v`, which this walk
  // of the domain alone adds back. In `{x² | x ∈ 1..x}`, `x` is free.
  for (const path of builder?.domains ?? []) {
    const domain = nodeAtPath(ops, path);
    if (domain !== undefined)
      getReferences(domain, freeVars, refFns, memo, mode);
  }
}

/**
 * The targets of the `Assign` statements of the `Block` `expr` that are not
 * locals of the block on the rules of `addBlockLocals()`: a statement can
 * read the value of the variable outside the block before the first `Assign`
 * writes it, so the free-variable walk reports the name as free. In
 * `Block(Assign(a, a + 1), a)` with `a` declared outside the block, the
 * result is `['a']`. An empty list for a node that is not a `Block`.
 *
 * The reads are collected in the `'references'` mode, so a name that has a
 * value counts as read too: `subs()` replaces a name that has a value, as it
 * replaces a name with no value. The name of a call is not a read, because
 * `subs()` does not replace it. `subs()` uses this list to replace such a
 * name with a first statement `Assign(name, value)` in the block
 * (`subsBinderView()`, `boxed-function.ts`).
 */
export function blockOuterAssignTargets(expr: Expression): string[] {
  if (!isFunction(expr) || !bindsStatementTargets(expr)) return [];
  const locals = new Set<string>();
  addBlockLocals(
    expr.ops,
    expr.localScope,
    locals,
    new Map(),
    'references',
    false
  );
  const result: string[] = [];
  for (const op of expr.ops) {
    if (!isFunction(typedStatement(op), 'Assign')) continue;
    for (const name of statementDeclaredNames(op))
      if (!locals.has(name) && !result.includes(name)) result.push(name);
  }
  return result;
}

/**
 * Add to `locals` the names that the statements `ops` of a `Block` bind, for
 * the walk of {@link getReferences} in mode `mode` with the memo `memo`.
 * `scope` is the scope of the block when it is canonical, and `undefined`
 * for a block that is not canonical.
 *
 * - The name that a `Declare` or a `DefineFunction` statement (`f(x) = x + 1`
 *   in Epsil) introduces is a local of the block in every statement:
 *   `canonicalBlock()` (`library/control-structures.ts`) makes a local of
 *   the block scope for it before it canonicalizes the statements, so a
 *   program that defines `f` and then applies it has no free `f`.
 * - The target of an `Assign` statement is a local of a canonical block
 *   when the scope of the block binds it. `canonicalBlock()` makes such a
 *   local for a name that no enclosing scope declares, so every read of the
 *   name in the block reads the local, also a read in the body of a
 *   function literal written before the `Assign`:
 *   `Block(Assign(g, Function(x + c, x)), Assign(c, 2), g(1))` has no free
 *   variable.
 * - Another target of an `Assign` statement is a local only when no
 *   statement reads it before the first `Assign` to it. The value of that
 *   `Assign` is read before the write. When an enclosing scope declares the
 *   name, the block makes no local for it, and the `Assign` writes the
 *   outer variable. A read before the first write then reads the value of
 *   the outer variable, so the name is free: `Block(Assign(a, a + 1), a)`
 *   has the free variable `a`. When no statement reads the name before the
 *   first write, the value of the block does not depend on the outer
 *   variable: `Block(Assign(y, 5), x + y)` has the free variable `x` only.
 *   A block that is not canonical has no scope, so this rule applies to all
 *   its `Assign` targets.
 *
 * In the second rule, a read in the body of a function literal of an
 * earlier statement counts as a read, because the walk cannot tell when the
 * function is called. A write in a statement that is not an `Assign` (an
 * `Assign` in a branch of an `If`) counts as a read too, because the walk
 * of the statement does not separate the names it reads from the names it
 * writes. So in these cases the name can be free when its value does not
 * come from outside the block: `Block(If(c, Assign(a, 1)), Assign(a, 2), a)`
 * has the free variable `a`. The walk never leaves out a name that the
 * value of the block reads from outside.
 *
 * A read of the target of an `Assign` in the body of the function literal
 * that the same `Assign` stores is not a read before the write, because the
 * function cannot be called before it is stored: the recursive
 * `Block(Assign(f, Function(If(n > 1, n·f(n − 1), 1), n)), f(5))` has no
 * free variable and no referenced function.
 *
 * A destructuring target binds each leaf of its pattern:
 * `Block(Assign(Tuple(a, b), Tuple(1, 2)), a + b)` has no free variable. A
 * statement wrapped in `Typed` (the last statement of the body of a function
 * literal with a return type) binds the names of the statement it holds
 * (`statementDeclaredNames()`, `typedStatement()`).
 *
 * With `callsRead` set to `false`, the name of a call (the `f` of `f(1)`) is
 * not a read in the second rule: `subs()` does not replace the name of a
 * call, so `Block(Assign(y, f(1)), Assign(f, g), y)` keeps `f` as a local
 * for `subs()` (`blockOuterAssignTargets()`).
 *
 * With `program` set, `ops` are the statements of a `Program`, which runs
 * in the caller scope and has no scope of its own (`PROGRAM_DEFINITION`,
 * `library/control-structures.ts`). The names of its statements are the
 * names that the program writes in the caller scope. `canonicalProgram()`
 * moves a `DefineFunction` statement before the statements that read or
 * write values, so its name is a local of the program as in a block. A
 * `Declare` statement runs at its place in the source, as an `Assign` does,
 * so the second rule applies to its target too: in
 * `Program(x + 1, Declare(x, real, 5))`, the first statement reads the `x`
 * of the caller scope, and `x` is free. A read in the function literal that
 * a `Declare` stores is not a read before the write, as for an `Assign`:
 * the recursive
 * `Program(Declare(f, unknown, Function(If(m ≤ 0, 1, f(m − 1)), m)), f(2))`
 * has no free variable and no referenced function.
 *
 * The second rule assumes that the statement that writes the name succeeds.
 * A `Program` continues after a statement that fails, so a later statement
 * then reads the value of the caller scope: with `a = 7` and `b = -4`,
 * both declared `real`, `Program(Assign(a, Sqrt(b)), a + 1)` gives `8`, and
 * its references are `['b']` only.
 */
function addBlockLocals(
  ops: ReadonlyArray<Expression>,
  scope: Scope | undefined,
  locals: Set<string>,
  memo: ReferencesMemo,
  mode: ReferenceMode,
  callsRead = true,
  program = false
): void {
  // A statement that writes its target at its place in the source: an
  // `Assign`, or in a `Program` a `Declare` too.
  const writesInPlace = (statement: Expression): boolean =>
    isFunction(statement, 'Assign') ||
    (program && isDeclarationStatement(statement));
  const assigned = new Set<string>();
  for (const op of ops) {
    const names = statementDeclaredNames(op);
    if (writesInPlace(typedStatement(op)))
      for (const name of names) assigned.add(name);
    else for (const name of names) locals.add(name);
  }
  // The `Assign` targets that no `Declare` or `DefineFunction` binds and that
  // the scope of the block does not bind, and that no statement has read or
  // written yet in the walk below.
  const pending = new Set<string>();
  for (const name of assigned) {
    if (locals.has(name)) continue;
    if (scope?.bindings.has(name) === true) locals.add(name);
    else pending.add(name);
  }
  for (const op of ops) {
    if (pending.size === 0) return;
    const statement = typedStatement(op);
    const reads = new Set<string>();
    const readFns = new Set<string>();
    if (writesInPlace(statement) && isFunction(statement)) {
      const written = statementDeclaredNames(op);
      // A symbol target, or a name in a destructuring target, is written, not
      // read. Another target (`Assign(At(a, 1), v)`), or another leaf of a
      // destructuring target, reads the names it holds.
      const target = statement.ops[0];
      if (isFunction(target, 'Tuple'))
        for (const place of tuplePatternPlaces(target))
          getReferences(place, reads, readFns, memo, mode);
      else if (!isSymbol(target))
        getReferences(target, reads, readFns, memo, mode);
      // The operands after the target, without the type of a `Declare`
      // (`declarationOperands()`).
      const values = declarationOperands(statement) ?? statement.ops.slice(1);
      for (const value of values) {
        if (!isFunction(value, 'Function')) {
          getReferences(value, reads, readFns, memo, mode);
          continue;
        }
        // A function literal that this statement stores: its reads of the
        // names that this statement writes happen after the write.
        const valueReads = new Set<string>();
        const valueFns = new Set<string>();
        getReferences(value, valueReads, valueFns, memo, mode);
        for (const name of valueReads)
          if (!written.includes(name)) reads.add(name);
        for (const name of valueFns)
          if (!written.includes(name)) readFns.add(name);
      }
      for (const name of pending)
        if (reads.has(name) || (callsRead && readFns.has(name)))
          pending.delete(name);
      for (const name of written) if (pending.delete(name)) locals.add(name);
      continue;
    }
    getReferences(op, reads, readFns, memo, mode);
    for (const name of pending)
      if (reads.has(name) || (callsRead && readFns.has(name)))
        pending.delete(name);
  }
}

/**
 * The memos of the other mode of `getReferences`, for each memo of a walk.
 * The candidates of the implicit variable of a non-canonical `Integrate`,
 * `Limit`, `NLimit`, `ND` or `NIntegrate` (`implicitFormulaVariables()`)
 * need the integrand (the formula) walked in the two modes. Each walk is
 * given the memo that belongs to its walk of the integrand, so that a chain of nested non-canonical integrals is walked
 * once per mode, not once per path: with new walks at each level, the cost
 * was exponential in the depth of the chain. `candidates` keeps the result
 * of `implicitCandidatesInWalk()` for each integrand, which the read of the
 * names bound around a symbol that holds a formula asks for each nested
 * integral (`implicitVariableCandidatesFrom()`). A `WeakMap`, so the memos
 * of a walk are released with the memo of the walk. `withConstants` is the
 * memo of a walk that lists the constants too.
 */
const siblingMemos = new WeakMap<
  ReferencesMemo,
  {
    unknowns: ReferencesMemo;
    references: ReferencesMemo;
    withConstants: ReferencesMemo;
    candidates: Map<Expression, string[]>;
    writtenCandidates: Map<Expression, string[]>;
  }
>();

/**
 * The candidates of the implicit variable of the integrand `integrand`
 * (`implicitVariableCandidatesFrom()`), from walks that share the memos of
 * the walk in mode `mode` whose memo is `memo`.
 */
function implicitCandidatesInWalk(
  integrand: Expression,
  memo: ReferencesMemo,
  mode: ReferenceMode,
  asWritten: boolean
): string[] {
  let memos = siblingMemos.get(memo);
  if (memos === undefined) {
    memos = {
      unknowns: mode === 'unknowns' ? memo : new Map(),
      references:
        mode === 'references' && !memo.withConstants ? memo : new Map(),
      withConstants: memo.withConstants ? memo : memoWithConstants(),
      candidates: new Map(),
      writtenCandidates: new Map(),
    };
    // Each memo gets the same siblings, so a walk that starts from one of them
    // shares them too.
    for (const m of [memos.unknowns, memos.references, memos.withConstants])
      siblingMemos.set(m, memos);
  }
  // A shared subtree can supply a written formula to Limit or Integrate and a
  // value to a numerical operator in the same expression.
  const candidates = asWritten ? memos.writtenCandidates : memos.candidates;
  const known = candidates.get(integrand);
  if (known !== undefined) return known;
  const unknowns = new Set<string>();
  getReferences(integrand, unknowns, new Set(), memos.unknowns, 'unknowns');
  // The `references` accessor: the names read and the applied functions,
  // without the names that the expression defines.
  const read = new Set<string>();
  const functions = new Set<string>();
  getReferences(integrand, read, functions, memos.references, 'references');
  const defined = definitionOnlyNames(integrand);
  const references = [...read, ...functions].filter((s) => !defined.has(s));
  let withConstants: Set<string> | undefined;
  if (!asWritten) {
    const found = new Set<string>();
    getReferences(integrand, found, found, memos.withConstants, 'references');
    for (const name of defined) found.delete(name);
    withConstants = found;
  }
  const result = implicitVariableCandidatesFrom(
    integrand,
    { unknowns, references, referencedFunctions: functions, withConstants },
    (operand, written) =>
      implicitCandidatesInWalk(operand, memo, mode, written),
    asWritten
  );
  candidates.set(integrand, result);
  return result;
}

/**
 * A grouped initializer can lose its delimiters when boxed. Its occurrences
 * still carry the binding selected in the enclosing scope. Look for that
 * identity, since a nested binder or the recursive literal can also use the
 * same spelling.
 */
function readsEnclosingDefinition(
  operands: ReadonlyArray<Expression>,
  scope: Scope,
  name: string
): boolean {
  let parent = scope.parent;
  let definition: BoxedBaseDefinition | undefined;
  while (parent) {
    const binding = parent.bindings.get(name);
    if (binding !== undefined) {
      definition = 'value' in binding ? binding.value : binding.operator;
      break;
    }
    parent = parent.parent;
  }
  if (definition === undefined) return false;
  const pending = operands.slice(1);
  const visited = new Set<Expression>();
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (visited.has(node)) continue;
    if (node.baseDefinition === definition) return true;
    if (isDictionary(node)) {
      visited.add(node);
      for (const value of node.values) pending.push(value);
    } else if (isFunction(node) && node._numericStore === undefined) {
      visited.add(node);
      for (const argument of node.ops) pending.push(argument);
    }
  }
  return false;
}

function isDeclarationStatement(
  stmt: Expression | undefined
): stmt is Expression & { ops: ReadonlyArray<Expression> } {
  return isFunction(stmt, 'Declare') && !isReferencedFunctionHead(stmt);
}

/**
 * The operands after the target of the declaration `expr`, without its
 * type: the value, and the values of the attributes dictionary other than
 * its `type` entry. `undefined` when `expr` is not a declaration.
 *
 * The type is a symbol second operand (the `real` of `Declare(t, real, 1)`)
 * or the `type` entry of the attributes dictionary, which is the last operand
 * (`declareHasValue()`). A type names no symbol of the program, so the walks
 * of names (`symbols`, `unknowns`, `references`) do not read it.
 */
function declarationOperands(expr: Expression): Expression[] | undefined {
  if (!isDeclarationStatement(expr)) return undefined;
  const ops = expr.ops;
  const result: Expression[] = [];
  for (let i = 1; i < ops.length; i++) {
    const op = ops[i];
    if (i === 1 && isSymbol(op)) continue;
    if (i === ops.length - 1 && isDictionary(op)) {
      for (const [key, value] of op.entries)
        if (key !== 'type') result.push(value);
    } else if (i === ops.length - 1 && isFunction(op, 'Dictionary')) {
      for (const pair of op.ops) {
        if (!isFunction(pair, 'KeyValuePair')) continue;
        const key = pair.op1;
        const name = isString(key)
          ? key.string
          : isSymbol(key)
            ? key.symbol
            : undefined;
        if (name !== 'type') result.push(pair.op2);
      }
    } else result.push(op);
  }
  return result;
}

/**
 * Standalone definitions still exclude their targets from notebook in-edges.
 * A block has already filtered its declared locals. Retain the existing
 * exclusion for assignment targets on the path to the notebook cell, except
 * for assignments to explicit block locals.
 */
function definitionOnlyNames(expr: Expression): Set<string> {
  const result = new Set<string>();
  function collect(node: Expression, enclosing?: ReadonlySet<string>): void {
    if (!isFunction(node)) return;
    if (!bindsStatementTargets(node)) {
      const statement = typedStatement(node);
      if (enclosing && isDeclarationStatement(statement)) return;
      for (const name of statementDeclaredNames(node))
        if (!enclosing?.has(name)) result.add(name);
      return;
    }
    const local = new Set(enclosing);
    for (const child of node.ops) {
      const statement = typedStatement(child);
      if (isDeclarationStatement(statement))
        for (const name of statementDeclaredNames(statement)) local.add(name);
    }
    for (const child of node.ops) collect(child, local);
  }
  collect(expr);
  return result;
}

/**
 * Return the symbols **defined** by this expression: the target of a
 * top-level `Assign` or `Declare`, recursing through `Block` and `Program`
 * sequences. The names that a `Program` writes are names of the caller
 * scope (`addBlockLocals()`).
 *
 * Used by the `defines` accessor. Distinct from {@link getUnknowns}: a
 * definition such as `f(x) := …` *defines* `f` while *referencing* whatever
 * its body uses.
 */
function getDefines(expr: Expression, result: Set<string>): void {
  if (!isFunction(expr)) return;
  if (expr.operator === 'Block' || expr.operator === 'Program') {
    for (const op of expr.ops) getDefines(op, result);
    return;
  }
  // A destructuring target defines each leaf of its pattern
  // (`statementDeclaredNames()`): `(a, b) := (1, 2)` defines `a` and `b`.
  for (const name of statementDeclaredNames(expr)) result.add(name);
}
