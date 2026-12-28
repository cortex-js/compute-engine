import type { MathJsonSymbol } from '../math-json.js';
import type { BoxedType } from '../common/type/boxed-type.js';
import type { LatexString } from './latex-syntax/types.js';
import type { BoxedSubstitution } from './types-kernel-serialization.js';
import type { EffectHandlers } from './types-effects.js';

/** @category Assumptions */
export interface Assumption<Expr = unknown, CE = unknown> {
  isPositive: boolean | undefined;
  isNonNegative: boolean | undefined;
  isNegative: boolean | undefined;
  isNonPositive: boolean | undefined;

  isNumber: boolean | undefined;
  isInteger: boolean | undefined;
  isRational: boolean | undefined;
  /** On the extended real line: a finite real, `+∞` or `-∞`. Not `~∞`, not NaN. */
  isExtendedReal: boolean | undefined;
  isComplex: boolean | undefined;
  isImaginary: boolean | undefined;

  isFinite: boolean | undefined;
  isInfinite: boolean | undefined;
  isNaN: boolean | undefined;
  isZero: boolean | undefined;

  matches(t: BoxedType): boolean | undefined;

  isGreater(other: Expr): boolean | undefined;
  isGreaterEqual(other: Expr): boolean | undefined;
  isLess(other: Expr): boolean | undefined;
  isLessEqual(other: Expr): boolean | undefined;
  isEqual(other: Expr): boolean | undefined;

  toExpression(ce: CE, x: MathJsonSymbol): Expr;
}

/** @category Assumptions */
export interface ExpressionMapInterface<U, Expr = unknown> {
  /** The number of entries, in constant time. */
  readonly size: number;
  /** A counter advanced by every `set`, `delete` and `clear`, so a derived
   * cache can revalidate with one integer comparison. It counts MUTATIONS,
   * not entries: a map that was filled and then cleared has `size === 0`
   * and a non-zero `version`, and a map copied from another starts at 0. */
  readonly version: number;
  has(expr: Expr): boolean;
  get(expr: Expr): U | undefined;
  set(expr: Expr, value: U): void;
  delete(expr: Expr): void;
  clear(): void;
  [Symbol.iterator](): IterableIterator<[Expr, U]>;
  entries(): IterableIterator<[Expr, U]>;
}

/**
 * One subject of an assumption: the WHOLE-VALUE definition the fact is
 * about, plus which part of that value the fact constrains.
 *
 * `part` is `'self'` when the fact mentions the symbol directly (`x > 3`),
 * and `'re'`/`'im'`/`'abs'`/`'arg'` when it constrains `Real(x)`,
 * `Imaginary(x)`, `Abs(x)` or `Argument(x)`. In every case `def` is the
 * definition of the WHOLE value `x`, never of the part. The four spellings
 * repeat the `SubjectPart` union of
 * `boxed-expression/constraint-subject.ts`, which cannot be imported here:
 * this file is a kernel type module with no compute-engine imports.
 *
 * @category Assumptions
 */
export type FactSubject<Def = unknown> = Readonly<{
  /** The name the fact expression mentions. Kept alongside the definition
   * because the fact expression is written with NAMES while the assertion is
   * recorded against a DEFINITION: a consumer that reads a contribution out
   * of the fact expression (the type contribution of `x ∈ Range(a, b)` is
   * about `x`, not about `a` or `b`) needs to know which subject the part of
   * the expression it read belongs to. */
  symbol: string;
  def: Def;
  part: 'self' | 're' | 'im' | 'abs' | 'arg';
}>;

/**
 * One assertion recorded by a call to `assume()`.
 *
 * The assumptions store maps a normalized fact expression to a LIST of these
 * records: the same normalized fact can be asserted against two different
 * definitions of one name, because an inner scope's assumption map is a copy
 * of the enclosing one and the inner scope may redeclare the name.
 *
 * Records are frozen and their list is replaced, never mutated in place. A
 * scope push shallow-copies the map, so the inner and outer maps share the
 * list objects; installing a fresh list in the inner map is what leaves the
 * enclosing scope's assertions untouched.
 *
 * @category Assumptions
 */
