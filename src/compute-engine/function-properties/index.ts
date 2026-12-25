// Analytic-property metadata store
// (ROADMAP item 7; Fungrim Feature E, docs/fungrim/FUNGRIM.md §4.E).
//
// Per-operator analytic properties — poles, zeros, branch points/cuts,
// residues, holomorphic/meromorphic domains — translated from the Fungrim
// corpus and compiled to `function-properties-data.json` by
// `scripts/fungrim/compile-properties.ts`. The data ships in the core bundle.
//
//  - `ce.functionProperties(name)` exposes the records for an operator, with
//    convenience accessors that box the common set-valued properties lazily.
//  - `applyPoleOverride` lets the numeric evaluator return `ComplexInfinity`
//    when `f(z).N()` lands on a known pole and the kernel could not resolve a
//    value (NaN / still-symbolic) — see `BoxedFunction._computeValue`.
//
// The real-domain rewrite gate also consults the current mathematical facts.

import dataJson from './function-properties-data.json';

import type { IComputeEngine } from '../types-engine.js';
import type { Expression, ExpressionInput } from '../types-expression.js';
import {
  isNonRealForRealOperands,
  isRealForComplexOperands,
  newDomainFacts,
} from '../boxed-expression/branch-exponents.js';
import { staticFact } from '../boxed-expression/static-fact.js';
import { typeWithFacts } from '../boxed-expression/constraint-subject.js';
import {
  hasInferredType,
  isFunction,
  isNumber,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import { isNonRealNumber } from '../../common/type/utils.js';
import { isSubtype } from '../../common/type/subtype.js';
import type { Type } from '../../common/type/types.js';
import { BARE_SET_STRUCTURAL_TYPE } from '../../common/type/primitive.js';
import type { FunctionProperties, FunctionPropertyRecord } from './types.js';

export type { FunctionProperties, FunctionPropertyRecord } from './types.js';

interface PropertyArtifact {
  manifest: unknown;
  operators: Record<string, FunctionPropertyRecord[]>;
}

const DATA = dataJson as unknown as PropertyArtifact;

class FunctionPropertiesImpl implements FunctionProperties {
  private readonly _cache = new Map<string, Expression | undefined>();

  constructor(
    private readonly ce: IComputeEngine,
    readonly operator: string,
    readonly entries: readonly FunctionPropertyRecord[]
  ) {}

  // Box the given field of the unconditional record of `property` (prefer a
  // record with no assumptions/condition; fall back to the first one). Cached.
  private boxed(
    property: string,
    field: 'value' | 'domain'
  ): Expression | undefined {
    const key = `${property}:${field}`;
    const cached = this._cache.get(key);
    if (cached !== undefined || this._cache.has(key)) return cached;

    const rec =
      this.entries.find(
        (e) =>
          e.property === property &&
          e.assumptions == null &&
          e.condition == null
      ) ?? this.entries.find((e) => e.property === property);

    let result: Expression | undefined = undefined;
    const raw = rec?.[field];
    if (raw != null) {
      try {
        const b = this.ce.expr(raw);
        if (b.isValid) result = b;
      } catch {
        result = undefined;
      }
    }
    this._cache.set(key, result);
    return result;
  }

  get poles() {
    return this.boxed('Poles', 'value');
  }
  get zeros() {
    return this.boxed('Zeros', 'value');
  }
  get branchPoints() {
    return this.boxed('BranchPoints', 'value');
  }
  get branchCuts() {
    return this.boxed('BranchCuts', 'value');
  }
  get essentialSingularities() {
    return this.boxed('EssentialSingularities', 'value');
  }
  get holomorphicDomain() {
    return this.boxed('IsHolomorphic', 'domain');
  }

  get isMeromorphic(): boolean | undefined {
    // The corpus encodes meromorphy as an `IsMeromorphic` record asserting a
    // domain (value is null); its mere presence is the affirmative.
    return this.entries.some((e) => e.property === 'IsMeromorphic')
      ? true
      : undefined;
  }
}

// Per-engine cache of property views (boxing is engine-specific).
const STORE = new WeakMap<IComputeEngine, Map<string, FunctionProperties>>();

/** Return the analytic properties of `name`, or undefined if none are known.
 * Backs `ce.functionProperties(name)`. */
export function getFunctionProperties(
  ce: IComputeEngine,
  name: string
): FunctionProperties | undefined {
  const records = DATA.operators[name];
  if (!records || records.length === 0) return undefined;

  let cache = STORE.get(ce);
  if (!cache) {
    cache = new Map();
    STORE.set(ce, cache);
  }
  let props = cache.get(name);
  if (!props) {
    props = new FunctionPropertiesImpl(ce, name, records);
    cache.set(name, props);
  }
  return props;
}

// Operators that carry at least one BranchCuts record — a cheap gate so
// `onBranchCut` only does membership work for functions that have branch cuts.
const BRANCH_CUT_OPERATORS: ReadonlySet<string> = new Set(
  Object.keys(DATA.operators).filter((op) =>
    DATA.operators[op].some((r) => r.property === 'BranchCuts')
  )
);

/**
 * Three-valued branch-cut test (policy D3). Reports whether `arg` lies on a
 * branch cut of `operator`, per the store's `BranchCuts` record (ROADMAP
 * item 7a). Used to block simplification rewrites that would cross a branch
 * cut — e.g. `ln(bⁿ) → n·ln(b)` is unsound when `b` is on the negative real
 * axis (`ln((-2)³) ≠ 3·ln(-2)`, they differ by `2πi`).
 *
 * A `BranchCuts` value is a `Set` of cut regions (e.g. `Ln` ⇒
 * `Set(Interval(Open(-oo), 0))`); `arg` is on a cut when it is a member of any
 * region.
 *
 * Returns:
 *   - `true`      — `arg` is provably on a cut region.
 *   - `false`     — `arg` is provably off *every* cut region (or the operator
 *                   has no branch cuts at all).
 *   - `undefined` — membership is undecidable for at least one region.
 *
 * IMPORTANT (D3): call sites must compare `=== false` (provably off the cut)
 * or `=== true` (provably on it) and must never negate the result — the old
 * two-valued form collapsed "unknown" into "off the cut", which turned
 * `!onBranchCut(...)` into a fail-*open* guard.
 */
export function onBranchCut(
  ce: IComputeEngine,
  operator: string,
  arg: Expression
): boolean | undefined {
  // No branch cuts at all ⇒ `arg` is provably not on any cut.
  if (!BRANCH_CUT_OPERATORS.has(operator)) return false;
  const cuts = getFunctionProperties(ce, operator)?.branchCuts;
  // The operator declares branch cuts but the record could not be boxed ⇒
  // undecidable.
  if (cuts === undefined) return undefined;

  // The value is a Set of cut regions; test membership in each region. (A bare
  // region — not wrapped in a Set — is treated as a single region.)
  const setOps = (cuts as { ops?: ReadonlyArray<Expression> }).ops;
  const regions =
    cuts.operator === 'Set' && setOps !== undefined ? setOps : [cuts];

  // Three-valued membership across regions: `true` on the first provable
  // member; otherwise `false` only when provably off *every* region, else
  // `undefined` if any region's membership is undecidable.
  let allProvablyOff = true;
  for (const region of regions) {
    let member: boolean | undefined;
    try {
      const r = ce.function('Element', [arg, region]).evaluate().valueOf();
      if (r === true) member = true;
      else if (r === false) member = false;
      else member = undefined;
    } catch {
      member = undefined;
    }
    if (member === true) return true;
    if (member !== false) allProvablyOff = false;
  }
  return allProvablyOff ? false : undefined;
}

/**
 * Eligibility gate for **real-only** simplification rewrites (policy D4).
 *
 * Rewrites that are valid only on the reals — `√(x²) → |x|`, `|x²| → x²`,
 * `|x|² → x²`, `ln(x^{2k}) → 2k·ln|x|` — must not fire when the operand was
 * *declared* (or provably inferred) a complex or imaginary type. Although
 * `complex ⊇ real`, an explicit `complex`/`imaginary` declaration signals a
 * *general* complex value, so these rewrites bail on it (e.g.
 * `z: complex ⇒ √(z²)` stays `√(z²)`, not `|z|`, since `√(i²) = i ≠ 1`).
 *
 * *Unconstrained* symbols (type `unknown`) — and composite expressions of them
 * (`x·y`, `x+1`, which the engine types `number`) — keep the
 * documented generic-real convention and remain eligible.
 *
 * Detection is by **type**, not by `isExtendedReal`. That predicate is
 * three-valued for functions as well as symbols, so a composite expression of
 * unconstrained symbols answers `undefined` rather than `true`: `x·y` and
 * `ln(x)` both type `number`, which is not below the extended real line.
 * Gating on it would therefore need a decision about the
 * `undefined` case, and treating `undefined` as "bail" would drop the
 * generic-real convention on `ln(x³) → 3·ln(x)` and friends. A type that
 * matches `complex` but not `real` is a two-valued test that reliably
 * identifies declared/inferred complex operands, which is what D4 targets.
 * When every symbol is declared, an infinity in the type does not count
 * (`isNonRealByType()`): `ln(r)` of a real `r` is not eligible.
 *
 * That convention does not apply to a composite expression that holds a
 * non-real constant or a symbol of a complex type: `x + i` is typed `number`
 * too, and it is not real for any real `x`, so `√((x+i)²)` is not `|x+i|`.
 * Nor does it apply to `x + ln(r)`, with `r` declared `real`. A part that is
 * real, such as `|x+i|`, does not count.
 *
 * A set or a string is not a number either: `|w|` of a symbol that holds a
 * string is its length, so `|w|² → w²` would give an error.
 *
 * @returns `false` (bail) when `x`'s type admits genuinely non-real complex
 *   values — that is, `complex` or `imaginary` — when a part of `x` does, or
 *   when it is a set or a string; `true` otherwise.
 */
export function isEligibleRealRewrite(x: Expression): boolean {
  if (!isEligibleByType(x)) return false;
  if (!isFunction(x) || x.isExtendedReal === true) return true;
  const seen = new Map<Expression, Parts>();
  return !partsOf(x, seen).nonReal && !holdsNonRealFunction(x, seen, false);
}

/** The part of `isEligibleRealRewrite()` that reads only the type of `x`, for a
 * caller that visits the operands itself. */
export function isEligibleByType(x: Expression): boolean {
  // The test of a set or a string is the one of `isCardinalityOperand`
  // (`collection-utils.ts`). `never` matches every type, and stays eligible.
  const type = x.type;
  if (
    !type.matches('never') &&
    (type.matches(BARE_SET_STRUCTURAL_TYPE) || type.matches('string'))
  )
    return false;
  return !isNonRealByType(x, typeWithFacts(x).type);
}

const COMPLEX_OR_INFINITY: Type = Object.freeze({
  kind: 'union',
  types: ['complex', 'infinity'],
}) as Type;

const REAL_OR_INFINITY: Type = Object.freeze({
  kind: 'union',
  types: ['real', 'infinity'],
}) as Type;

/**
 * Is `t`, the type of `x`, a complex type that is not a real one? An infinity
 * in the type does not count: `ln(r)` of a real `r` is typed
 * `complex | signed_infinity`, and it is not real for a negative `r`. The type
 * `number` answers `false`.
 *
 * A type with an infinity can also come from a symbol that is not declared:
 * `|x|` gives `x` the type of the parameter of `Abs`, `complex | infinity`.
 * Such a symbol stands for a real number, so `x` and `x + 1` answer `false`.
 */
function isNonRealByType(x: Expression, t: Readonly<Type>): boolean {
  if (isNonRealNumber(t)) return true;
  return isNonRealOrInfinite(t) && !hasUndeclaredSymbol(x, new Set());
}

/** Is `t` a complex type that is not a real one, when its infinities do not
 * count? */
function isNonRealOrInfinite(t: Readonly<Type>): boolean {
  return (
    isSubtype(t as Type, COMPLEX_OR_INFINITY) &&
    !isSubtype(t as Type, REAL_OR_INFINITY)
  );
}

/** Does `x` hold a symbol with no declared type? A value does not count,
 * because `simplify()` hides the values of the variables. */
function hasUndeclaredSymbol(x: Expression, seen: Set<Expression>): boolean {
  if (isSymbol(x)) return hasInferredType(x);
  if (!isFunction(x) || seen.has(x)) return false;
  seen.add(x);
  return x.ops.some((op) => hasUndeclaredSymbol(op, seen));
}

/**
 * Can `x` have a non-real value for real values of its variables? A symbol
 * that is not declared stands for a real number, but `ln(x)`, `√x` and
 * `x^(3/2)` are not real for a negative `x`, also when their type is
 * `number`. An operand of a part that is real (`|ln(x)|`) does not count.
 */
export function mayBeNonReal(x: Expression): boolean {
  if (!isEligibleByType(x)) return true;
  if (!isFunction(x) || x.isExtendedReal === true) return false;
  const seen = new Map<Expression, Parts>();
  return partsOf(x, seen).nonReal || holdsNonRealFunction(x, seen, true);
}

/**
 * Does `x` hold a function that is not real for some values of its declared
 * symbols, such as `ln(t)` with `t` declared `real | nan`? The type `number` of
 * such a function does not tell it. An operand of a part that is real does not
 * count. A function that holds a symbol with no declared type is tested only
 * when `generic` is true: `ln(x)` stands for a real number in most rewrites.
 *
 * `parts` is the result of `partsOf()` for `x`. The values of the variables
 * are hidden once for each operand whose symbols are all declared, because an
 * assignment can change them.
 */
function holdsNonRealFunction(
  x: Expression,
  parts: ReadonlyMap<Expression, Parts>,
  generic: boolean
): boolean {
  const seen = new Set<Expression>();
  const visit = (x: Expression): boolean => {
    if (!isFunction(x) || x.isExtendedReal === true || seen.has(x))
      return false;
    seen.add(x);
    const declared = parts.get(x)?.undeclared === false;
    // With a constant whose value reads a variable, each function is tested
    // alone, because the constant does not matter to `d + ln(p)`
    if (declared && parts.get(x)?.undecided === false)
      return staticFact(x, isRealByDomains) !== true;
    return (
      ((declared || generic) && isNonRealForRealOperands(x)) ||
      x.ops.some(visit)
    );
  };
  return visit(x);
}

/** Are all the functions of `x` real, for the domains of their operands? */
function isRealByDomains(x: Expression): boolean {
  const facts = newDomainFacts();
  const known = new Map<Expression, boolean>();
  const visit = (x: Expression): boolean => {
    if (!isFunction(x)) return true;
    let real = known.get(x);
    if (real !== undefined) return real;
    // The operands are read first, so that each type is computed from the types
    // of the operands with no deep recursion
    const operandsAreReal = x.ops.every(visit);
    real =
      x.isExtendedReal === true ||
      (!isNonRealForRealOperands(x, facts) &&
        // `|ln(t)|` is real, also when `ln(t)` is not
        (operandsAreReal || isRealForComplexOperands(x)));
    known.set(x, real);
    return real;
  };
  return visit(x);
}

/** What `partsOf()` finds in an expression and in its operands. */
type Parts = {
  nonReal: boolean;
  undeclared: boolean;
  /** The expression holds a constant whose value reads a variable, so
   * `staticFact()` gives no answer for it. */
  undecided: boolean;
};

/**
 * Whether `x` holds a symbol with no declared type, and whether it holds a
 * part that is not real: a constant (`i`, `√(-2)`), a symbol of a complex type
 * or a function of declared symbols (`ln(r)`, with a real `r`). An operand that
 * is real (`Abs(x + i)`) does not count. An expression with an undeclared
 * symbol is not tested by its type: `√x` can be typed `complex` for an `x` of
 * unknown sign.
 *
 * `seen` holds the result for each function expression, so that one walk reads
 * a shared operand once.
 */
function partsOf(x: Expression, seen: Map<Expression, Parts>): Parts {
  if (!isFunction(x))
    return {
      nonReal:
        (isSymbol(x) || isNumber(x)) &&
        isNonRealByType(x, typeWithFacts(x).type),
      undeclared: isSymbol(x) && hasInferredType(x),
      undecided:
        isSymbol(x) &&
        x.valueDefinition?.isConstant === true &&
        staticFact(x, () => true) === undefined,
    };
  const known = seen.get(x);
  if (known !== undefined) return known;
  // `f(r)` with `f` not declared stands for a real number, as a symbol does
  const parts: Parts = {
    nonReal: false,
    undeclared: x.type.isUnknown,
    undecided: false,
  };
  for (const op of x.ops) {
    const { nonReal, undeclared, undecided } = partsOf(op, seen);
    parts.nonReal ||= nonReal;
    parts.undeclared ||= undeclared;
    parts.undecided ||= undecided;
  }
  if (x.isExtendedReal === true) parts.nonReal = false;
  else if (!parts.undeclared && isNonRealOrInfinite(x.type.type))
    // The type with the facts costs a walk of `x`, so it is read last
    parts.nonReal ||= isNonRealOrInfinite(typeWithFacts(x).type);
  seen.set(x, parts);
  return parts;
}

// Operators that carry at least one Poles record — a cheap gate so the numeric
// evaluator only does membership work for functions that can have poles.
const POLE_OPERATORS: ReadonlySet<string> = new Set(
  Object.keys(DATA.operators).filter((op) =>
    DATA.operators[op].some((r) => r.property === 'Poles')
  )
);

function isOnPoleSet(
  ce: IComputeEngine,
  arg: Expression,
  value: ExpressionInput
): boolean {
  // Explicit finite pole set `["Set", e1, e2, ...]` (empty set `["Set"]` ⇒
  // no poles): membership by structural equality.
  if (Array.isArray(value) && value[0] === 'Set') {
    for (let i = 1; i < value.length; i++)
      if (arg.isSame(ce.expr(value[i] as ExpressionInput))) return true;
    return false;
  }
  // Named set / domain (e.g. `NonPositiveIntegers`): require a definitive
  // positive membership (fail-closed on unknown / symbolic args — an
  // unresolved `Element(...)` has a string `valueOf`, never `true`).
  try {
    return (
      ce
        .function('Element', [arg, ce.expr(value)])
        .evaluate()
        .valueOf() === true
    );
  } catch {
    return false;
  }
}

// True when an operand of `operator(ops...)` lands on a known pole. Only the
// unconditional, single-argument, membership-style Poles records are consulted
// (parametric ones — Weierstrass lattices, Dirichlet-L `Which`, ... — are left
// to `entries`).
function argOnPole(
  ce: IComputeEngine,
  operator: string,
  ops: ReadonlyArray<Expression>
): boolean {
  const records = DATA.operators[operator];
  if (!records) return false;
  for (const r of records) {
    if (r.property !== 'Poles') continue;
    if (r.assumptions != null || r.condition != null) continue;
    if (r.value == null || r.argIndex == null) continue;
    // A record describes one arity of the operator (`["Gamma", "z"]`); it
    // says nothing about another arity with the same name. The incomplete
    // gamma function Γ(s, x) is entire in s for x ≠ 0, so the poles of
    // Γ(s) at s = 0, −1, −2, … are not poles of Γ(s, x).
    if (Array.isArray(r.expr) && r.expr.length - 1 !== ops.length) continue;
    const arg = ops[r.argIndex];
    if (arg !== undefined && isOnPoleSet(ce, arg, r.value)) return true;
  }
  return false;
}

/**
 * Pole-aware numeric evaluation. When `operator(ops...)` is evaluated
 * numerically and an operand lands on a known pole, the value is
 * `ComplexInfinity`. Only a result the kernel could not resolve (NaN or
 * still-symbolic) is overridden — a kernel that already returns a finite value
 * or a directed/complex infinity is kept untouched (so e.g. `Gamma`'s `~oo`
 * and `Zeta(1)`'s `+oo` are preserved, while `Digamma(-2).N()`'s NaN becomes
 * `~oo`). Called by `BoxedFunction._computeValue` under `numericApproximation`.
 */
export function applyPoleOverride(
  ce: IComputeEngine,
  operator: string,
  ops: ReadonlyArray<Expression>,
  result: Expression
): Expression {
  if (!POLE_OPERATORS.has(operator)) return result;
  const needsOverride =
    result.isNaN === true ||
    (result.isFinite !== true && result.isInfinity !== true);
  if (!needsOverride) return result;
  return argOnPole(ce, operator, ops) ? ce.ComplexInfinity : result;
}