export type FactRecord<Def = unknown> = Readonly<{
  /** The assertion occurrence, from a per-engine counter. Distinguishes two
   * assertions of the same fact so a consumer can select whole assertions. */
  id: number;
  /** What the assertion claims about the fact expression. */
  truth: boolean;
  /** Every symbol the fact mentions that has a value definition, resolved at
   * insertion time. A symbol with no value definition is not represented. */
  subjects: ReadonlyArray<FactSubject<Def>>;
}>;

/** @category Assumptions */
export type AssumeResult =
  'internal-error' | 'not-a-predicate' | 'contradiction' | 'tautology' | 'ok';

/**
 * The result of `ce.verify()`.
 *
 * @category Assumptions
 */
export type VerifyResult<Expr = unknown> = {
  /** `true`: the predicate holds for every value of its free variables that
   * their types and the assumptions allow. `false`: its negation holds for
   * every such value. `undefined`: neither is established. */
  value: boolean | undefined;
  /** Values of the free variables at which the predicate is `False`. Only
   * with `value: undefined`: the predicate does not hold in general. */
  counterexample?: Record<string, Expr>;
  /** Values of the free variables at which the predicate is `True`. Only
   * with `value: undefined`. */
  example?: Record<string, Expr>;
};

/** Options for `Expression.evaluate()`
 *
 * @category Boxed Expression
 */
export type EvaluateOptions = {
  /**
   * If `true`, the evaluation returns a numeric approximation of the expression,
   * when possible. Intermediate values may be rounded.
   *
   * If `false`, the evaluation returns an exact value, when possible.
   *
   * **Default**: `false`
   */
  numericApproximation: boolean;

  /**
   * If `false`, ordinary evaluation keeps pure collections lazy. A bounded
   * collection with observable effects computes its elements once in order
   * and reports `collection-size-limit` if it exceeds `ce.maxCollectionSize`.
   * An endless stream supplies elements on demand.
   *
   * If `true`, and the collection is finite, it is fully materialized. A
   * finite collection with more elements than `ce.maxCollectionSize` remains
   * lazy. An infinite collection, or one whose finiteness is not known, is
   * materialized as a preview: at most its first 5 elements, followed by a
   * `ContinuationPlaceholder` when more elements follow. A deduplicating
   * collection whose enumeration stops on a long run of duplicate elements
   * (`Join(Set(1), Take(Repeat(1), 5000))`) also ends with a
   * `ContinuationPlaceholder`, since the remaining elements could not be
   * enumerated.
   *
   * A collection with positions is materialized as a `List`, a collection
   * of entries as a `Dictionary`, and another collection as a `Set`. A
   * collection without positions that is not a set and gives an element
   * more than once (`Map(e ↦ 1, d)` over a dictionary `d` of three entries)
   * remains lazy, because a `Set` keeps one copy of each element.
   *
   * Each element is evaluated with the same options, so an element that is
   * itself a finite lazy collection is also fully materialized. A collection
   * of `n` such elements, each with up to `m` elements, can therefore cost up
   * to `n × m` element evaluations (at most `ce.maxCollectionSize²`).
   *
   * If an integer, evaluate at most that many elements.
   *
   * If a pair of integers `[n, m]`, and the collection is finite, evaluate
   * the first `n` and last `m` elements.
   *
   * **Default**: `false`
   */
  materialization: boolean | number | readonly [number, number];

  /** Depth of the lazy views being listed on this branch. @internal */
  _materializationDepth: number;

  /** An explicit conversion consumes this operand itself, without the
   * automatic collection size limit. @internal */
  _explicitCollection: boolean;

  /** Cancellation signal for long-running evaluations. */
  signal: AbortSignal;

  /**
   * The host capability registry of the asynchronous evaluation these options
   * belong to. `evaluateAsync()` sets it when the evaluation starts, and the
   * options object then carries it to every nested `evaluateAsync()` call.
   * It travels with the options, not in an engine field, because several
   * asynchronous evaluations can be suspended on one engine at the same time
   * and each must keep its own registry. Not an input: a value supplied by a
   * caller is used as given, but the supported way to change the handlers is
   * `ce.withEffects()`.
   * @internal
   */
  _effects: EffectHandlers;

  /**
   * The evaluation-context stack of the asynchronous evaluation these options
   * belong to: the engine's stack as it was when the evaluation started, plus
   * the lexical scope of each scoped operator (a `Sum`, a `Block`) the
   * evaluation is inside. `evaluateAsync()` sets it when it evaluates a
   * scoped operator, and the options object then carries it to every nested
   * `evaluateAsync()` call, as it carries `_effects`. The engine reads the
   * current scope from the top of its own stack. While this evaluation is
   * suspended at an `await`, another evaluation can run on the same engine,
   * so this evaluation keeps its scopes on this array, and puts the array in
   * place of the engine's stack only while its own synchronous code runs
   * (`runWithEvaluationEffects`). Not an input.
   * @internal
   */
  // oxlint-disable-next-line typescript/no-explicit-any -- heterogeneous internal evaluation contexts
  _contextStack: EvalContext<any, any, any>[];

  /**
   * The precision window of the asynchronous evaluation these options belong
   * to, when a call `N(x, p)` encloses it: the working precision `working`
   * (significant digits of the big decimals; set when `p` plus the guard
   * digits is above the precision of the engine, or for a goal
   * `N(x, (p, a))`), and the digits `requested` by the call, which the
   * handlers receive as `options.precision`. Both are one value for the
   * whole engine (`ce.precision`,
   * `ce._requestedPrecision`), so neither can stay set across an `await`:
   * another evaluation would compute at the raised precision or read the
   * other call's digits, and the restores would race. Instead the window
   * travels with the options, as `_effects` and `_contextStack` do, and each
   * synchronous slice of the evaluation installs it when it starts and
   * restores the previous values when it returns (`runWithEvaluationEffects`,
   * through `_withTransientPrecision` for the working precision). The
   * synchronous route has no such option: there the window of `N(x, p)` is
   * one synchronous call. Not an input.
   * @internal
   */
  _precisionWindow: PrecisionWindow;
};

/** See `EvaluateOptions._precisionWindow`. */
export type PrecisionWindow = {
  /** The working precision of the big decimals, when it is raised above the
   * precision of the engine. */
  working?: number;
  /** The digits requested by the enclosing `N(x, p)` call. */
  requested?: number;
};

/**
 * Given an expression and set of wildcards, return a replacement expression.
 *
 * @category Rules
 */
export type RuleReplaceFunction<Expr = unknown> = (
  expr: Expr,
  wildcards: BoxedSubstitution<Expr>
) => Expr | undefined;

/** @category Rules */
export type RuleConditionFunction<Expr = unknown, CE = unknown> = (
  wildcards: BoxedSubstitution<Expr>,
  ce: CE
) => boolean;

/** @category Rules */
export type RuleFunction<Expr = unknown> = (
  expr: Expr
) => undefined | Expr | RuleStep<Expr>;

/**
 * The purpose of a rule determines how its result is treated by
 * the simplification cost policy:
 *
 * - `'simplify'`: the result must pass the cost gate (the default;
 *   today's behavior — results that grow the expression are discarded).
 * - `'transform'`: a mathematically-preferred rewrite; exempt from the
 *   cost gate (accepted by `simplify()` even if structurally larger).
 * - `'expand'`: growth-by-design (series, argument expansion); skipped by
 *   `simplify()`, but reachable via `expr.replace()` and future expand APIs.
 *
 * @category Rules
 */
export type RulePurpose = 'simplify' | 'transform' | 'expand';

/** @category Rules */
export type RuleStep<Expr = unknown> = {
  value: Expr;
  because: string; // id of the rule
  /** The purpose of the rule that produced this step, stamped by
   * `applyRule` from the firing rule. */
  purpose?: RulePurpose;
  /** For an aggregate step (e.g. simplify's 'simplified operands'), the
   * operand-level sub-chain it summarizes, each value lifted into
   * whole-expression context. Populated only when a trace consumer asks
   * for it (expr.explain()); plain simplify() never allocates it. */
  substeps?: RuleSteps<Expr>;
};

/** @category Rules */
export type RuleSteps<Expr = unknown> = RuleStep<Expr>[];

/**
 * The operation that an `Explanation` traces. See `expr.explain()`.
 *
 * @category Rules
 */
export type ExplainOperation = 'simplify' | 'solve' | 'D' | 'Integrate';

/**
 * How much of the raw rule trace `expr.explain()` returns:
 *
 * - `'default'`: curated — bookkeeping steps (driver-internal markers) and
 *   no-op steps are filtered out.
 * - `'all'`: the raw, uncurated chain (for rule authors and debugging).
 *
 * @category Rules
 */
export type ExplainVerbosity = 'default' | 'all';

/**
 * One step of an `Explanation`: the expression state after the step was
 * applied, with a stable machine id and a default English description.
 *
 * The `id` is the public, frozen identifier of the rule or algorithmic
 * phase that produced the step; consumers key localization and custom copy
 * off it. See `expr.explain()`.
 *
 * @category Rules
 */
export type ExplainStep<Expr = unknown> = {
  /** The expression (or equation, for `solve`) after the step. */
  value: Expr;
  /** Stable machine id, e.g. `'power-of-product'`, `'fungrim:0010f3'`. */
  id: string;
  /** Default English description, e.g. `'Apply (ab)ⁿ = aⁿ·bⁿ'`. */
  description: string;
  /** The purpose of the rule that produced this step, if any. */
  purpose?: RulePurpose;
};

/**
 * A structured, JSON-able step-by-step explanation returned by
 * `expr.explain()`.
 *
 * @category Rules
 */
export type Explanation<Expr = unknown> = {
  operation: ExplainOperation;
  /** The canonical form of the expression `explain()` was called on: the
   * chain's step 0. */
  initial: Expr;
  /** The same value the plain method (`simplify()`, `solve()`, `D`)
   * returns. */
  result: Expr;
  steps: ExplainStep<Expr>[];
};

/**
 * A rule describes how to transform an expression matching `match`
 * into a new expression produced by `replace`.
 *
 * - `x-1` \( \to \) `1-x`
 * - `(x+1)(x-1)` \( \to \) `x^2-1`
 *
 * Match and replace patterns can be provided as LaTeX strings or expressions.
 * Rules can also be implemented with callback functions.
 *
 * ## Wildcards
 *
 * In expression patterns:
 * - `_` matches one expression.
 * - `_x`, `_a`, ... match one expression and bind it by name.
 * - `__x` matches one or more expressions.
 * - `___x` matches zero or more expressions.
 *
 * ## Variations
 *
 * If `useVariations` is true, rules may match equivalent variants
 * (for example matching `x` against `a + x`).
 *
 * @category Rules
 */
export type Rule<Expr = unknown, SemiExpr = unknown, CE = unknown> =
  | string
  | RuleFunction<Expr>
  | {
      match?: LatexString | SemiExpr | Expr;
      replace:
        LatexString | SemiExpr | RuleReplaceFunction<Expr> | RuleFunction<Expr>;
      condition?: LatexString | RuleConditionFunction<Expr, CE>;
      useVariations?: boolean;
      /** Dispatch hint: this rule can only ever apply to expressions whose
       *  operator is one of these. Used to index the rule; semantics are
       *  unchanged (the rule is simply never tried on other operators). */
      operators?: ReadonlyArray<string>;
      /** How the result of this rule is treated by the simplification cost
       *  policy. See {@linkcode RulePurpose}. **Default**: `'simplify'`. */
      purpose?: RulePurpose;
      id?: string;
      onBeforeMatch?: (rule: Rule<Expr, SemiExpr, CE>, expr: Expr) => void;
      onMatch?: (
        rule: Rule<Expr, SemiExpr, CE>,
        expr: Expr,
        replace: Expr | RuleStep<Expr>
      ) => void;
    };

/** @category Rules */
export type BoxedRule<Expr = unknown, CE = unknown> = {
  readonly _tag: 'boxed-rule';

  match: undefined | Expr;

  replace: Expr | RuleReplaceFunction<Expr> | RuleFunction<Expr>;

  condition: undefined | RuleConditionFunction<Expr, CE>;

  useVariations?: boolean;
  /** Dispatch hint: this rule can only ever apply to expressions whose
   *  operator is one of these. Used to index the rule; semantics are
   *  unchanged (the rule is simply never tried on other operators). */
  operators?: ReadonlyArray<string>;
  /** How the result of this rule is treated by the simplification cost
   *  policy. See {@linkcode RulePurpose}. **Default**: `'simplify'`. */
  purpose?: RulePurpose;
  id?: string;
  onBeforeMatch?: (rule: Rule<Expr, unknown, CE>, expr: Expr) => void;
  onMatch?: (
    rule: Rule<Expr, unknown, CE>,
    expr: Expr,
    replace: Expr | RuleStep<Expr>
  ) => void;
};

/** @category Rules */
export type BoxedRuleSet<Expr = unknown, CE = unknown> = {
  rules: ReadonlyArray<BoxedRule<Expr, CE>>;
};

/**
 * The argument of `ce.assign()` can be a primitive, an expression,
 * or a function that computes an expression from arguments.
 *
 * The `options` the function receives at runtime are the evaluation driver's,
 * so they carry the `EvaluateHandlerOptions` fields (`expression`, …) even
 * though this kernel-level type — which cannot name that alias — spells out
 * only `engine`.
 *
 * @category Compute Engine
 */
export type AssignValue<Expr = unknown, SemiExpr = unknown, CE = unknown> =
  | boolean
  | number
  | bigint
  | SemiExpr
  | ((
      args: ReadonlyArray<Expr>,
      options: Partial<EvaluateOptions> & { engine: CE }
    ) => Expr)
  | undefined;

/** A lexical scope holds VALUE bindings only. Declared types live in the
 * engine-level type registry (`IComputeEngine._typeRegistry`) — one namespace
 * per engine, not scoped (`docs/TYPE-SYSTEM.md`).
 *
 * @category Definitions */
export type Scope<Binding = unknown> = {
  parent: Scope<Binding> | null;
  bindings: Map<string, Binding>;
  /** When true, auto-declarations during canonicalization are promoted to parent scope. */
  noAutoDeclare?: boolean;
  /** The names a binder operator declares in this scope — a loop or
   * comprehension index (pattern leaves included), a `Sum` index, a `D`
   * variable. Recorded by `canonicalizeBinder` (`boxed-expression/box.ts`).
   * The binder's body block gets a scope of its own UNDER this one, and a
   * `Declare` statement there that re-declares one of these names is refused
   * (`canonicalBlock`, `library/control-structures.ts`). A function
   * literal's parameters are not recorded here: they are declared in the
   * body block's own scope and known through the shadowed-parameter stack. */
  binderNames?: ReadonlySet<string>;
};

/**
 * One entry of an {@link InspectableScope}'s harvest: a name the scope owns,
 * with the type its definition carries **after** the contained parse/box has
 * run its inference.
 *
 * @category Definitions
 */
export type ScopeDeclaration<Binding = unknown> = {
  name: string;
  /** The definition's type, post-inference. For an operator definition, its
   * signature. `type.toString()` is the canonical type spelling — the stable,
   * fingerprintable form. */
  type: BoxedType;
  /** `true` when the type was auto-declared or inferred from usage rather than
   * stated by the caller (an initializer entry declared with an explicit type
   * is `false`, even if inference later narrowed it). */
  inferred: boolean;
  def: Binding;
};

/**
 * One narrowing of an **outer** definition observed while a parse/box ran
 * against an {@link InspectableScope} — the phase-1 residual of scope
 * containment: an ephemeral scope contains new *declarations*, not the
 * narrowing of declarations that already existed further up the chain.
 *
 * @category Definitions
 */
export type ScopeNarrowing<Binding = unknown> = {
  name: string;
  /** The type the definition carried when the narrowing window opened. */
  from: BoxedType;
  /** The type it carries now. */
  to: BoxedType;
  /** The narrowed definition. It is NOT one of this scope's own bindings — it
   * lives in an enclosing scope. */
  def: Binding;
};

/**
 * A {@link Scope} that can be read back after a parse or box has run against
 * it — the product of `ce.createScope()`.
 *
 * Structurally it is a plain `Scope`, so it is accepted anywhere a `Scope` is;
 * the extra methods are the supported way to decode its content (`bindings`
 * holds internal definition records whose shape is not API).
 *
 * @category Definitions
 */
export interface InspectableScope<Binding = unknown> extends Scope<Binding> {
  /** The scope's own declarations, sorted lexicographically by name.
   * The order is deterministic and independent of declare interleaving, so the
   * harvest can be fingerprinted. */
  declarations(): ReadonlyArray<ScopeDeclaration<Binding>>;

  /** Narrowings of **outer** definitions observed while contained calls ran
   * against this scope, sorted lexicographically by name. */
  narrowings(): ReadonlyArray<ScopeNarrowing<Binding>>;

  /** Release the scope's own definitions from engine-wide
   * configuration-change tracking. Idempotent. */
  dispose(): void;
}

/**
 * Where {@link InspectableScope.narrowings} captures are routed while a
 * contained parse/box is running. Set on the engine for the duration of the
 * call; `undefined` (the normal case) is the gate that keeps capture off.
 *
 * @internal
 */
export interface NarrowingSink<Binding = unknown> {
  /** @internal */
  _recordNarrowing(
    name: string,
    def: Binding,
    from: BoxedType,
    to: BoxedType
  ): void;
}

/** @category Compute Engine */
export type EvalContext<
  Expr = unknown,
  Binding = unknown,
  ValueDef = unknown,
> = {
  lexicalScope: Scope<Binding>;
  assumptions: ExpressionMapInterface<
    ReadonlyArray<FactRecord<ValueDef>>,
    Expr
  >;
  /**
   * Values `assume(x = …)` put in force for this context, keyed by the
   * definition the equality is about rather than by name — a name can be
   * bound to different definitions in different scopes.
   *
   * Copied when a context is pushed and dropped when it is popped, exactly
   * like the fact map, so an assumed value has the lifetime of the scope
   * that assumed it. Cleared by a no-argument `forget()`.
   */
  assumedValues: Map<ValueDef, Expr>;
  name: undefined | string;
  /**
   * Set when `assume()`/`forget()` modified THIS context's assumptions.
   * Popping the context then silently reverts them, so the pop must bump
   * `ce._semanticVersion` to invalidate mutation-keyed caches; a pop of
   * a clean context must not (that non-bump is what lets the
   * `Comprehension` element memo survive unrelated scoped evaluations).
   */
  _assumptionsDirty?: boolean;
  /**
   * The engine's `_anyVersion`/`_semanticVersion`/`_worldVersion` observed
   * when this context was pushed. The pop compares them against the current
   * versions: if NO state event advanced ANY of the three axes while the
   * context was on the stack (and its assumptions are clean), the pop is a
   * provable no-op revert — nothing happened inside that a version-keyed
   * cache could have observed — so it is emitted as
   * `scope-pop {clean: true}`, which does not advance `any`. All three
   * axes must be checked, not just `any`: a scoped operator redefinition
   * emits `redefine`, which advances `semantic`+`world` but NOT `any`, yet
   * ends the local operator's visibility at the pop — an `any`-keyed cache
   * filled inside (e.g. the operator-name pool) must not survive it.
   * Without the clean-pop carve-out, every read-only scoped probe (a
   * `Comprehension` count/finiteness scan, a lazy-collection walk) retired
   * every type cache engine-wide, and type derivation over an expression
   * referencing a comprehension-bound name recomputed the whole subtree
   * per node (Tycho item 181: one canonical box emitted 872K clean pops
   * and 1.85M wasted type recomputes).
   */
  _anyVersionAtPush?: number;
  /** See `_anyVersionAtPush` — the `semantic` half of the same stamp. */
  _semanticVersionAtPush?: number;
  /** See `_anyVersionAtPush` — the `world` half of the same stamp. */
  _worldVersionAtPush?: number;
  /**
   * Set on the frame of a call of a function literal whose scope holds the
   * VALUES of the parameters (`function-utils.ts`). They were declared
   * before the push, so the stamps above do not see them. The nodes of the
   * literal's body read those values by name through this scope, and cache
   * answers derived from them (the sign of `x + 1`) keyed on the `any` axis.
   * So the pop of such a frame is never clean: it advances `any`, or the
   * answer of the call would be served after it returns.
   */
  _bindsValues?: boolean;
  /**
   * The value definitions that this frame counts as a holder of
   * (`_holders` of the definition, `countHolders` in `engine-scope.ts`): the
   * ones its scope held at the push, and the ones declared into its scope
   * while it is live. The discard of the frame uncounts exactly these.
   * Absent when the frame is not counted.
   */
  _countedDefs?: Set<object>;
  /** Set when `discardEvalContext` has discarded this frame. */
  _discarded?: true;
  /** Set on the temporary context of `inScope`, which is popped without
   * `discardEvalContext`: it is never counted (`countHolders`). */
  _uncounted?: true;
};
