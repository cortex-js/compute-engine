import {
  EXTENDED_REAL_TYPE,
  SIGNED_INFINITY_TYPE,
  INDEXED_COLLECTION_SHAPE_TYPE,
  NUMERIC_TYPES_SET,
} from '../../common/type/primitive.js';
import type { OperandDescriptor, Sign } from '../global-types.js';
import type {
  ListType,
  NumericPrimitiveType,
  Type,
} from '../../common/type/types.js';
import { isSubtype, tensorOf } from '../../common/type/subtype.js';
import { factsOf, isStableType } from '../../common/type/facts.js';
import {
  absRange,
  attachInterval,
  intervalOfType,
  type Interval,
} from '../numerics/interval-arithmetic.js';
import { parseType } from '../../common/type/parse.js';
import { openTriggerBroadcastType } from '../boxed-expression/broadcast-lift-type.js';
import {
  collectionElementType,
  indexElementType,
  openDepthScalarArms,
  resolveTypeAlias,
  stripNumericRanges,
  unfoldAliasOnDescent,
  widen,
  type AliasDescent,
} from '../../common/type/utils.js';
import { reduceType } from '../../common/type/reduce.js';
import { withoutNothing } from '../../common/type/omission.js';
import { describeType } from '../boxed-expression/operand-descriptor.js';
import { rangeElementsAsLists } from '../collection-utils.js';
import {
  negativeSign,
  nonNegativeSign,
  nonPositiveSign,
  positiveSign,
} from '../boxed-expression/sgn.js';

/**
 * The shared type-handler helpers.
 *
 * A type handler receives an `OperandDescriptor` per operand instead of
 * the operand expression, so it can neither declare, canonicalize nor
 * evaluate anything while deriving a type. The helpers below are shared by
 * the numeric families (`arithmetic`, `trigonometry`, `special-functions`,
 * `statistics`). They replaced expression-taking helpers of the same names
 * when type handlers moved to descriptors.
 *
 * A descriptor carries strictly less than an expression, in three places
 * that matter here (they are the reason several helpers below are wider
 * than the expression-taking helpers they replaced):
 *
 * - The sign of a function APPLICATION comes only from that application's
 *   result type. The operator `sgn` handlers are never invoked while a type
 *   is derived, so a compound whose sign only a `sgn` handler knows —
 *   `Sqrt(Abs(x))`, `Negate(Floor(Abs(x)))` — answers `undefined` where the
 *   expression channel answered `non-negative` / `non-positive`.
 * - An assumption's magnitude bound reaches the descriptor through the
 *   symbol's refined TYPE, strictness included (`assume(x > 2)` refines
 *   to `real<2<..>`; a bound no machine number represents, like `1/3`,
 *   is rounded outward and closed). A bound on a PART of a symbol
 *   (`Re(s) > 1`) has no type slot and stays undecided here.
 * - Equality and ordering against an arbitrary constant are decided here
 *   from the operand's ranged type, its assumption bounds, and, for a
 *   number literal, its value type. There is no evaluation, so a compound
 *   whose value only evaluation would reveal stays undecided.
 *
 * In every branch below, a proof that the descriptor cannot reach must
 * steer the claim toward the WIDER type. Where it would steer narrower the
 * branch is marked, because a narrower claim is unsound with respect to the
 * expression-shape baseline.
 *
 * These helpers follow the same **non-finite typing convention** as their
 * expression-shape twins (documented in `ARCHITECTURE.md`, § "Non-finite
 * typing convention for type handlers"):
 *
 * - Claim `+oo | -oo` — the signed pair `+∞`, `−∞` — only when the
 *   value is PROVABLY one of them (e.g. `Ln(0) = −∞`,
 *   `±∞ · (provably non-zero reals)`).
 * - When a non-finite value (`±∞`, `~oo`) or NaN is merely POSSIBLE, claim
 *   the top type `number` — never `+oo | -oo` speculatively, and
 *   never a finite type. `number` is the only claim that admits `~oo` and
 *   NaN together with the finite values.
 * - Every bare numeric name (`integer`, `rational`, `real`, `complex`)
 *   means a FINITE value, so an operand whose type is one of them needs no
 *   separate finiteness proof. A gate that must also admit `±∞` spells the
 *   question `EXTENDED_REAL_TYPE` (`common/type/primitive.ts`). Zero-ness,
 *   by contrast, must be *proven* absent (via the sign) for claims that
 *   depend on it.
 */

/**
 * The join of the FINITE complex numbers with the two signed infinities.
 * A log-like head whose argument's sign is unknown reaches exactly this set
 * — `ln(x)` is real for x > 0, `−∞` at x = 0, and finite complex for x < 0
 * — and the bare name `complex` cannot carry the pole because it denotes
 * the finite complex numbers alone. Parsed once at module load.
 */
export const COMPLEX_OR_SIGNED_INFINITY_TYPE = parseType('complex | +oo | -oo');
const COMPLEX_OR_INFINITY_OR_NAN_TYPE = parseType('complex | infinity | nan');

/**
 * The join of the non-negative FINITE reals with the two signed infinities.
 * A magnitude `|x|` whose operand the type channel cannot prove finite
 * reaches exactly this set: the value is a non-negative real when the
 * operand is finite, and `+∞` when it is not. The bare name `real` denotes
 * the finite reals alone, so it cannot carry the `+∞` on its own, and the
 * union keeps the finite half tight instead of falling back to `number`.
 * Parsed once at module load.
 */
const NON_NEGATIVE_REAL_OR_SIGNED_INFINITY_TYPE = parseType(
  'real<0..> | +oo | -oo'
);

/**
 * The finite reals with the unsigned infinity `~oo`: the values of a
 * real-valued function with poles where the value is `~oo` (`Gamma(-1)`,
 * `Digamma(0)`), for an argument that can land on a pole. Parsed once at
 * module load.
 */
export const REAL_OR_COMPLEX_INFINITY_TYPE = parseType('real | ~oo');

/**
 * The sign of an operand as a `'types'`-shape handler may read it.
 *
 * The descriptor already computed the audited pure-source cascade: the
 * value channel first (a number literal's value, a symbol's held numeric
 * value, an assumption recorded by `ce.assume`), then the sign the type
 * itself proves (a literal's value type, a ranged declaration such as
 * `assume(x > 0)` produces, a ranged result type such as `Abs`'s
 * `real<0..>`). Handlers combine this with the `Sign` predicates
 * (`positiveSign(operandSgn(d)) === true`), exactly as the expression-shape
 * helpers do.
 *
 * What is missing relative to the expression channel is the operator `sgn`
 * handlers: a compound whose sign is known only to its head's `sgn` handler
 * and whose result type carries no range answers `undefined` here.
 */
export function operandSgn(d: OperandDescriptor): Sign | undefined {
  return d.facts.sgn;
}

/**
 * The type a `broadcastable` operator's `type` handler must gate on for ONE
 * SCALAR element of its operand.
 *
 * A broadcastable operator applied to a collection is mapped over it, and the
 * result-typing call site re-adds the operand's entire lifted shape around
 * whatever the handler returns — so the handler's job is to describe a single
 * scalar, and its gates must read the fully unwrapped element type. Gating on
 * the collection type itself would decide every question the wrong way
 * (`list<real>` is not a subtype of `real`), and unwrapping only ONE
 * rank would do the same for every operand of rank two or more: one unwrap of
 * `matrix<real^(2x2)>` yields the ROW type `list<real^2>`, which proves
 * nothing about a scalar either. Broadcast is elementwise all the way down,
 * so the unwrapping is too.
 *
 * The loop stops on any type that is not a collection — that includes a
 * collection whose element type is unknown, which answers with a type no
 * narrowing gate proves, so the handler falls back to its wide claim. It also
 * stops on a type that is its own element type, so a self-referential element
 * type cannot spin here.
 *
 * A `broadcastable<T>` operand is unwrapped as well. Its `collection` fact is
 * `undefined` — the type abbreviates the union `T | list<T>`,
 * so whether the operand IS a collection is exactly what is not yet known —
 * but either way the handler still describes one element, and the call site
 * still re-wraps.
 *
 * Scalar operands pass through unchanged, so this is safe to apply
 * unconditionally in a broadcastable operator's handler.
 *
 * The premise that the call site re-wraps the shape holds for INDEXED
 * collections — lists, vectors, matrices — which are what broadcast maps
 * over. `collectionElementType` descends more than that: it also yields an
 * element type for tuples, sets, dictionaries, records and strings, which
 * broadcast does NOT map over, so nothing re-wraps their shape and the
 * handler's scalar claim is returned as the whole result. `Sinc(Tuple(1,2))`
 * therefore types `real` while staying symbolic. That is the same
 * answer the retired constant handler gave, so it is kept deliberately
 * rather than corrected here; changing it belongs with the broadcast call
 * site, which is what decides which operand shapes are lifted.
 */
export function broadcastOperandType(x: OperandDescriptor): Type {
  let t = x.type;
  // A tuple is not a collection, and no function maps over it
  // (`docs/plans/2026-12-10-tuple-is-a-point.md`): a call with a tuple at a
  // parameter that does not admit one is typed `error` before this is read
  // (`tupleOperandRefused`). The cells of a tuple are still read here, as
  // the point arithmetic combines them.
  if (
    x.facts.collection !== true &&
    !factsOf(x.type).tupleShaped &&
    !isBroadcastableType(t)
  )
    return t;
  while (true) {
    // The broadcast maps over the CELLS of its operand. For a
    // `broadcastable<T>` those are `T`, and for a tensor of unknown rank
    // (`tensor<U>`, whose `dimensions` is `null`) they are `U`:
    // `collectionElementType` answers what one index returns instead
    // (`T | tensor<T>`), which is not what the handler sees per cell, and
    // a walk through it would carry a `tensor` arm into every result
    // (`2h(x) - 1` typed `broadcastable<number | tensor>`).
    const r = resolveTypeAlias(t);
    if (
      typeof r !== 'string' &&
      (r.kind === 'broadcastable' ||
        (r.kind === 'list' && r.dimensions === null))
    ) {
      t = r.elements;
      continue;
    }
    const elements = collectionElementType(t);
    if (elements === undefined || elements === t) return t;
    t = elements;
  }
}

/** Is this the `broadcastable<T>` type constructor? */
function isBroadcastableType(t: Type): boolean {
  return typeof t === 'object' && t.kind === 'broadcastable';
}

/**
 * Is this descriptor a number LITERAL? The structural view answers `number`
 * for a literal and nothing else, which is the population `isNumber(x)`
 * selects on an expression. A synthetic descriptor (built from a type
 * alone, with no structural view) answers `false`, which routes it exactly
 * as a SYMBOL of the same type — the population a type-only descriptor
 * stands for.
 *
 * That is not the same as saying every literal-only fast path below is a
 * narrowing one, so that declining always widens. Most are: a value
 * decides a magnitude (`boundedInverseTrigType`) or a parity
 * (`operandIsEven`) the type cannot, and declining loses precision only.
 * But the non-literal route can also run gates a literal never reaches,
 * and one of those gates reads a fact a synthetic descriptor lacks — see
 * the marking on the `facts.closed` gate in `poleReciprocalType`.
 */
function isNumberLiteral(d: OperandDescriptor): boolean {
  return d.structureOf?.()?.kind === 'number';
}

/** The machine value a value type or a singleton range carries, if any. */
function valueOfType(t: Type): number | undefined {
  if (typeof t === 'string') return undefined;
  if (t.kind === 'value' && typeof t.value === 'number') return t.value;
  if (
    t.kind === 'numeric' &&
    typeof t.lower === 'number' &&
    t.lower === t.upper
  )
    return t.lower;
  return undefined;
}

/**
 * The type of `N(x)` and `.N()` for an operand `x` of type `type`: each
 * rational member becomes a real, with its range, also inside a list, a set,
 * a tuple, a dictionary or a record. A numeric evaluation gives a float for an exact rational, and a
 * float is not a rational (`0.5 <: rational` is false, `docs/TYPE-SYSTEM.md`):
 * `N(1/3)` is `real<0.33..0.34>`, and `N([1/3, 2])` is `vector<real^2>`.
 *
 * An integer member stays an integer: `N(5)` gives a float with the value 5,
 * whose type is the value `5`. Any other member is kept. A symbol with no value
 * stays a symbol under `N`, and a rational is a real, so the type holds it.
 * A rational inside an intersection (`rational & !0`) is kept too.
 */
export function numericApproximationType(type: Type, depth = 0): Type {
  // A transparent alias that refers to itself has no end: past this depth
  // the type is kept, and a rational in it stays rational.
  if (depth > 16) return type;
  const t = resolveTypeAlias(type);
  const recur = (x: Type): Type => numericApproximationType(x, depth + 1);
  if (t === 'rational') return 'real';
  if (typeof t === 'string') return type;
  switch (t.kind) {
    case 'numeric':
      return t.type === 'rational' ? { ...t, type: 'real' } : type;
    case 'union': {
      const types = t.types.map(recur);
      return types.every((x, i) => x === t.types[i])
        ? type
        : reduceType({ kind: 'union', types });
    }
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable': {
      const elements = recur(t.elements);
      return elements === t.elements ? type : ({ ...t, elements } as Type);
    }
    case 'tuple': {
      const elements = t.elements.map((e) => ({ ...e, type: recur(e.type) }));
      return elements.every((e, i) => e.type === t.elements[i].type)
        ? type
        : { ...t, elements };
    }
    case 'dictionary': {
      const values = recur(t.values);
      return values === t.values ? type : { ...t, values };
    }
    case 'record': {
      const elements = Object.fromEntries(
        Object.entries(t.elements).map(([k, v]) => [k, recur(v)])
      );
      return Object.keys(elements).every((k) => elements[k] === t.elements[k])
        ? type
        : { ...t, elements };
    }
    default:
      return type;
  }
}

/**
 * The machine value carried by a number literal's handler-visible type: a
 * value type's value, or a singleton range's bound. `undefined` for
 * symbols, compound expressions, and literals whose exact value no machine
 * number holds (`1/3`, `√2`, a bigint beyond ±2⁵³ — those carry only their
 * sign).
 *
 * The literal gate matters: a descriptor's type is the operand's
 * handler-visible type, so a SYMBOL declared with a singleton range
 * (`real<2..2>`) also carries a value here, where the expression-shape
 * helper — which reads a number literal's `_literalType` and nothing else —
 * answers `undefined`. Gating on the structural view keeps the two
 * answering the same thing. Code that wants the symbol's bound too should
 * use the bounds helpers below, which are explicit about reading the type.
 */
export function operandLiteralValue(d: OperandDescriptor): number | undefined {
  if (!isNumberLiteral(d)) return undefined;
  return valueOfType(d.type);
}

/**
 * Is this operand's value a provably even (or odd) integer?
 *
 * Only the literal-value channel answers: there is no even/odd type, so a
 * symbol's parity — which the expression-shape twin could get from
 * `x.isEven` consulting the assumptions system and the value of a held
 * expression — is not reachable from a descriptor. Every consumer of this
 * helper branches on `=== true`, so the lost proof widens the claim.
 */
export function operandIsEven(d: OperandDescriptor): boolean | undefined {
  const v = operandLiteralValue(d);
  if (v !== undefined && Number.isInteger(v)) return v % 2 === 0;
  return undefined;
}

export function operandIsOdd(d: OperandDescriptor): boolean | undefined {
  const even = operandIsEven(d);
  return even === undefined ? undefined : !even;
}

/**
 * Is this operand a provably non-finite NUMBER (`±∞`, `~oo` or NaN)?
 *
 * The descriptor twin of `provablyNonFiniteNumber`
 * (`boxed-expression/numerics.ts`): `facts.finite` is `false` only when a
 * pure source proved the operand is a number that is not finite — a
 * `+oo | -oo` type, a `±∞`/NaN literal, or a symbol holding such a
 * value behind a wider declaration. It is never `false` merely because the
 * operand is not a number at all (a tuple, a list, a `set | number` union),
 * which is the conflation the expression-shape helper has to exclude with
 * an extra `type.matches('number')` qualifier.
 */
export function operandNonFiniteNumber(d: OperandDescriptor): boolean {
  return d.facts.finite === false;
}

/**
 * May this operand be NaN, as far as the descriptor can tell?
 *
 * A descriptor carries a FACT, not a type: `facts.finite` is `false` and
 * `facts.sgn` is `unsigned` for NaN and for complex infinity alike, so the
 * two are indistinguishable here even though their types (`nan` and `~oo`)
 * are disjoint. A handler that must exclude NaN therefore has to treat
 * `~oo` as possibly-NaN too, which widens its claim on a `~oo` operand and
 * is the sound direction (only `number` admits both).
 */
function mayBeNaN(d: OperandDescriptor): boolean {
  return d.facts.finite === false && d.facts.sgn === 'unsigned';
}

/**
 * The closed real interval `[lo, hi]` that the operand's type guarantees,
 * with `±Infinity` for an unbounded end. A range on the numeric bases
 * `number`, `complex` and `imaginary` is discarded: an ordering bound says
 * nothing about a value that need not be real. The decision is made by an
 * INCLUSION list — the real, NaN-free tiers named in `NAN_FREE_REAL_TIERS`
 * (`numerics/interval-arithmetic.ts`), shared with `signOfType` so the two
 * agree — so a base nobody thought to name is discarded rather than
 * silently read as a real interval.
 *
 * Range endpoints in the type lattice are inclusive; a strict bound is
 * carried separately, as an intersection with a negated value type —
 * `real<0..> & !0` is "positive", `real<0..1> & !0 & !1` the open unit
 * interval. The zero exclusion reaches the comparisons through the sign;
 * an exclusion at any other endpoint is read by `typeExcludesValue`, which
 * the `provably*` helpers combine with a closed bound AT that endpoint to
 * prove the strict comparison.
 */
function typeBounds(t: Type): Interval {
  // Delegates to THE bounds reader (`intervalOfType`,
  // `numerics/interval-arithmetic.ts`), so a domain proof here and a
  // computed arithmetic result range can never disagree about the same
  // type. `undefined` — a type with no real-line claim (a NaN-admitting
  // or complex base, a non-numeric type, a contradictory intersection) —
  // maps to the unbounded pair, which is what every comparison below
  // treats as "no proof". (Two deliberate tightenings over the inlined
  // predecessor: a contradictory intersection used to return an inverted
  // `lo > hi` pair that could over-prove, and a range on the new
  // `infinity`/`nan` primitives — which admit the unordered `~oo` or NaN
  // — used to be read as ordinary bounds.)
  // The interval carries the endpoints' OPENNESS (`loOpen`/`hiOpen`) since
  // open-bound ranged types landed — the strict facts `facts.bounds` used
  // to carry now live in the type itself.
  return intervalOfType(t) ?? { lo: -Infinity, hi: Infinity };
}

/**
 * Three-valued magnitude comparisons against a machine constant `k`, from
 * the operand's ranged type (a closed bound AT `k` combined with a type
 * exclusion of `k` — `real<0..1> & !1` — proves the strict comparison,
 * and so does an OPEN endpoint at `k`, the canonical spelling since
 * open-bound ranged types: `real<1<..>`), its literal value, and — for
 * `k = 0` only, the one comparison a sign decides — its sign.
 * `false` here means "not proven", never "proven otherwise": every caller
 * treats anything but `true` as undecided.
 */
/**
 * Does the type PROVE the value is not `k`? A negated value type in an
 * intersection does (`real<0..1> & !1` excludes 1 — the lattice's
 * spelling of an open endpoint); a transparent alias answers for its
 * definition; a union excludes `k` only when every member does.
 * Deliberately conservative: `false` means "not proven", never "admits
 * `k`".
 */
function typeExcludesValue(t: Type, k: number, seen?: Set<object>): boolean {
  if (typeof t === 'string') return false;
  switch (t.kind) {
    case 'negation':
      // Membership of `k` in the NEGATED type proves the exclusion — not
      // just the exact `!k` node: the type reducer folds sibling
      // exclusions by De Morgan (`!0 & !1` → `!(0 | 1)`), and a negated
      // range (`!real<1..2>`) excludes every value it covers.
      return isSubtype({ kind: 'value', value: k }, t.type);
    case 'intersection':
      return t.types.some((m) => typeExcludesValue(m, k, seen));
    case 'union':
      return t.types.every((m) => typeExcludesValue(m, k, seen));
    case 'reference': {
      if (!t.alias || t.def === undefined) return false;
      seen ??= new Set();
      if (seen.has(t)) return false;
      seen.add(t);
      return typeExcludesValue(t.def, k, seen);
    }
    default:
      return false;
  }
}

// The strict-comparison truth tables over the flagged `typeBounds` (open-
// bound ranged types, `docs/plans/2026-08-28-open-bounds-in-ranged-types.md`
// §3.3). An OPEN endpoint at `k` proves the strict comparison directly —
// `real<1<..>` proves > 1 — which is what the retired descriptor
// `facts.bounds` used to carry for assumption-derived bounds; a DECLARED
// interior exclusion at `k` (`real<0..1> & !0.5`, no range spelling)
// is still read by `typeExcludesValue`.
export function provablyGreater(d: OperandDescriptor, k: number): boolean {
  const v = operandLiteralValue(d);
  if (v !== undefined) return v > k;
  if (k === 0 && positiveSign(d.facts.sgn) === true) return true;
  const tb = typeBounds(d.type);
  if (tb.lo > k) return true;
  if (tb.lo === k && tb.loOpen === true) return true;
  return tb.lo === k && typeExcludesValue(d.type, k);
}

export function provablyGreaterEqual(d: OperandDescriptor, k: number): boolean {
  const v = operandLiteralValue(d);
  if (v !== undefined) return v >= k;
  if (k === 0 && nonNegativeSign(d.facts.sgn) === true) return true;
  return typeBounds(d.type).lo >= k;
}

export function provablyLess(d: OperandDescriptor, k: number): boolean {
  const v = operandLiteralValue(d);
  if (v !== undefined) return v < k;
  if (k === 0 && negativeSign(d.facts.sgn) === true) return true;
  const tb = typeBounds(d.type);
  if (tb.hi < k) return true;
  if (tb.hi === k && tb.hiOpen === true) return true;
  return tb.hi === k && typeExcludesValue(d.type, k);
}

export function provablyLessEqual(d: OperandDescriptor, k: number): boolean {
  const v = operandLiteralValue(d);
  if (v !== undefined) return v <= k;
  if (k === 0 && nonPositiveSign(d.facts.sgn) === true) return true;
  return typeBounds(d.type).hi <= k;
}

/** Is the operand provably equal to the machine constant `k`? A literal's
 * value decides it; otherwise only a singleton range in the type does. */
export function provablyEquals(d: OperandDescriptor, k: number): boolean {
  const v = operandLiteralValue(d);
  if (v !== undefined) return v === k;
  const b = typeBounds(d.type);
  return b.lo === b.hi && b.lo === k;
}

/** Is the operand provably DIFFERENT from the machine constant `k`? A
 * literal's value decides it; otherwise `k` outside the type's bounds, `k`
 * at an OPEN endpoint of them, a type exclusion of `k` (`… & !k`), or a
 * sign that excludes `k`'s half-line, proves it. */
function provablyDiffers(d: OperandDescriptor, k: number): boolean {
  const v = operandLiteralValue(d);
  if (v !== undefined) return v !== k;
  if (typeExcludesValue(d.type, k)) return true;
  const b = typeBounds(d.type);
  if (k < b.lo || k > b.hi) return true;
  // `k` AT an open endpoint is excluded by the range itself.
  if ((k === b.lo && b.loOpen === true) || (k === b.hi && b.hiOpen === true))
    return true;
  const s = d.facts.sgn;
  if (k > 0) return nonPositiveSign(s) === true;
  if (k < 0) return nonNegativeSign(s) === true;
  return (
    s === 'not-zero' || positiveSign(s) === true || negativeSign(s) === true
  );
}

/**
 * Generic result type for a *total, real-closed* numeric function (sin, cos,
 * sinh, erf, …): a finite real (or real-symbol) argument maps to a finite real
 * result.
 *
 * A *provably* non-finite (±∞) argument is excluded: such functions can send
 * ±∞ to ±∞ *or* NaN (`sin(∞) = NaN`, `sinh(∞) = ∞`), neither of which is a
 * `real`, so the sound claim there is the top type `number`. A bare
 * `real` symbol is itself finite, so it needs no separate finiteness proof
 * and yields `real` directly.
 *
 * This is NOT sound for functions with poles or a restricted real domain
 * (`ln`, `csc`, `arcsin`, …): those use the dedicated handlers below, routed
 * through `elementaryFunctionType`.
 */
export function numericTypeHandler(
  ops: ReadonlyArray<OperandDescriptor>
): Type {
  if (ops.some((d) => operandNonFiniteNumber(d))) return 'number';
  if (ops.every((d) => factsOf(d.type).real)) return 'real';
  return 'number';
}

/**
 * Result type for an additive-shift operator — one whose result stays in
 * its operands' numeric kind under a shift by a real constant: the claim is
 * the JOIN of the operand kinds (`PreIncrement(2)` is a `integer`
 * because n + 1 is closed on the integers). The claim is made only when
 * every operand is provably finite and provably numeric; a non-finite,
 * unknown-finiteness, or non-numeric operand widens the claim to the top
 * type `number`, because kind closure says nothing about what the operator
 * does at ±∞ or NaN. One kind is special-cased: `imaginary` is NOT closed
 * under a real shift (i + 1 is complex, with a nonzero real part), so it
 * widens to `complex` — the same widening `Add`'s own typing applies
 * (`boxed-expression/arithmetic-add.ts`).
 *
 * This behavior is strictly OPT-IN. An operator with no type handler keeps
 * its declared result type verbatim: the kind-closure premise is a
 * per-operator fact, never an engine-wide default — the mean of two
 * integers is not an integer, and `BigO(3)` is never a number at all.
 * Attach this handler only to operators whose declared result is exactly
 * `number`: the bail-out paths return the literal `'number'`, and a handler
 * result REPLACES the declared result, so on an operator declaring a
 * narrower result this handler would silently widen it.
 *
 */
export function kindClosureType(ops: ReadonlyArray<OperandDescriptor>): Type {
  if (ops.length === 0) return 'number';
  const kinds: NumericPrimitiveType[] = [];
  for (const d of ops) {
    if (d.facts.finite !== true) return 'number';
    const t = stripNumericRanges(d.type);
    if (
      typeof t !== 'string' ||
      !NUMERIC_TYPES_SET.has(t as NumericPrimitiveType)
    )
      return 'number';
    kinds.push(t === 'imaginary' ? 'complex' : (t as NumericPrimitiveType));
  }
  return widen(...kinds);
}

/**
 * Logarithms (`Ln`, `Log`, `Lb`, `Lg`). `log(x)` of a *positive* real is real;
 * of `0` is −∞; of a *negative* real is complex. A non-1 positive finite base
 * is required for the real claim.
 */
function logType(ops: ReadonlyArray<OperandDescriptor>): Type {
  const x = ops[0];
  const base = ops[1];
  if (!x) return 'number';
  // A NaN argument is absorbed here: `facts.finite === false` holds for a
  // NaN literal exactly as it does for `±∞` and `~oo`, and all three give
  // the top type.
  if (operandNonFiniteNumber(x)) return 'number';
  const xSgn = operandSgn(x);
  // A base of 1 is not a base at all (`log_1` has no value: `1^y = 1` for
  // every y), so non-1-ness must be PROVEN, not merely un-disproven.
  // `operandLiteralValue` answers `undefined` for every non-literal, so a
  // `!== 1` test on it would accept any positive finite compound —
  // including `Exp(r)`, whose type `real<0..> & !0` proves positive
  // and finite yet whose value IS 1 at r = 0, and `Log(4, Exp(0)).N()` is
  // `+oo`. `provablyDiffers` requires the type's bounds or its sign to
  // exclude 1, so an operand that may be 1 makes the base unusable and the
  // claim widens to `number`.
  const usableBase = (b: OperandDescriptor): boolean =>
    positiveSign(operandSgn(b)) === true &&
    b.facts.finite === true &&
    provablyDiffers(b, 1);
  // A provably-zero argument is the log pole, with a *provably* ±∞ value:
  // `ln(0) = −∞`, and `log_b(0) = ∓∞` for any valid base (positive, finite,
  // ≠ 1). Per the non-finite typing convention this provable case claims
  // `+oo | -oo`; an unusable base widens to `number`.
  if (operandLiteralValue(x) === 0) {
    if (base === undefined || usableBase(base)) return SIGNED_INFINITY_TYPE;
    return 'number';
  }
  // A provably non-positive argument that may be 0 → −∞ pole (`ln(0)`).
  //
  // This gate widens the claim to `number` on a proven non-positive sign.
  // The descriptor's sign fact covers the case that once made wiring this
  // to the log heads unsound — a sign only an operator `sgn` handler knows
  // (`Negate(Floor(Abs(x)))`, whose result type is a bare
  // `integer`) — because `describe()` consults those handlers for
  // applications (open item O7 of
  // `docs/plans/2026-08-22-type-handlers-on-types.md`). `Ln` and `Log`
  // are wired to this handler (`Lb`/`Lg`/`Log2`/`Log10` canonicalize to
  // `Log` and have no type handler of their own).
  if (positiveSign(xSgn) === false && negativeSign(xSgn) !== true)
    return 'number';
  if (base && !usableBase(base)) return 'number';
  // Provably negative finite argument: `ln(x) = ln|x| + iπ` (e.g.
  // `ln(−1) = iπ`) — a finite complex value.
  if (negativeSign(xSgn) === true) return 'complex';
  // Provably positive (hence real, and finite per the check above): real.
  if (positiveSign(xSgn) === true) return 'real';
  // A finite real that is not negative: real, or an infinity at 0.
  if (nonNegativeSign(xSgn) === true && factsOf(x.type).real)
    return EXTENDED_REAL_TYPE;
  // Sign unknown: the value may be real (x > 0), −∞ (x = 0) or finite
  // complex (x < 0) — the join is `complex | +oo | -oo`. The bare
  // name `complex` denotes the FINITE complex numbers, so it cannot carry
  // the `x = 0` pole on its own and the signed pair is spelled out.
  // Neither disjunct admits NaN, so the claim is only sound when the
  // operand's type excludes NaN too (`ln(NaN) = NaN`): an operand that may
  // be NaN — `number`, which sits ABOVE `complex` rather than inside it —
  // keeps the top type.
  return factsOf(x.type).complex ? COMPLEX_OR_SIGNED_INFINITY_TYPE : 'number';
}

/**
 * `Tan`/`Sec`/`Csc`/`Cot` (and the hyperbolic reciprocals `Coth`/`Csch`,
 * poles at 0): a pole value is `~oo`, which `+oo | -oo` — the
 * SIGNED pair `+∞`, `−∞` — does not admit, so an argument that may sit on a
 * pole claims the top type `number`.
 *
 * The poles of Tan/Sec are the odd multiples of π/2 and those of Csc/Cot the
 * multiples of π — all irrational except 0 (a Csc/Cot/Csch/Coth pole only).
 * A number literal therefore never lands on a nonzero pole, and a symbolic
 * real keeps the generic-point convention (the pole set has measure zero) —
 * with zero-ness, the one *provable* pole, required to be disproven for the
 * zero-pole operators.
 *
 * ±∞: the circular functions give NaN (→ `number`), while `coth(±∞) = ±1`
 * and `csch(±∞) = 0` are finite reals.
 */
function poleReciprocalType(
  operator: string,
  ops: ReadonlyArray<OperandDescriptor>
): Type {
  const x = ops[0];
  if (!x) return 'number';
  const hyperbolic = operator === 'Coth' || operator === 'Csch';
  // A NaN argument needs no separate test: NaN types `nan`, which is not on
  // the extended real line, so the non-finite arm below gives it the top
  // type even for the hyperbolic heads whose value at a real ±∞ is finite.
  // The arm asks for EXTENDED realness because the operand it exists for is
  // `±∞`, which the bare (finite) name `real` does not match.
  if (operandNonFiniteNumber(x))
    return hyperbolic && factsOf(x.type).extendedReal ? 'real' : 'number';
  // Past the non-finite arm the operand is not provably infinite, so the
  // finite name is the right question here.
  if (!factsOf(x.type).real) return 'number';
  // Only the pole at 0 is reachable by a number literal (every other pole is
  // an irrational multiple of π, which no literal — rational, float, or
  // radical — equals).
  const poleAtZero = operator !== 'Tan' && operator !== 'Sec';
  if (isNumberLiteral(x)) {
    // A literal whose exact value no machine number holds (`1/3`, `√2`) has
    // no value here — and is not 0 either, so it is off every pole.
    return poleAtZero && operandLiteralValue(x) === 0 ? 'number' : 'real';
  }
  // A non-literal CONSTANT (π/2, 2π/3, …) can sit exactly on a circular pole
  // — `Tan(π/2) = ~oo`, `Csc(π) = ~oo` — so it keeps `number`. The
  // hyperbolic poles are only at 0, where the sign check below decides.
  //
  // Closedness UNKNOWN is treated as closed: a descriptor built from a type
  // alone (`describeType()`, reached through a recursive derivation) says
  // nothing about whether its operand is a constant, and claiming `real`
  // for a value that may be an exact pole would be unsound. A bound
  // variable's stand-in carries `closed: false` on purpose, so a mapped
  // `tan` over real elements keeps `real`.
  if (!hyperbolic && x.facts.closed !== false) return 'number';
  if (!poleAtZero) return 'real';
  // Zero-pole operators on a symbolic real: the pole at 0 — the one provable
  // pole — must be disproven; the rest of the pole set has measure zero
  // (generic-point convention).
  const s = operandSgn(x);
  if (positiveSign(s) === true || negativeSign(s) === true) return 'real';
  return 'number';
}

/**
 * A real interval, with per-end closedness. Use `±Infinity` for an unbounded
 * end (its closedness is then irrelevant).
 */
export type RealInterval = {
  lo: number;
  loClosed: boolean;
  hi: number;
  hiClosed: boolean;
};

export const iv = (
  lo: number,
  loClosed: boolean,
  hi: number,
  hiClosed: boolean
): RealInterval => ({ lo, loClosed, hi, hiClosed });

/**
 * The real-domain structure of an inverse trig / inverse hyperbolic head with a
 * *bounded* real domain (`Arcsin`, `Arcosh`, `Artanh`, …).
 *
 * These heads take a **complex** value outside their real domain
 * (`arcsin(−2) = −π/2 + 1.3169…i`, `arcosh(−2) = 1.3169… + iπ`), so claiming
 * `real` for an argument that is not provably in-domain is unsound —
 * `complex` does not match `real`. The handler below therefore
 * decides three ways (user ruling 2026-07-30):
 *
 * - argument provably in `real`    → `real`  (tight)
 * - argument provably in `complex` → `complex`
 * - argument provably at a `pole`  → `poleType`
 * - otherwise                      → the join of what is still possible
 *
 * `real` and `complex` must be written **open** at every pole: a proof of
 * membership in a closed interval whose endpoint is a pole would not exclude
 * the non-finite value there.
 */
export type RealDomain = {
  /** Intervals on which the head is finite-real-valued. */
  real: readonly RealInterval[];
  /** Intervals on which the head takes a finite, *non-real* value. */
  complex: readonly RealInterval[];
  /** Isolated real points where the value is not finite. */
  poles: readonly number[];
  /**
   * The type of the value at a pole: `+oo | -oo` for a signed `±∞`
   * (`artanh(1) = +∞`), and `number` when the pole value is `~oo` or may be
   * NaN — neither of those is a member of `+oo | -oo`, which is the
   * SIGNED pair alone, so only the top type admits them.
   */
  poleType: Type;
  /**
   * The type for an operand of unknown magnitude, when it is narrower than
   * the join of `complex` with `poleType`.
   */
  joinType?: Type;
};

/** Is the real number `r` inside one of `intervals`? */
function containsNumber(
  intervals: readonly RealInterval[],
  r: number
): boolean {
  return intervals.some(
    ({ lo, loClosed, hi, hiClosed }) =>
      (loClosed ? r >= lo : r > lo) && (hiClosed ? r <= hi : r < hi)
  );
}

/**
 * Is the operand **provably** inside one of `intervals`?
 *
 * The numeric predicates on an expression (`x.isGreater(1)`) consult the
 * assumptions system (`x ≥ 2` ⊢ `x.isGreater(1) === true`). Here the proof
 * comes from the operand's ranged type, its literal value, and its sign, so
 * two proofs the predicates could make are unreachable: a bound recorded as
 * an assumption but not as a range (`assume(x > 1/3)` leaves type `real`),
 * and the value of a symbol that holds one (`a := 5` keeps type `integer`,
 * because an assigned symbol is checked, never narrowed). Both losses make
 * the containment fail, which widens the claim.
 *
 * The traffic runs the other way too. A range that came from a
 * DECLARATION — `ce.declare('BIG', 'real<2..>')` — records no assumption,
 * and `Expression.isGreaterEqual` answers from the assumptions system, so
 * the predicates say `undefined` where the bounds read here prove
 * containment outright. The claim here is then NARROWER: sound and
 * tighter. Adopting those tighter claims was ruled (2026-08-25) when the
 * bounded inverse heads converted — they are the one family whose
 * conversion changed derived types. (A symbol ranged by `ce.assume`
 * carries both channels, which is why those rows agree.) The changed rows
 * are pinned in `test/compute-engine/types/type-handler-parity.test.ts`
 * ("bounded inverse trig heads read ranged types").
 */
function provablyIn(
  d: OperandDescriptor,
  intervals: readonly RealInterval[]
): boolean {
  return intervals.some(({ lo, loClosed, hi, hiClosed }) => {
    if (
      lo !== -Infinity &&
      !(loClosed ? provablyGreaterEqual(d, lo) : provablyGreater(d, lo))
    )
      return false;
    if (
      hi !== Infinity &&
      !(hiClosed ? provablyLessEqual(d, hi) : provablyLess(d, hi))
    )
      return false;
    return true;
  });
}

export function boundedInverseTrigType(
  ops: ReadonlyArray<OperandDescriptor>,
  domain: RealDomain
): Type {
  const x = ops[0];
  if (!x || operandNonFiniteNumber(x)) return 'number';
  if (!factsOf(x.type).real) return 'number';

  // Fast path: a (finite) real LITERAL classifies by arithmetic alone,
  // without going through the comparison machinery. Rounding to machine
  // precision can land an exact value (`1 + 10⁻²⁰`, a bignum `1 − 10⁻³⁰`)
  // EXACTLY ON a pole or interval endpoint — never strictly past one
  // (round-to-nearest moves a value at most half an ulp, so the only double
  // reachable across a representable boundary is the boundary itself). The
  // literal value read here is exact by construction — it is `undefined`
  // rather than rounded whenever no machine number holds the value — so no
  // boundary correction is needed, but the boundary test is kept so that a
  // value ON a boundary takes the interval-membership route below, which
  // states the open/closed ends explicitly.
  const r = operandLiteralValue(x);
  if (typeof r === 'number' && Number.isFinite(r)) {
    const onBoundary =
      domain.poles.includes(r) ||
      domain.real.some(({ lo, hi }) => r === lo || r === hi) ||
      domain.complex.some(({ lo, hi }) => r === lo || r === hi);
    if (!onBoundary) {
      if (containsNumber(domain.real, r)) return 'real';
      if (containsNumber(domain.complex, r)) return 'complex';
      return domain.poleType;
    }
  }

  if (domain.poles.some((p) => provablyEquals(x, p))) return domain.poleType;
  if (provablyIn(x, domain.real)) return 'real';
  if (provablyIn(x, domain.complex)) return 'complex';
  // Magnitude unknown: the join of what remains. A pole that is provably
  // avoided (or a head with no real pole) drops the non-finite arm.
  if (domain.poles.every((p) => provablyDiffers(x, p))) return 'complex';
  // The join of `complex` with the pole value. `complex` denotes the
  // FINITE complex numbers, so it cannot absorb the pole: a signed-infinity
  // pole (`poleType: SIGNED_INFINITY_TYPE`) is spelled out in the union, and
  // a NaN-or-`~oo`-capable pole (`poleType: 'number'`) forces the top type.
  if (domain.joinType !== undefined) return domain.joinType;
  return domain.poleType === 'number'
    ? 'number'
    : COMPLEX_OR_SIGNED_INFINITY_TYPE;
}

/** `Arcsin`/`Arccos`: real on `[−1, 1]`, finite complex outside, no real pole. */
const ARCSIN_DOMAIN: RealDomain = {
  real: [iv(-1, true, 1, true)],
  complex: [iv(-Infinity, false, -1, false), iv(1, false, Infinity, false)],
  poles: [],
  poleType: 'number',
};

/**
 * `Arcsec`/`Arccsc`: real on `|x| ≥ 1`, finite complex on `0 < |x| < 1`,
 * `~oo` at 0.
 *
 * Mathematically the pole value is `~oo`, whose own singleton type would be
 * the tight pole claim. But the numeric evaluator currently yields **NaN**
 * at 0 (`arcsec(0).N() → NaN`; exact `evaluate()` stays symbolic), and the
 * only primitive type that admits both `~oo` and NaN is `number`. A type
 * claim must not exclude a value the operator actually produces, so the
 * pole claim (`poleType`) is `number`. The join over an operand of unknown
 * magnitude is narrower: `complex | infinity | nan` (`joinType`) admits
 * `~oo` and NaN as well, and names `complex` for the finite values, which
 * the compiled lanes read. Narrowing the pole claim itself to `~oo` requires
 * first changing `Arcsec`/`Arccsc` evaluation to produce `~oo` at the pole.
 */
const ARCSEC_DOMAIN: RealDomain = {
  real: [iv(-Infinity, false, -1, true), iv(1, true, Infinity, false)],
  complex: [iv(-1, false, 0, false), iv(0, false, 1, false)],
  poles: [0],
  poleType: 'number',
  // An operand of unknown magnitude is complex inside the unit interval, so
  // the claim names `complex` (the compiled lanes read it) and the pole
  // value, `~oo` or NaN, without absorbing the finite part into `number`.
  joinType: COMPLEX_OR_INFINITY_OR_NAN_TYPE,
};

/** `Artanh`: real on `(−1, 1)`, finite complex on `|x| > 1`, `±∞` at `±1`. */
const ARTANH_DOMAIN: RealDomain = {
  real: [iv(-1, false, 1, false)],
  complex: [iv(-Infinity, false, -1, false), iv(1, false, Infinity, false)],
  poles: [-1, 1],
  poleType: SIGNED_INFINITY_TYPE,
};

/** `Arcoth`: real on `|x| > 1`, finite complex on `(−1, 1)`, `±∞` at `±1`. */
const ARCOTH_DOMAIN: RealDomain = {
  real: [iv(-Infinity, false, -1, false), iv(1, false, Infinity, false)],
  complex: [iv(-1, false, 1, false)],
  poles: [-1, 1],
  poleType: SIGNED_INFINITY_TYPE,
};

/** `Arsech`: real on `(0, 1]`, finite complex elsewhere, `+∞` at 0. */
const ARSECH_DOMAIN: RealDomain = {
  real: [iv(0, false, 1, true)],
  complex: [iv(-Infinity, false, 0, false), iv(1, false, Infinity, false)],
  poles: [0],
  poleType: SIGNED_INFINITY_TYPE,
};

/** `Arcosh`: real on `[1, +∞)`, finite complex below (`arcosh(0) = iπ/2`). */
const ARCOSH_DOMAIN: RealDomain = {
  real: [iv(1, true, Infinity, false)],
  complex: [iv(-Infinity, false, 1, false)],
  poles: [],
  poleType: 'number',
};

/**
 * `Arcsch`: real-valued on every *non-zero* real, `~oo` at 0. The real
 * interval is deliberately written as the whole line: the pole is checked
 * first (so a literal 0 still widens to `number`), and a symbolic real of
 * unknown value keeps the documented generic-point convention — matching the
 * behavior of the other real-closed heads rather than the bounded ones.
 */
const ARCSCH_DOMAIN: RealDomain = {
  real: [iv(-Infinity, false, Infinity, false)],
  complex: [],
  poles: [0],
  poleType: 'number',
};

/**
 * `Arctan`/`Arccot`: real-closed on the *extended* reals (`arctan(±∞) = ±π/2`),
 * so any real argument — provably infinite ones included — → `real`.
 * The only poles are at ±i, so a non-real or unknown-realness argument can be
 * complex infinity (`arctan(i) = ~oo`, `arctan(~oo)`) → the final `number`.
 *
 * The realness test is the EXTENDED one: the bare name `real` denotes the
 * finite reals, so a `±∞` argument does not match it, and gating on `real`
 * alone would send `arctan(∞)` — whose value is the finite π/2 — to the top
 * type.
 *
 * A NaN argument needs no separate test here: NaN types `nan`, which is not
 * on the extended real line, so it takes the final `number`. The expression
 * shape reaches the same answer through the value channel, since a NaN
 * literal's `isExtendedReal` is `false`.
 */
function arctanType(ops: ReadonlyArray<OperandDescriptor>): Type {
  const x = ops[0];
  if (!x) return 'number';
  if (factsOf(x.type).extendedReal) return 'real';
  return 'number';
}

/**
 * Γ-family result type (`Gamma`, `GammaLn`, `Digamma`, `Trigamma`,
 * `PolyGamma`): poles at the non-positive integers, where the value is `~oo`
 * (`+∞` for `GammaLn`) — not representable by any finite type nor by
 * `+oo | -oo` (for `~oo`), so a *provably* non-positive-integer
 * argument claims `number`. A real argument that can land on a pole claims
 * the real values with the value at the pole, `pole` (`real | ~oo`, or
 * `real | +oo` for `GammaLn`): see `realOrPole`. A real argument with no
 * pole (a positive one) claims `real`.
 *
 * NARROWER THAN THE EXPRESSION SHAPE WHEN THE SIGN IS ONLY A `sgn`
 * HANDLER'S: the pole gate widens the claim to `number` on a PROVEN
 * non-positive sign. The descriptor's sign fact covers the case that once
 * made wiring this to the Γ family unsound — a sign only an operator
 * `sgn` handler knows (`Negate(Floor(Abs(x)))`, whose result type is a
 * bare `integer`) — because `describe()` consults those handlers
 * for applications (open item O7 of
 * `docs/plans/2026-08-22-type-handlers-on-types.md`). The Γ-family
 * operators (`Gamma`, `GammaLn`, `Digamma`, `Trigamma`,
 * `PolyGamma`) are wired to it (`PolyGamma` gates inline on its second
 * operand and falls back to `numericTypeHandler`, mirroring its legacy
 * shape).
 *
 * A provably-NaN operand DECLINES, as `Sqrt` and `Erf` do (the Γ family
 * declares `nanBehavior: 'propagate'` on its `complex | infinity`
 * carrier). Measured
 * consequence: the derived claim is `number`, not the sharp `nan`, because
 * the Γ heads keep the wide `number` result and the result-adjustment
 * seam adds a `nan` arm only to a NaN-free declared result (the `Sin(NaN)`
 * precedent; `specialFunctionType` in library/arithmetic.ts says the
 * same).
 */
export function gammaPoleType(
  x: OperandDescriptor | undefined,
  pole: Type = REAL_OR_COMPLEX_INFINITY_TYPE
): Type | undefined {
  if (!x) return 'number';
  const f = factsOf(x.type);
  if (f.nan) return undefined;
  if (f.integer && nonPositiveSign(operandSgn(x)) === true) return 'number';
  return realOrPole(numericTypeHandler([x]), x, 0, pole);
}

/**
 * The real claim `t` of a function with a pole at each integer `n ≤ max`,
 * widened to `pole` (a union of `real` with the value at the pole, such as
 * `real | ~oo`) when the argument `x` can be such an integer. A bare `real`
 * is a finiteness promise, so it cannot cover the pole: for `x: real`,
 * `Gamma(x)` is `real | ~oo`, because `Gamma(-1)` is `~oo`. A positive
 * argument, or a range with no integer `n ≤ max` (`real<-0.9..-0.1>`), has
 * no pole, and the claim stays `real`. A claim other than `real` is
 * returned as it is.
 */
export function realOrPole(
  t: Type,
  x: OperandDescriptor,
  max: number,
  pole: Type
): Type {
  return t === 'real' && mayBeIntegerAtMost(x, max) ? pole : t;
}

/**
 * Whether the value of `x` can be an integer `n ≤ max`, for `max` 0 or a
 * negative integer. Read from the literal value, then from the sign, then
 * from the bounds of the type. `true` when none of them excludes it.
 */
function mayBeIntegerAtMost(x: OperandDescriptor, max: number): boolean {
  const v = operandLiteralValue(x);
  if (v !== undefined) return Number.isInteger(v) && v <= max;
  const s = operandSgn(x);
  if (max < 0 ? nonNegativeSign(s) === true : positiveSign(s) === true)
    return false;
  const b = typeBounds(x.type);
  // The greatest integer `n ≤ max` that the upper bound admits, then a test
  // of that integer against the lower bound.
  let top = Math.min(max, Math.floor(b.hi));
  if (top === b.hi && b.hiOpen === true) top -= 1;
  if (top < b.lo || (top === b.lo && b.loOpen === true)) return false;
  return true;
}

/**
 * Rounding family (`Round`, `Ceil`, `Floor`, `Truncate`) — the SLIM
 * finiteness-narrowing handler that remains after the family's Contract B
 * domain-signature flip (each declares
 * `(real | signed_infinity) -> integer | signed_infinity`; an off-carrier
 * operand — a complex value, `~oo` — is a boxing error, so this handler
 * never needs the component-wise Gaussian arms it used to carry):
 *
 * - a provably FINITE real operand rounds to a finite integer → `integer`
 *   (the load-bearing sharp claim: `matches('integer')` gates downstream
 *   read it);
 * - a provably infinite extended real maps to itself → `+oo | -oo`;
 * - a proven extended real of UNDECIDED finiteness — e.g. an undeclared
 *   symbol the carrier itself inferred as `real | signed_infinity` —
 *   gets the union of those two outcomes, `integer | signed_infinity`,
 *   which is sharper than the family's declared `Round` result and, for
 *   the others, NaN-free where the declared-result fallback would add
 *   the `nan` arm the proof excludes;
 * - anything else — realness undecided, or a propagate-admitted `NaN` —
 *   DECLINES (`undefined`), so the framework derives the honest claim
 *   from the declared signature (`integer | signed_infinity`, with the
 *   `nan` arm exactly where the argument can carry one).
 *
 * The operand is unwrapped to its broadcast element first, so a
 * `list<real>` operand keeps the sharp per-cell `integer` claim.
 */
const INTEGER_OR_SIGNED_INFINITY_TYPE = parseType('integer | signed_infinity');

export function roundingFunctionType(
  x: OperandDescriptor | undefined
): Type | undefined {
  if (!x) return undefined;
  const t = broadcastOperandType(x);
  const f = factsOf(t);
  // The VALUE channel first: `facts.finite === false` is a PROOF of
  // non-finiteness the descriptor can read through an application whose
  // static type stays a union (`Ceil(Abs(w))` with `w := +∞` — the type
  // alone says only `real<0..> | +oo | -oo`). A proven non-finite,
  // provably extended-real operand IS `±∞`, and rounding maps it to
  // itself. The same fact holds for a NaN operand (the facts channel
  // cannot tell NaN and `~oo` from `±∞`), but there the extended-real
  // test fails and the handler declines — the framework's proven-NaN arm
  // answers `nan`. The fact describes the OPERAND, not its elements, so
  // it is only consulted for a scalar operand (the convention
  // `boundedEntireRealType` and the `LogIntegral` handler follow); a
  // collection operand's cells answer through the element-type arms
  // below.
  if (
    x.facts.collection !== true &&
    !factsOf(x.type).tupleShaped &&
    operandNonFiniteNumber(x)
  )
    return f.extendedReal ? SIGNED_INFINITY_TYPE : undefined;
  // Bare `real` names the FINITE reals (finite-by-default lattice), so this
  // single fact is the whole finiteness proof.
  if (f.real) return 'integer';
  if (isSubtype(t, SIGNED_INFINITY_TYPE)) return SIGNED_INFINITY_TYPE;
  if (f.extendedReal) return INTEGER_OR_SIGNED_INFINITY_TYPE;
  return undefined;
}

/**
 * `Abs` — |x| is a non-negative real whose finiteness follows the operand:
 * |±∞| = |~oo| = +∞, |NaN| = NaN, and a finite x (real or complex) has a
 * finite magnitude. A finite tier is only claimed when finiteness is
 * *provable from the static type* so downstream finiteness guards (e.g.
 * `Multiply`'s ∞·0 protection in its sgn handler) can rely on it; an
 * operand of unknown finiteness gets the union of the two outcomes,
 * `real<0..> | +oo | -oo`, because the bare tiers denote the
 * FINITE values alone and would exclude the `+∞` such an operand can
 * produce.
 *
 * The descriptor's NaN exclusion is `finite === false && sgn ===
 * 'unsigned'`, and `~oo` and NaN produce IDENTICAL descriptors (not
 * finite, sign `unsigned`), so that test alone cannot separate them. The
 * TYPE channel can: `~oo` is a subtype of `infinity` and NaN is not, so the
 * infinite arm runs first and both shapes answer `+oo | -oo` for
 * `~oo`.
 *
 * A symbol HOLDING NaN behind a wider declaration (`x: number`, `x :=
 * NaN`) is covered by the same test and answers `number`.
 */
export function absFunctionType(x: OperandDescriptor | undefined): Type {
  if (!x) return 'number';
  if (hasErrorTypedOperand([x])) return 'error';
  // A collection operand is read as ONE element, as the result-typing code
  // re-adds the shape of the operand: without this, a `list<integer>` fell
  // to the wide claim at the end of this function, with a `signed_infinity`
  // arm that no cell of it can take. The facts of the whole operand (its sign
  // and finiteness) say nothing about its cells, so they are dropped.
  // Only a list (or tensor) whose cells are numbers is read so. A list of
  // points keeps the wide claim, because the norm of a point is typed by
  // `pointNormType`, and so does a set or another abstract collection, which
  // broadcast does not map over.
  if (x.facts.collection === true) {
    let cell = x.type;
    for (
      let r = resolveTypeAlias(cell);
      typeof r === 'object' && r.kind === 'list';
      r = resolveTypeAlias(cell)
    )
      cell = r.elements;
    if (cell !== x.type && isSubtype(cell, 'number'))
      return absFunctionType({
        type: cell,
        facts: { ...x.facts, sgn: undefined, finite: undefined },
        structureOf: x.structureOf,
      });
  }
  const t = x.type;
  const f = factsOf(t);
  // An operand the TYPE proves infinite — the signed pair `±∞` and the
  // unsigned `~oo` — has magnitude `+∞`, so `+oo | -oo` (the signed
  // pair) is the claim. This arm runs before every other test: a
  // type-provable infinity is never NaN, so the NaN exclusion below must
  // not preempt it, and every tier the walk below can reach denotes FINITE
  // values only, so any of them would exclude the value the operand
  // actually has.
  if (f.infinity) return SIGNED_INFINITY_TYPE;
  // An operand typed `nan` (a symbol declared `nan`) has the magnitude
  // `|NaN| = NaN`. The type test below skips the bare `nan` (it strips the
  // `nan` arm of a wider union), and the claim at the end of this function
  // leaves `nan` out, so `Abs(w)` with `w: nan` was typed
  // `real<0..> | signed_infinity` (CE-453).
  if (resolveTypeAlias(t) === 'nan') return 'nan';
  // NaN's static type is just `number`, so only the value channel proves
  // it — and the descriptor carries that channel for a held value as well
  // as for a literal, hence no literal gate here.
  if (mayBeNaN(x)) return 'number';
  // An operand whose TYPE admits NaN (`real | nan`, or the wide `number`)
  // has |NaN| = NaN, so the result keeps a `nan` member: |q| for
  // `q: real | nan` is `nan | real<0..>`, and |w| for `w: number` is
  // `nan | real<0..> | signed_infinity`. The magnitude of
  // the other values is typed from the operand without its `nan` member.
  // (User decision 2026-09-26. Before it, the claim left NaN out, and was
  // wrong for that one value.)
  if (t !== 'nan' && isSubtype('nan', t)) {
    const present = t === 'number' ? COMPLEX_OR_INFINITY_TYPE : stripNaN(t);
    if (present !== t) {
      const magnitude = absFunctionType({
        type: present,
        facts: x.facts,
        structureOf: x.structureOf,
      });
      return magnitudeOrNaNType(magnitude);
    }
  }
  // |x| also preserves the numeric TIER of a real operand: the magnitude of
  // an integer is an integer, of a rational a rational (`|−1/2| = 1/2`). A
  // *complex* finite operand — whose magnitude is real but neither rational
  // nor integer — matches no tier rung and lands on `real`.
  // |x| ≥ 0, and the type says so: each tier claim carries its non-negative
  // range, so a type-channel consumer (`√|x|`, the GPU real-vs-complex
  // lowering) sees the sign the sgn handler always knew.
  // `absRange` tightens each tier claim with the operand's interval when
  // one exists (`|x|` for `x: real<-3..2>` is `real<0..3>`), and answers
  // the plain non-negative range `tier<0..>` otherwise.
  //
  // The tiers are walked tightest first, so an `integer` operand keeps the
  // integer tier that the exact-mode Map compile tier's integer-closedness
  // probe reads.
  //
  // The real tiers are tested DIRECTLY, not behind a finiteness gate:
  // matching a real tier is itself the finiteness proof, because every bare
  // name under `number` denotes finite values alone. It also degrades
  // gracefully — whatever a given lattice means by `real`, `|x|` of it is
  // the non-negative half of that same set.
  for (const tier of ['integer', 'rational', 'real'] as const)
    if (f[tier]) return absRange(tier, t);
  // A finite operand that matched no real tier is complex, and the
  // magnitude of a finite complex number is a finite real that is neither
  // rational nor integer.
  if (f.complex) return absRange('real', t);
  // The operand is neither provably finite nor provably infinite, so `|x|`
  // is either a non-negative real or `+∞` — the only infinite magnitude
  // there is. NaN is NOT covered by this claim: the exclusion above catches
  // it wherever the descriptor proves it, but an operand typed the top
  // `number` admits NaN and reaches here, and `|NaN| = NaN` falsifies the
  // claim. That hole is older than the finite-by-default numeric flip — the
  // claim made here before the flip, `real<0..>`, did not admit NaN either
  // — so closing it is a separate decision from carrying the `+∞`.
  return NON_NEGATIVE_REAL_OR_SIGNED_INFINITY_TYPE;
}

/** The union `magnitude | nan` for each primitive or stable magnitude type
 * that `magnitudeOrNaNType` has built. */
const MAGNITUDE_OR_NAN_BY_NAME = new Map<string, Type>();
const MAGNITUDE_OR_NAN_BY_OBJECT = new WeakMap<object, Type>();

/**
 * The type `magnitude | nan`: the type of `Abs` of an operand whose type
 * admits NaN, where `magnitude` is the type of `Abs` of its other values.
 *
 * When `magnitude` is a primitive name or a deeply frozen type
 * (`isStableType`), the union is built once, frozen, and returned again for
 * the same magnitude. A frozen type keeps its facts in a cache (`factsOf`),
 * and `BoxedType.forResult` keeps its normalized form, so each new `Abs`
 * node does not compute them again. Without this, an evaluation that builds
 * many `Abs` nodes over the extended real line built a new union
 * `nan | real<0..> | signed_infinity` for each one, and each read of one of
 * its facts called `isSubtype` again. Any other magnitude (a type that holds
 * a reference to a declaration) gives a new union at each call.
 */
function magnitudeOrNaNType(magnitude: Type): Type {
  const build = () => reduceType({ kind: 'union', types: [magnitude, 'nan'] });
  if (typeof magnitude === 'string') {
    let result = MAGNITUDE_OR_NAN_BY_NAME.get(magnitude);
    if (result === undefined) {
      result = deepFreezeType(build());
      MAGNITUDE_OR_NAN_BY_NAME.set(magnitude, result);
    }
    return result;
  }
  if (!isStableType(magnitude)) return build();
  let result = MAGNITUDE_OR_NAN_BY_OBJECT.get(magnitude);
  if (result === undefined) {
    result = deepFreezeType(build());
    MAGNITUDE_OR_NAN_BY_OBJECT.set(magnitude, result);
  }
  return result;
}

/** Freeze `t` and every object in it. Used only for a type built from
 * primitive names and deeply frozen types, so no object of a caller is
 * frozen. */
function deepFreezeType<T>(t: T): T {
  if (t !== null && typeof t === 'object' && !Object.isFrozen(t)) {
    Object.freeze(t);
    for (const child of Object.values(t)) deepFreezeType(child);
  }
  return t;
}

/**
 * The finite part of an extended-real type: the type without its `+oo` and
 * `-oo` members (`real | signed_infinity` → `real`), the type itself when it
 * is below `real`, and `undefined` when it has no finite member (`+oo`).
 */
export function finiteExtendedPart(t0: Type, depth = 0): Type | undefined {
  const t = resolveTypeAlias(t0);
  if (isSubtype(t, 'real')) return t;
  if (typeof t !== 'object' || t.kind !== 'union' || depth > 8)
    return undefined;
  // A member can itself be an alias of a union (`E | -oo` with
  // `E = real | +oo`): its finite part is kept, not the whole member
  // dropped. The depth bound stops an alias cycle.
  const finite = t.types
    .map((x) => finiteExtendedPart(x, depth + 1))
    .filter((x): x is Type => x !== undefined);
  if (finite.length === 0) return undefined;
  return finite.length === 1
    ? finite[0]
    : reduceType({ kind: 'union', types: finite });
}

/** `+∞` and `−∞` as value types, the members of `signed_infinity`. */
const PLUS_INFINITY_TYPE: Type = Object.freeze({
  kind: 'value',
  value: Infinity,
}) as Type;
const MINUS_INFINITY_TYPE: Type = Object.freeze({
  kind: 'value',
  value: -Infinity,
}) as Type;
/** The extended real line with NaN: `real | +oo | -oo | nan`. */
const EXTENDED_REAL_OR_NAN_TYPE: Type = Object.freeze({
  kind: 'union',
  types: ['real', 'nan', PLUS_INFINITY_TYPE, MINUS_INFINITY_TYPE],
}) as Type;

/**
 * The type of a one-argument elementary function (`Tanh`, `Sin`, `Arsinh`)
 * of an operand on the extended real line that may be infinite or NaN
 * (`real | signed_infinity | nan`), or `undefined` when the operand is not
 * such a type. The result is typed without `number` where the values allow
 * it (user decision 2026-09-25: a host reads `number` as possibly complex).
 * It is the union of:
 * - the type of the function at the operand's finite values;
 * - at `±∞`, the type of the function at a `signed_infinity` operand when
 *   the head's carrier admits the signed infinities (`Tanh(±∞) = ±1`), and
 *   `nan` when it does not: `Sin(∞)` is an `incompatible-type` error in the
 *   interpreter and NaN on a compiled route (`Math.sin(Infinity)`);
 * - `nan` when the operand has a `nan` arm.
 * `undefined` as well when one of those parts is `number` or not numeric,
 * so the caller's own claim applies.
 */
export function extendedElementaryFunctionType(
  operator: string,
  carrierAdmitsSignedInfinity: boolean,
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (ops.length !== 1) return undefined;
  const t = resolveTypeAlias(ops[0].type);
  const present = stripNaN(t);
  const hasNaN = present !== t;
  if (!isSubtype(present, EXTENDED_REAL_TYPE)) return undefined;
  const mayBeInfinite = !isSubtype(present, 'real');
  if (!mayBeInfinite && !hasNaN) return undefined;
  const parts: Type[] = [];
  const finite = finiteExtendedPart(present);
  // The finite part keeps the operand's closedness, so `poleReciprocalType`
  // applies its generic-point convention to a non-constant operand, as it
  // does for one typed `real`: the pole set of `Tan` has measure zero, so
  // `Tan(y)` claims `real` on the finite values. A symbol that holds a
  // constant expression (`y := π/2`) is closed (its `closed` fact reads the
  // held value, `symbolHoldsConstant` in `operand-descriptor.ts`), so
  // `poleReciprocalType` keeps `number` for it.
  if (finite !== undefined)
    parts.push(
      elementaryFunctionType(operator, [
        describeType(finite, ops[0].facts.closed),
      ])
    );
  if (mayBeInfinite)
    parts.push(
      carrierAdmitsSignedInfinity
        ? elementaryFunctionType(operator, [describeType(SIGNED_INFINITY_TYPE)])
        : 'nan'
    );
  if (hasNaN) parts.push('nan');
  // A part that may be complex (`Arccos` of a real beyond ±1) is claimed as
  // such: `complex | nan` is the accurate return type, and a compiler that
  // cannot lower a complex value must refuse it rather than rely on the
  // wider `number` (user decision 2026-09-26). A part typed `number`, or not
  // numeric, keeps the caller's claim.
  const complexOrExtended: Type = {
    kind: 'union',
    types: [
      'complex',
      ...(EXTENDED_REAL_OR_NAN_TYPE as { types: Type[] }).types,
    ],
  };
  if (parts.some((p) => !isSubtype(p, complexOrExtended))) return undefined;
  return reduceType({ kind: 'union', types: parts });
}

/**
 * Whether an operand is typed `error`, such as `Sin(Tuple(A, B))` with `A`,
 * `B` lists. Such an operand always evaluates to an error, and an operator
 * that evaluates it (`Abs`, `Hypot`, `Norm`, `Max`, `Min`, …) evaluates to
 * that same error, so the type handler of such an operator answers `error`.
 * The arithmetic operators and the functions that apply to each coordinate of
 * a tuple get the same answer from `appliesToListCoordinateTuple` in
 * `collection-utils.ts`. A collection that holds an operand typed `error`
 * (`List(E, 1)`, typed `list<error | integer>`) is not typed `error`: it
 * keeps the error as an element.
 */
export function hasErrorTypedOperand(
  ops: ReadonlyArray<OperandDescriptor | undefined>
): boolean {
  return ops.some((d) => d?.type === 'error');
}

/**
 * `Max`/`Min`/`Supremum`/`Infimum`. These are data-consuming aggregates
 * (an absent datum or empty input evaluates to NaN), so the base claim is
 * `number`. When every operand is a *scalar* number, though, no
 * empty/missing datum is possible — the result is one of the operands — and
 * the claim narrows to the join tier of the operand types. A collection
 * operand (which may be empty or contain `Missing`) keeps `number`.
 *
 * The ladder walks the numeric tiers from tightest to widest, so the first
 * rung every operand matches is the tightest true claim.
 *
 * An operand set containing a signed infinity matches no rung and takes the
 * top type. That is sound but loose — `max(+∞, 3)` really is `+∞`, so the
 * extended real line would be a tighter claim. Tightening it is a separate
 * behavior change with its own pins, not part of the handler machinery.
 */
export function extremumType(
  ops: ReadonlyArray<OperandDescriptor>,
  /** `Max` or `Min`: the range of the result is read off the operands'
   * ranges when every operand is a scalar on the extended real line. */
  kind?: 'max' | 'min'
): Type {
  if (ops.length === 0) return 'number';
  if (hasErrorTypedOperand(ops)) return 'error';
  // Scalar operands on the extended real line, with or without NaN: the
  // result is one of them (or NaN), so its range is bounded by theirs, as
  // for `ElementMax`/`ElementMin` (`extremumRangeType`). `Max(0, x)` for a
  // real `x` is then `real<0..>`, which is what proves `Sqrt(Max(0, x))`
  // real — typed `real`, the radicand is of unknown sign and the square
  // root types `complex`, so every compiled route took the complex lane for
  // the common clamp-before-square-root idiom. A collection operand (which
  // may be empty) and a possibly non-real operand keep the ladder below.
  if (
    kind !== undefined &&
    ops.every((d) =>
      isSubtype(resolveTypeAlias(d.type), EXTENDED_REAL_OR_NAN_TYPE)
    )
  ) {
    const ranged = extremumRangeType(kind, ops);
    if (ranged !== undefined) return ranged;
  }
  if (ops.every((d) => factsOf(d.type).belowNumber))
    for (const t of ['integer', 'rational', 'real'] as const)
      if (ops.every((d) => factsOf(d.type)[t])) return t;
  return extendedExtremumType(ops) ?? 'number';
}

/**
 * Whether the operand is, by its structure, a collection with no last
 * element: a `Range` with an infinite endpoint (`Range(1, +oo)`), a
 * `Repeat(x)` with no count, a `Cycle`, or an `Iterate` with no count.
 *
 * The `list<T>` type carries no length claim (a lazy `Range`, `Map`,
 * `Repeat` and `Cycle` are all lists), so an aggregate that folds every
 * element — `Sum`, `Product`, `Mean`, `Max`, `Min` — cannot read finiteness
 * off the type. For an operand with no application structure, it reads the
 * finiteness of the operand value (`finiteCollection`): a symbol
 * `L: list<integer>` that holds `Range(1, +oo)` has no application
 * structure, but its value is known to be infinite, so `Max(L)`, which is
 * `+oo`, is not typed `integer | nan`. That fact is not read for an
 * application: the finiteness of a view over an eager source
 * (`Join(src(k), [4])`) evaluates the source, and a type is computed when
 * the expression is boxed, outside of an evaluation, so a user function
 * `src` was called once more than the evaluation calls it. For an
 * application, it reads the structure, for the producers that
 * state it: the sum of `Range(1, +oo)` is not an integer and its maximum is
 * not one of its (finite) elements. A view that keeps every element of such
 * a producer (`Filter`, `Scan`, `Join`, `Append`, `Rest`, `Drop`,
 * `Reverse`, a rotation) has no last element either. A `Map` and a `Zip`
 * stop at their shortest source, so they have none only when every source
 * has none: `Map((x, y) ↦ x + y, Range(1, +oo), [10, 20])` has two
 * elements. A producer this does not recognize is read as finite, which is
 * what the type alone says.
 */
function isUnboundedProducer(d: OperandDescriptor): boolean {
  const s = d.structureOf?.();
  if (s === undefined || s.kind !== 'application')
    return d.facts.finiteCollection === false;
  // A bound is an infinite extent when it is a signed infinity, and it may
  // be one when its type admits an infinity (`number`, `extended_real`, a
  // symbol declared so) and no fact proves it finite. The bare numeric
  // names below `complex` are finite, so `matches('complex')` is the
  // finiteness test.
  const mayBeInfinite = (c: OperandDescriptor): boolean =>
    isSubtype(c.type, SIGNED_INFINITY_TYPE) ||
    (c.facts.finite === false &&
      (c.facts.sgn === 'positive' || c.facts.sgn === 'negative')) ||
    (!isSubtype(c.type, 'complex') && c.facts.finite !== true);
  switch (s.head) {
    case 'Range':
      // `Range(n)` is `Range(1, n)`; the bounds are the first two operands
      // of the longer forms. A step is never an extent.
      return s.children.slice(0, 2).some(mayBeInfinite);
    case 'Repeat':
      return s.children.length === 1;
    case 'Cycle':
      return true;
    case 'Iterate':
      return s.children.length < 3;
    case 'Map':
      // The function is the first operand, and the sources follow it.
      return (
        s.children.length > 1 && s.children.slice(1).every(isUnboundedProducer)
      );
    case 'Filter':
    case 'Scan':
    case 'Join':
    case 'ListJoin':
    case 'Append':
    case 'Prepend':
    case 'Rest':
    case 'Drop':
    case 'Reverse':
    case 'RotateLeft':
    case 'RotateRight':
      // Any unbounded child decides.
      return s.children.some(isUnboundedProducer);
    case 'Zip':
      // A zip stops at its shortest source.
      return s.children.every(isUnboundedProducer);
    default:
      return false;
  }
}

/**
 * `Max`/`Min` over operands whose values (the elements, for a `list`
 * operand) are all on the extended real line, with or
 * without NaN, or `undefined` for any other operand. The result is one of
 * those values, or NaN, so it is typed on the extended real line (user
 * decision 2026-09-25: a host reads `number` as possibly complex): the
 * tightest numeric tier of the finite values, each signed infinity a value
 * may take, and `nan` when a value may be NaN or a collection operand may be
 * empty (an empty input evaluates to NaN).
 */
function extendedExtremumType(
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const plusInf = PLUS_INFINITY_TYPE;
  const minusInf = MINUS_INFINITY_TYPE;
  let hasNaN = false;
  const values: Type[] = [];
  for (const d of ops) {
    const t = resolveTypeAlias(d.type);
    let v: Type = t;
    // A `list` operand contributes its elements. A list with no last
    // element (`Range(1, ∞)`, read off the structure: the type carries no
    // length claim) has a maximum of `+∞` although every element is finite,
    // so it is left to the top type. An `indexed_collection` operand may be
    // infinite too and is left to the top type as well.
    if (typeof t === 'object' && t.kind === 'list') {
      if (isUnboundedProducer(d)) return undefined;
      v = t.elements;
      hasNaN = true;
    }
    // An index span is a finite, non-empty run of positive integers, so its
    // extremum is one of them.
    if (t === 'range') v = 'integer';
    if (!isSubtype(v, EXTENDED_REAL_OR_NAN_TYPE)) return undefined;
    values.push(v);
  }
  const types: Type[] = [];
  const finite = values
    .map((v) => finiteExtendedPart(stripNaN(v)))
    .filter((v): v is Type => v !== undefined);
  if (finite.length > 0) {
    const tier = (['integer', 'rational', 'real'] as const).find((t) =>
      finite.every((v) => factsOf(v)[t])
    );
    types.push(tier ?? 'real');
  }
  if (values.some((v) => isSubtype(plusInf, v))) types.push(plusInf);
  if (values.some((v) => isSubtype(minusInf, v))) types.push(minusInf);
  if (hasNaN || values.some((v) => isSubtype('nan', v))) types.push('nan');
  return types.length === 0 ? undefined : reduceType({ kind: 'union', types });
}

/** The numeric values other than NaN: the finite complex numbers and the
 * infinities. */
export const COMPLEX_OR_INFINITY_TYPE: Type = Object.freeze({
  kind: 'union',
  types: ['complex', 'infinity'],
}) as Type;

/** The type without its `nan` member, when it is a union with one. */
function stripNaN(t: Type): Type {
  if (typeof t !== 'object' || t.kind !== 'union' || !t.types.includes('nan'))
    return t;
  return reduceType({
    kind: 'union',
    types: t.types.filter((x) => x !== 'nan'),
  });
}

/** `t` with an `infinity` member replaced by the signed pair `+oo | -oo`. */
function onCarrierInfinities(t: Type): Type {
  if (t === 'infinity')
    return {
      kind: 'union',
      types: [PLUS_INFINITY_TYPE, MINUS_INFINITY_TYPE],
    };
  if (typeof t !== 'object' || t.kind !== 'union') return t;
  if (!t.types.includes('infinity')) return t;
  return reduceType({
    kind: 'union',
    types: [
      ...t.types.filter((x) => x !== 'infinity'),
      PLUS_INFINITY_TYPE,
      MINUS_INFINITY_TYPE,
    ],
  });
}

/**
 * The range of `ElementMax`, `ElementMin` or `Clamp` from the ranges of its
 * operands (their broadcast elements), when every operand is on the extended
 * real line, with or without NaN; `undefined` otherwise. Each of these heads
 * returns one of its operands, so the result lies within bounds read off the
 * operands' intervals:
 * - `ElementMax`: from the largest lower bound to the largest upper bound;
 * - `ElementMin`: from the smallest lower bound to the smallest upper bound;
 * - `Clamp(x, lo, hi) = min(max(x, lo), hi)`: from
 *   `min(max(xL, loL), hiL)` to `min(hiH, max(xH, loH))`, so
 *   `Clamp(x, -1, 1)` is `real<-1..1>` whatever `x` is (`Clamp(+∞, -1, 1)`
 *   is 1).
 * The bounds are closed (a sound cover of an open one). A signed infinity
 * is a possible value only on an unbounded side where an operand admits it,
 * and `nan` is added when an operand may be NaN (the heads propagate it).
 * Return types are narrow on purpose: a host reads a result type to choose
 * a value layout, and `Arccos(Clamp(x, -1, 1))` is real only when the clamp
 * says `real<-1..1>`.
 */
export function extremumRangeType(
  kind: 'max' | 'min' | 'clamp',
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (ops.length === 0 || (kind === 'clamp' && ops.length !== 3))
    return undefined;
  let hasNaN = false;
  const bounds: { lo: number; hi: number }[] = [];
  const presents: Type[] = [];
  for (const d of ops) {
    const t0 = broadcastOperandType(d);
    if (isSubtype(t0, 'never')) return undefined;
    // An `infinity` member (the type of a quotient whose divisor may be 0)
    // also admits `~oo`, which is off these heads' carrier: an error, not a
    // value (a compiled route lowers it to `+∞`, a signed infinity). The
    // values the head can return come from the signed pair.
    // A numeric operand that may be off the extended real line (`number`,
    // the type of an untyped parameter, or `complex`) holds values off the
    // carrier, and those are an `incompatible-type` error in the
    // interpreter (NaN on a compiled route), not a value: the values the
    // head can return come from its extended-real part, and NaN.
    const t =
      isSubtype(t0, 'number') && !isSubtype(t0, EXTENDED_REAL_OR_NAN_TYPE)
        ? EXTENDED_REAL_OR_NAN_TYPE
        : onCarrierInfinities(t0);
    const p = stripNaN(t);
    if (p !== t) hasNaN = true;
    if (!isSubtype(p, EXTENDED_REAL_TYPE)) return undefined;
    const range = intervalOfType(p);
    bounds.push({ lo: range?.lo ?? -Infinity, hi: range?.hi ?? Infinity });
    presents.push(p);
  }
  let lo: number;
  let hi: number;
  if (kind === 'clamp') {
    const [x, l, h] = bounds;
    lo = Math.min(Math.max(x.lo, l.lo), h.lo);
    hi = Math.min(h.hi, Math.max(x.hi, l.hi));
  } else {
    const pick = kind === 'max' ? Math.max : Math.min;
    lo = pick(...bounds.map((b) => b.lo));
    hi = pick(...bounds.map((b) => b.hi));
  }
  if (Number.isNaN(lo) || Number.isNaN(hi) || lo > hi) return undefined;
  const finite = presents
    .map((p) => finiteExtendedPart(p))
    .filter((p): p is Type => p !== undefined);
  const tier =
    (['integer', 'rational'] as const).find((t) =>
      finite.every((p) => factsOf(p)[t])
    ) ?? 'real';
  // Which signed infinities the result can take. `max` is `+∞` when any
  // operand is and `−∞` only when every operand is; `min` is the mirror;
  // `clamp` is `+∞` only through `hi` (the result is at most `hi`) and `−∞`
  // through `hi`, or through both `x` and `lo`.
  const plus = presents.map((p) => isSubtype(PLUS_INFINITY_TYPE, p));
  const minus = presents.map((p) => isSubtype(MINUS_INFINITY_TYPE, p));
  let mayBePlus: boolean;
  let mayBeMinus: boolean;
  if (kind === 'clamp') {
    mayBePlus = plus[2] && (plus[0] || plus[1]);
    mayBeMinus = minus[2] || (minus[0] && minus[1]);
  } else if (kind === 'max') {
    mayBePlus = plus.some(Boolean);
    mayBeMinus = minus.every(Boolean);
  } else {
    mayBePlus = plus.every(Boolean);
    mayBeMinus = minus.some(Boolean);
  }
  const types: Type[] = [];
  // A finite part exists when an operand has finite values and the bounds
  // are not the same infinity.
  if (finite.length > 0 && !(lo === hi && !Number.isFinite(lo)))
    types.push(attachInterval(tier, { lo, hi }));
  if (mayBePlus) types.push(PLUS_INFINITY_TYPE);
  if (mayBeMinus) types.push(MINUS_INFINITY_TYPE);
  if (hasNaN) types.push('nan');
  return reduceType({ kind: 'union', types });
}

/**
 * `ElementMax`/`ElementMin`/`Clamp` — the SLIM finiteness-narrowing handler
 * that remains after the family's Contract B domain-signature flip (each
 * declares the extended real line, `(real | signed_infinity, …) ->
 * real | signed_infinity`, so a non-real or `~oo` operand is a boxing error
 * and never reaches this handler).
 *
 * Each of these heads returns ONE OF ITS OPERANDS — `max`, `min` and the
 * `min(max(x, lo), hi)` composition all select, they never compute — so the
 * result stays in the operands' common numeric tier:
 *
 * - every operand a provably finite integer → `integer`;
 * - every operand a provably finite real → `real`;
 * - anything else — an operand that may be infinite, whose realness is not
 *   proven, or a propagate-admitted `NaN` — DECLINES (`undefined`), so the
 *   framework derives the honest claim from the declared signature
 *   (`real | signed_infinity`, with the `nan` arm exactly where an operand
 *   can carry one). Declining rather than answering `number` is what lets
 *   that derivation show: a handler answer is never widened NOR sharpened
 *   by the framework.
 *
 * Each operand is unwrapped to its broadcast element first, so a
 * `list<integer>` operand keeps the sharp per-cell claim under the
 * broadcast lift of the family, whose parameters are `broadcastable<T>`.
 *
 * Ruling recorded in the arithmetic-core record of
 * `docs/plans/2026-08-30-error-model-implementation.md`.
 */
export function elementExtremumType(
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (ops.length === 0) return undefined;
  const ts = ops.map((d) => broadcastOperandType(d));
  // An operand that cannot hold a value — the EMPTY type `never`, from an
  // empty range such as `integer<2<..<3>` — answers TRUE to every fact
  // below, because the bottom type is a subtype of every type. Decline, or
  // the tier scan claims a sharp finite tier for a valueless operand. The
  // framework's own generic guard intercepts a SCALAR `never` operand, but
  // it reads the top-level type only, not the element type unwrapped just
  // above, so a `list<never>` cell reaches here.
  if (ts.some((t) => isSubtype(t, 'never'))) return undefined;
  // Bare `integer`/`real` name the FINITE values (finite-by-default
  // lattice), so each of these single facts is the whole finiteness proof.
  if (ts.every((t) => factsOf(t).integer)) return 'integer';
  if (ts.every((t) => factsOf(t).real)) return 'real';
  return undefined;
}

/**
 * The type of `Sum`, `Product` or `Mean` reducing values that are all on the
 * extended real line, with or without NaN: the elements of each rank-1
 * `list` operand, and each scalar operand. `undefined` for any
 * other operand, so the caller's own claim applies. The result is typed on
 * the extended real line (user decision 2026-09-25: a host reads `number` as
 * possibly complex):
 * - the finite part is the tightest tier of the finite values (`integer`,
 *   `rational`, `real`), and at least `rational` for a mean; the empty sum is
 *   0 and the empty product is 1, both in that tier;
 * - a sum or a mean takes each signed infinity a value may take; a product
 *   takes both when a value may be infinite, since a negative factor flips
 *   the sign;
 * - `nan` is added when a value may be NaN, when a sum or a mean may meet
 *   both `+∞` and `−∞`, when a product may meet `0` and an infinity, and for
 *   a mean over a collection, which may be empty (`Mean([])` is NaN).
 */
export function extendedReductionType(
  operator: 'Sum' | 'Product' | 'Mean',
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const plusInf = PLUS_INFINITY_TYPE;
  const minusInf = MINUS_INFINITY_TYPE;
  let mayBeEmpty = false;
  const values: Type[] = [];
  for (const d of ops) {
    const t = resolveTypeAlias(d.type);
    let v: Type = t;
    if (typeof t === 'object' && t.kind === 'list') {
      // A matrix (`matrix<real^(2x2)>`) sums column by column, to a list, not
      // to a scalar. A tensor of unknown rank (`tensor<U>`, whose
      // `dimensions` is `null`) may be a matrix, so its reduction is not
      // known to be a scalar either: `shapedSumType` and
      // `shapedProductType` type it.
      if (t.dimensions === null || (t.dimensions?.length ?? 1) > 1)
        return undefined;
      // A list with no last element (`Range(1, ∞)`, read off the structure:
      // the type carries no length claim) has no finite sum; it is left to
      // the top type, as an `indexed_collection` operand is.
      if (isUnboundedProducer(d)) return undefined;
      v = withoutNothing(t.elements);
      mayBeEmpty = true;
    }
    // An index span is a finite, non-empty run of positive integers: its
    // sum and product are integers and its mean is rational.
    if (t === 'range') v = 'integer';
    if (!isSubtype(v, EXTENDED_REAL_OR_NAN_TYPE)) return undefined;
    values.push(v);
  }
  if (values.length === 0) return undefined;
  const finite = values
    .map((v) => finiteExtendedPart(stripNaN(v)))
    .filter((v): v is Type => v !== undefined);
  const tiers =
    operator === 'Mean'
      ? (['rational', 'real'] as const)
      : (['integer', 'rational', 'real'] as const);
  const tier = tiers.find((t) => finite.every((v) => factsOf(v)[t])) ?? 'real';
  const mayBePlus = values.some((v) => isSubtype(plusInf, v));
  const mayBeMinus = values.some((v) => isSubtype(minusInf, v));
  const mayBeInfinite = mayBePlus || mayBeMinus;
  const types: Type[] = [];
  // A value set that is only infinite still has a finite result when the
  // input may be empty (the empty sum 0, the empty product 1).
  if (finite.length > 0 || (mayBeEmpty && operator !== 'Mean'))
    types.push(tier);
  if (operator === 'Product' ? mayBeInfinite : mayBePlus) types.push(plusInf);
  if (operator === 'Product' ? mayBeInfinite : mayBeMinus) types.push(minusInf);
  const mayBeZero = finite.some((v) => {
    const range = intervalOfType(v);
    return range === undefined || (range.lo <= 0 && range.hi >= 0);
  });
  if (
    values.some((v) => isSubtype('nan', v)) ||
    (operator !== 'Product' && mayBePlus && mayBeMinus) ||
    (operator === 'Product' && mayBeInfinite && mayBeZero) ||
    (operator === 'Mean' && mayBeEmpty)
  )
    types.push('nan');
  return reduceType({ kind: 'union', types });
}

/**
 * The type of `Sum(body, clauses…)` or `Product(body, clauses…)` when the
 * body is typed on the extended real line, with or without NaN
 * (`real | signed_infinity | nan`); `undefined` otherwise. The body is typed
 * with the index in scope, so `Sum(k², Limits(k, 1, 10))` sees `k` as
 * `integer<1..10>` and `k²` as `integer<1..100>`.
 *
 * - When every clause has a finite number of terms (a `Limits` with finite
 *   real bounds, or an `Element` of a `list` or of a `Range` with finite
 *   bounds), the result is typed as the
 *   reduction of a list of such values (`extendedReductionType`): `integer`
 *   for that sum. The range may be empty (`Limits(k, 5, 1)`), which gives
 *   the empty sum 0 or the empty product 1, also in that tier.
 * - Otherwise (an upper bound `+∞`, a bound that is not known to be
 *   finite, an `Element` of a collection that may be infinite) the value is
 *   a limit: a real series converges to a real number, diverges to `±∞`,
 *   or has no limit. So the result is `real | +oo | -oo | nan`, or
 *   `integer | +oo | -oo | nan` for integer terms, whose partial sums
 *   converge only when they become constant.
 *
 * A host reads `number` as possibly complex, so a body on the extended
 * real line must not widen to it (user decision 2026-09-25).
 */
function bigOpOverDomainType(
  operator: 'Sum' | 'Product',
  body: OperandDescriptor,
  clauses: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (!isSubtype(body.type, EXTENDED_REAL_OR_NAN_TYPE)) return undefined;
  const isFiniteBound = (d: OperandDescriptor | undefined): boolean =>
    d !== undefined && factsOf(d.type).real === true;
  const finiteDomain = clauses.every((c) => {
    const st = c.structureOf?.();
    if (st?.kind !== 'application') return false;
    if (st.head === 'Limits')
      return (
        st.children.length === 3 &&
        isFiniteBound(st.children[1]) &&
        isFiniteBound(st.children[2])
      );
    if (st.head === 'Element') {
      const source = st.children[1];
      if (source === undefined) return false;
      // A `list` type alone does not prove a finite length: a `Filter` of
      // an infinite range and a `Cycle` are typed `list`. A list with fixed
      // dimensions, or an operand known to be a finite collection, is.
      if (source.facts.finiteCollection === true) return true;
      const t = resolveTypeAlias(source.type);
      if (typeof t === 'object' && t.kind === 'list' && t.dimensions)
        return true;
      // A `Range` has a finite number of terms when its bounds are finite.
      const range = source.structureOf?.();
      return (
        range?.kind === 'application' &&
        range.head === 'Range' &&
        range.children.length >= 2 &&
        range.children.every(isFiniteBound)
      );
    }
    return false;
  });
  const reduced = extendedReductionType(operator, [
    { type: { kind: 'list', elements: body.type }, facts: body.facts },
  ]);
  if (reduced === undefined || finiteDomain) return reduced;
  const finite = finiteExtendedPart(stripNaN(body.type));
  const tier =
    finite !== undefined && factsOf(finite).integer ? 'integer' : 'real';
  return reduceType({
    kind: 'union',
    types: [tier, PLUS_INFINITY_TYPE, MINUS_INFINITY_TYPE, 'nan'],
  });
}

const NUMBER_OR_NAN_TYPE = parseType('number | nan');

/** A number or a list of any depth: the sum or the product of elements
 * that are numbers or lists whose cells the type does not state. */
const NUMBER_OR_LIST_OF_ANY_TYPE = parseType('number | list<any>');

/** A number, or a list of numbers of any depth: the sum or the product of
 * terms typed `unknown` (`listReductionType`). */
const BROADCASTABLE_NUMBER_TYPE = parseType('broadcastable<number>');

/**
 * The collection type of the operand of `Sum`/`Product`, when it is a list
 * or an abstract collection (`collection`, `indexed_collection`, `set`) of
 * a known element type. An abstract collection has no length, so its sum
 * or product may be that of an empty collection. A `Sum`/`Product` whose
 * element type is a row or a matrix was typed `number` for such an
 * operand, and a compiled parent then read the row as one number.
 */
type ShapedOperand = {
  kind: 'list' | 'collection' | 'indexed_collection' | 'set';
  elements: Type;
  /** As on `ListType`: absent for a plain list, a dimension list for a
   * tensor of known rank, `null` for a tensor of unknown rank. */
  dimensions?: number[] | null;
};
function shapedOperandType(d: OperandDescriptor): ShapedOperand | undefined {
  const t = resolveTypeAlias(d.type);
  if (typeof t !== 'object') return undefined;
  if (
    t.kind !== 'list' &&
    t.kind !== 'collection' &&
    t.kind !== 'indexed_collection' &&
    t.kind !== 'set'
  )
    return undefined;
  if (isUnboundedProducer(d)) return undefined;
  return t as ShapedOperand;
}

/**
 * The type of `Sum(xs)` when the elements of `xs` are points or rows of
 * numbers, not numbers.
 *
 * `Sum` adds the elements of its collection operand with `Add`, and `Add`
 * of two points (or two lists) of numbers is the point (or list) of the
 * sums of their components. So a list of points sums to a point, a list of
 * rows sums to a row, and a matrix sums to the row of its column sums:
 * `Sum([(1, 2), (3, 4)])` is `(4, 6)` and `Sum([[1, 2, 3], [4, 5, 6]])` is
 * `[5, 7, 9]`. Each component is typed by the rule of a scalar sum
 * (`extendedReductionType`): a sum of integers is an integer, a sum of
 * reals is a real.
 *
 * A list with no length may be empty, and the sum of an empty list is the
 * number `0`, so the type is then a union with `integer`.
 *
 * A component of a point whose type is, or has an arm that is, `unknown`,
 * `any` or `value` keeps that top type: `Sum([(1.5, x), (3, 4)])` with `x`
 * undeclared is `tuple<real, unknown>`, not `number`.
 *
 * Returns `undefined` when the operand is not a list of such elements, or a
 * component is not a number: the caller then answers `number`.
 */
function shapedSumType(d: OperandDescriptor): Type | undefined {
  const t = shapedOperandType(d);
  if (t === undefined) return undefined;

  // The type of a sum of many values of type `c`, or `undefined` when `c`
  // is not a number type.
  const componentSum = (c: Type): Type | undefined => {
    // `nan` is not a subtype of `number`, but a component may be `NaN`
    // (`Sum([(1, NaN), (2, 3)])` is `(3, NaN)`), and the scalar rule
    // handles it.
    if (!isSubtype(c, NUMBER_OR_NAN_TYPE)) return undefined;
    return extendedReductionType('Sum', [describeType(c)]) ?? 'number';
  };

  const dims = t.kind === 'list' ? t.dimensions : undefined;
  if (dims === null) {
    // A tensor of unknown rank (`tensor<U>`) sums along its first axis to
    // a cell when it is a vector and to a tensor of one rank less
    // otherwise; it may also be empty, and the sum of no elements is the
    // number `0`.
    const elements = componentSum(t.elements);
    if (elements === undefined) return undefined;
    return reduceType({
      kind: 'union',
      types: [elements, tensorOf(elements), 'integer'],
    });
  }
  if (dims !== undefined && dims.length > 1) {
    // A matrix (or a higher-rank list) sums along its first axis. A
    // dimension of unknown size (`-1`, as in `matrix<real>`) stays unknown;
    // when it is the first one, the matrix may have no rows, and the sum of
    // no rows is the number `0`.
    if (dims.some((n) => n === 0)) return undefined;
    const elements = componentSum(t.elements);
    if (elements === undefined) return undefined;
    const row: Type = { kind: 'list', elements, dimensions: dims.slice(1) };
    return dims[0] > 0
      ? row
      : reduceType({ kind: 'union', types: [row, 'integer'] });
  }

  let el = resolveTypeAlias(t.elements);
  if (typeof el !== 'object') return undefined;
  // An element that is a number or a list at run time (`broadcastable<T>`):
  // the sum is a number or a list too. A collection that may be empty sums
  // to the integer 0, which the sum of elements typed `nan` or `+oo` does
  // not include.
  if (el.kind === 'broadcastable') {
    const elements = componentSum(el.elements);
    if (elements === undefined) return undefined;
    const sum: Type = { kind: 'broadcastable', elements };
    return dims === undefined || dims[0] <= 0
      ? reduceType({ kind: 'union', types: [sum, 'integer'] })
      : sum;
  }
  // An element type that is a union of lists of numbers and numbers
  // (`number | vector<2>`, the elements of `Rest(g(x))` for
  // `g(t) = [t, 2t]` and `x: any`; `matrix<2x2> | vector<2>`, the elements
  // of `Rest(m(x))` for `m(t) = [[t, 2t], [3t, 4t]]`), with or without a
  // `missing` arm. The elements of one list may come from different arms
  // (`[0.5, [1, 2]]` for `list<real | vector<integer>>`), and a number
  // added to a list is added to each cell (the sum is `[1.5, 2.5]`). So a
  // list arm sums to a list of the same shape whose cells are the sum of
  // its cells and of every number arm, and the number arms alone sum to a
  // number. An absent element (`missing`) adds `NaN` to every cell
  // (`Sum([Missing, [1, 2]])` is `[NaN, NaN]`), and a list of absent
  // elements only sums to `NaN` (`Sum([Missing])`). An arm that is not
  // readable (a list of lists of no shape) makes the whole type
  // `undefined`.
  if (el.kind === 'union') {
    const all = el.types.map((m) => resolveTypeAlias(m));
    const absent = all.some((m) => m === 'missing');
    const members = all.filter((m) => m !== 'missing');
    const isList = (m: Type): m is ListType =>
      typeof m === 'object' && m.kind === 'list';
    if (
      members.some(isList) &&
      members.every((m) => isList(m) || isSubtype(m, NUMBER_OR_NAN_TYPE))
    ) {
      const scalars = members.filter((m) => !isList(m));
      const withOthers = (c: Type): Type =>
        reduceType({
          kind: 'union',
          types: [c, ...scalars, ...(absent ? (['nan'] as Type[]) : [])],
        });
      const parts: Type[] = [];
      for (const m of members) {
        if (!isList(m)) continue;
        if (m.dimensions && m.dimensions.some((n) => n === 0)) return undefined;
        const sum = componentSum(withOthers(m.elements));
        // A list arm whose cells are not numbers (the cells `N` of
        // `type alias N = list<N> | number`, a list of lists of any depth)
        // sums to a number or a list of any depth: the type says so, and
        // not `number`, which a list sum is not.
        if (sum === undefined) return NUMBER_OR_LIST_OF_ANY_TYPE;
        parts.push({ ...m, elements: sum });
      }
      if (scalars.length > 0 || absent) {
        const sum = componentSum(
          reduceType({
            kind: 'union',
            types: [...scalars, ...(absent ? (['nan'] as Type[]) : [])],
          })
        );
        if (sum === undefined) return undefined;
        parts.push(sum);
      }
      const sum = reduceType({ kind: 'union', types: parts });
      return dims === undefined || dims[0] <= 0
        ? reduceType({ kind: 'union', types: [sum, 'integer'] })
        : sum;
    }
  }
  // A list literal of points whose components differ in type has a union
  // of tuple types as its element type (`[(1, NaN), (2, 3)]` has the
  // elements `tuple<integer, integer> | tuple<integer, nan>`). When every
  // member is a tuple of the same length, read it as one tuple whose
  // components are the unions of the members' components.
  if (el.kind === 'union') {
    const members = el.types.map((m) => resolveTypeAlias(m));
    const first = members[0];
    if (
      typeof first !== 'object' ||
      first.kind !== 'tuple' ||
      !members.every(
        (m) =>
          typeof m === 'object' &&
          m.kind === 'tuple' &&
          m.elements.length === first.elements.length
      )
    )
      return undefined;
    const tuples = members as ReadonlyArray<typeof first>;
    el = {
      kind: 'tuple',
      elements: first.elements.map((c, i) => ({
        type: reduceType({
          kind: 'union',
          types: tuples.map((m) => m.elements[i].type),
        }),
      })),
    };
  }
  let shaped: Type | undefined;
  if (el.kind === 'tuple') {
    if (el.elements.length === 0) return undefined;
    const components: Type[] = [];
    for (const c of el.elements) {
      // A component that the type does not state (`unknown`, a top type, or
      // a union with such an arm) keeps that type: the sum of the points is
      // still a point, and its component may be a number, a list or another
      // value (`Sum` of the points `(PointX(p), t)` over `k`). The type
      // `number` does not hold the point, and a consumer would read the
      // point as one number.
      const r = resolveTypeAlias(c.type);
      const arms = (
        typeof r === 'object' && r.kind === 'union' ? r.types : [r]
      ).map((m) => resolveTypeAlias(m));
      const tops = arms.filter((m) => m === 'any' || m === 'value');
      if (tops.length > 0) {
        components.push(reduceType({ kind: 'union', types: tops }));
        continue;
      }
      if (arms.includes('unknown')) {
        components.push('unknown');
        continue;
      }
      const sum = componentSum(c.type);
      if (sum === undefined) return undefined;
      components.push(sum);
    }
    shaped = {
      kind: 'tuple',
      elements: el.elements.map((c, i) => ({ ...c, type: components[i] })),
    };
  } else if (el.kind === 'list') {
    // A row with no length keeps none, and a dimension of unknown size
    // (`-1`, as in `matrix<real>`) stays unknown. Rows of different lengths
    // do not add, and the sum is then an `incompatible-dimensions` error
    // value, which this type does not describe: the type describes the sum
    // of rows that add, as the type of `Add` of two lists with no length
    // does. A dimension of size 0 (an empty row) is not read. An element
    // that is a tensor of unknown rank (`tensor<U>`, whose `dimensions` is
    // `null`) has no dimension to read: the sum of such elements is a
    // tensor of the same unknown rank whose cells are the component sums,
    // which the spread below keeps.
    if (el.dimensions && el.dimensions.some((n) => n === 0)) return undefined;
    const elements = componentSum(el.elements);
    if (elements === undefined) return undefined;
    shaped = { ...el, elements };
  }
  if (shaped === undefined) return undefined;

  const mayBeEmpty = dims === undefined || dims[0] <= 0;
  return mayBeEmpty
    ? reduceType({ kind: 'union', types: [shaped, 'integer'] })
    : shaped;
}

/**
 * The top type (`any` or `value`) of a `Sum`/`Product` whose terms are
 * typed with it, or `undefined` for other terms. The terms are the body in
 * the `(body, limits…)` form, and the elements of the operand in the
 * `Sum(L)` form (or the operand itself, when it is typed `any` or `value`).
 *
 * A term of a top type may be a point or a list, and the sum of points is a
 * point: with `P: any` and `P := [(3, 4), (1, 1), (0, 0)]`,
 * `Sum(At(P, k), k, 1, 3)` evaluates to `(4, 5)`. So the type `number` does
 * not hold the value, and the result keeps the top type.
 *
 * A symbol whose type was inferred does not count: there `any` means "no
 * element type yet" (the validation of `First` writes
 * `indexed_collection<any>` on an undeclared base), and a numeric use
 * refines it.
 */
function bigOpTopType(
  ops: ReadonlyArray<OperandDescriptor>
): 'any' | 'value' | undefined {
  const body = ops[0];
  if (body === undefined) return undefined;
  const s = body.structureOf?.();
  if (s?.kind === 'symbol' && s.inferred === true) return undefined;
  const top = (type: Type | undefined): 'any' | 'value' | undefined => {
    const t = type === undefined ? undefined : resolveTypeAlias(type);
    return t === 'any' || t === 'value' ? t : undefined;
  };
  if (ops.length > 1) return top(body.type);
  const t = resolveTypeAlias(body.type);
  if (typeof t === 'string') return top(t);
  if (
    t.kind === 'list' ||
    t.kind === 'set' ||
    t.kind === 'collection' ||
    t.kind === 'indexed_collection'
  )
    return top(t.elements);
  return undefined;
}

/**
 * The type `t` without its top-level `missing` arm, when `t` is a union
 * with such an arm and at least one other arm; `undefined` otherwise.
 */
function stripTopLevelMissing(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'union') return undefined;
  const present = r.types.filter((m) => resolveTypeAlias(m) !== 'missing');
  if (present.length === 0 || present.length === r.types.length)
    return undefined;
  return present.length === 1
    ? present[0]
    : reduceType({ kind: 'union', types: present });
}

/**
 * The type of a sum (or a product) of many values of type `t`, when `t` is
 * not a number type but may hold a list; `undefined` otherwise.
 *
 * `Add` and `Multiply` map over a list, so the sum of values that may be
 * lists may be a list: with `g(t) = [t, 2t]` and `x = [1, 2]`, the elements
 * of `Rest(g(x))` are `[[2, 4]]` and their sum is `[2, 4]`. The type `number`
 * does not hold that value.
 *
 * - When `t` is, or has an option that is, `any` or `value`, a term may be
 *   a number, a list or a point, and the sum may be any of these: the
 *   result is that type.
 * - When `t` is, or has an option that is, `unknown`, the result is
 *   `broadcastable<number>`, the type `Add` and `Multiply` give for
 *   operands typed `unknown`: a number, or a list of numbers of any depth.
 * - When every option of `t` is a number, `NaN`, an absent value, or a list
 *   (with at least one list whose cells are not numbers), the result is
 *   `number | list<any>`: the sum of lists is a list whose cells the type
 *   does not state, and the sum of numbers is a number. An absent term
 *   adds `NaN`.
 * - Any other type (a string, a point) gives `undefined`, and the caller's
 *   own answer applies.
 */
function listReductionType(t: Type): Type | undefined {
  // An element-wise term of open depth can contribute a point as well
  // as a list. Reduction can widen its scalar cells (and an empty
  // collection gives the numeric identity).
  if (openDepthScalarArms(t) !== undefined)
    return openTriggerBroadcastType('number', true);
  const r = resolveTypeAlias(t);
  const options = (
    typeof r === 'object' && r.kind === 'union' ? r.types : [r]
  ).map((m) => resolveTypeAlias(m));
  const tops = options.filter((m) => m === 'any' || m === 'value');
  if (tops.length > 0) return reduceType({ kind: 'union', types: tops });
  if (options.includes('unknown'))
    return options.includes('missing')
      ? reduceType({ kind: 'union', types: [BROADCASTABLE_NUMBER_TYPE, 'nan'] })
      : BROADCASTABLE_NUMBER_TYPE;
  const isListOption = (m: Type): boolean =>
    m === 'list' ||
    (typeof m === 'object' &&
      (m.kind === 'list' || m.kind === 'broadcastable'));
  // A list of numbers is read by `shapedSumType` and `shapedProductType`.
  // When they give no type for it (`Product` of matrices that are not
  // square has no value and stays unevaluated), this reading does not give
  // one either. So at least one list option must have cells that are not
  // numbers (`list<unknown>`, a list of lists).
  const hasUnreadCells = (m: Type): boolean =>
    m === 'list' ||
    (typeof m === 'object' &&
      (m.kind === 'list' || m.kind === 'broadcastable') &&
      !isSubtype(m.elements, NUMBER_OR_NAN_TYPE));
  if (!options.some(hasUnreadCells)) return undefined;
  if (
    !options.every(
      (m) =>
        isListOption(m) ||
        m === 'missing' ||
        m === 'nothing' ||
        isSubtype(m, NUMBER_OR_NAN_TYPE)
    )
  )
    return undefined;
  return options.includes('missing')
    ? reduceType({ kind: 'union', types: [NUMBER_OR_LIST_OF_ANY_TYPE, 'nan'] })
    : NUMBER_OR_LIST_OF_ANY_TYPE;
}

/**
 * The type of `Sum(xs)` or `Product(xs)` when the elements of `xs` may be
 * lists and the readings of `shapedSumType` and `shapedProductType` do not
 * apply: the elements are typed `unknown` (`list<unknown>`, or a bare
 * `list`, whose elements the type does not state), or are a union with an
 * `unknown` option, or are lists whose cells are not numbers
 * (`list<list<unknown>>`). See `listReductionType` for the result.
 *
 * An operand typed `unknown` may itself be a list of lists, so it is read
 * as a list of elements typed `unknown`. An operand that may be absent as a
 * whole adds `NaN` (`Sum(Missing)` is `NaN`).
 *
 * A symbol whose type was inferred does not count, as in `bigOpTopType`:
 * its element type is a placeholder that a numeric use refines.
 */
function listElementReductionType(d: OperandDescriptor): Type | undefined {
  const s = d.structureOf?.();
  if (s?.kind === 'symbol' && s.inferred === true) return undefined;
  if (isUnboundedProducer(d)) return undefined;
  const elementsOf = (type: Type): Type | undefined => {
    const t = resolveTypeAlias(type);
    if (
      t === 'unknown' ||
      t === 'list' ||
      t === 'set' ||
      t === 'collection' ||
      t === 'indexed_collection'
    )
      return 'unknown';
    if (
      typeof t === 'object' &&
      (t.kind === 'list' ||
        t.kind === 'set' ||
        t.kind === 'collection' ||
        t.kind === 'indexed_collection')
    )
      return t.elements;
    return undefined;
  };
  const elements = elementsOf(d.type);
  if (elements !== undefined) return listReductionType(elements);
  const present = stripTopLevelMissing(d.type);
  if (present === undefined) return undefined;
  const presentElements = elementsOf(present);
  if (presentElements === undefined) return undefined;
  const reduced = listReductionType(presentElements);
  return reduced === undefined
    ? undefined
    : reduceType({ kind: 'union', types: [reduced, 'nan'] });
}

/**
 * The operand type `broadcastable<T>` read as a list, when `T` can hold a
 * list; `undefined` otherwise.
 *
 * A `broadcastable<T>` value is a `T` or a tensor of `T`. When `T` can hold
 * a list (`vector<2>`, `list<unknown>`), an element of the value is an
 * element of `T` or a `T`: the call `g(x)` for `g(t) = [t, 2t]` and
 * `x: any` is a vector of two numbers when `x` is a number, and a list of
 * such vectors when `x` is a list. So the operand is read as a list of the
 * elements that an index into it returns (`indexElementType`):
 * `list<number | vector<2>>` for `broadcastable<vector<2>>`. Its sum is a
 * number or a vector.
 *
 * When `T` cannot hold a list (`broadcastable<number>`), the operand is not
 * read here, and the caller's answer applies.
 */
function broadcastableAsList(type: Type): ListType | undefined {
  const t = resolveTypeAlias(type);
  if (typeof t !== 'object' || t.kind !== 'broadcastable') return undefined;
  // The walk recurses into union arms, so a self-referential alias
  // (`type alias cyc = cyc | number`) would unfold again at each level and
  // overflow the stack. The descent guard stops at the first repeat, and
  // that arm holds no list.
  const mayHoldList = (m: Type, seen?: AliasDescent): boolean => {
    const unfolded = unfoldAliasOnDescent(m, seen);
    if (unfolded === undefined) return false;
    const r = unfolded.type;
    if (typeof r === 'string')
      return (
        r === 'any' ||
        r === 'value' ||
        r === 'unknown' ||
        r === 'list' ||
        r === 'indexed_collection' ||
        r === 'collection'
      );
    if (r.kind === 'union')
      return r.types.some((x) => mayHoldList(x, unfolded.seen));
    return r.kind === 'list' || r.kind === 'broadcastable';
  };
  if (!mayHoldList(t.elements)) return undefined;
  const elements = indexElementType(t);
  return elements === undefined ? undefined : { kind: 'list', elements };
}

/**
 * Result type of a big-op (`Sum`/`Product`) in its `(body, limits…)` form.
 * Elementwise accumulation over a collection-valued body yields the same
 * indexed-collection type: summing (or multiplying) a `vector<2>`-, `list<T>`-
 * or tuple-valued body gives that same collection type. A scalar body — or the
 * arity-1 reducer form `Sum(L)`, which sums a collection's elements to a
 * scalar — types as `number`.
 *
 * Terms whose type does not exclude a list (typed `unknown`, a union of
 * numbers and lists, the elements of a `broadcastable<T>` whose `T` can hold
 * a list) are not read as numbers: their sum may be a list, and the result
 * type holds it (`listReductionType`, `broadcastableAsList`).
 *
 * The collection test is deliberately the TYPE test and not
 * `facts.indexed`: the fact also answers `true` from the operand's runtime
 * collection capability, which would carry a body type through for an
 * operand whose TYPE does not prove a collection — a claim the types alone
 * do not support.
 */
export function bigOpResultType(
  ops: ReadonlyArray<OperandDescriptor>,
  operator?: 'Sum' | 'Product'
): Type {
  const top = bigOpTopType(ops);
  if (top !== undefined) return top;
  // A string arm of the operand of the one-operand form is not reduced: the
  // sum of a string is an error, not a value. The other arms decide the
  // type: `Sum(Rest(y))` with `y: any` has an operand typed
  // `list<any> | string`, whose sum can be a list.
  if (ops.length === 1 && operator !== undefined) {
    const t = ops[0].type;
    if (typeof t === 'object' && t.kind === 'union') {
      const kept = t.types.filter((x) => x !== 'string');
      if (kept.length > 0 && kept.length < t.types.length)
        return bigOpResultType(
          [
            {
              type:
                kept.length === 1 ? kept[0] : { kind: 'union', types: kept },
              facts: ops[0].facts,
            },
          ],
          operator
        );
    }
  }
  if (ops.length === 1 && operator !== undefined) {
    // A `range` element of the collection is a list of integers: the sum of
    // `[1..2, 3..4]` is the row `[4, 6]`, as the sum of `[[1, 2], [3, 4]]`
    // is (`rangeElementsAsLists()`). (ROADMAP CE-496.)
    const asLists = rangeElementsAsLists(ops[0].type);
    if (asLists !== ops[0].type)
      ops = [
        {
          type: asLists,
          facts: ops[0].facts,
          structureOf: ops[0].structureOf,
        },
      ];
    const reduced = extendedReductionType(operator, ops);
    if (reduced !== undefined) return reduced;
    const shaped =
      operator === 'Sum' ? shapedSumType(ops[0]) : shapedProductType(ops[0]);
    if (shaped !== undefined) return shaped;
    // An operand that may be absent as a whole
    // (`list<number | vector<2>> | missing`): the sum or the product of its
    // present value has the shaped type, and the absent value gives `NaN`
    // (`Sum(Missing)` is `NaN`). Read with its `missing` arm, the operand
    // was no collection, and the type was `number`, which a row does not
    // hold.
    const present = stripTopLevelMissing(ops[0].type);
    if (present !== undefined) {
      const d: OperandDescriptor = {
        type: present,
        facts: ops[0].facts,
        structureOf: ops[0].structureOf,
      };
      const shapedPresent =
        operator === 'Sum' ? shapedSumType(d) : shapedProductType(d);
      if (shapedPresent !== undefined)
        return reduceType({ kind: 'union', types: [shapedPresent, 'nan'] });
    }
    const asList = broadcastableAsList(ops[0].type);
    if (asList !== undefined) {
      const d: OperandDescriptor = {
        type: asList,
        facts: ops[0].facts,
        structureOf: ops[0].structureOf,
      };
      const shapedList =
        operator === 'Sum' ? shapedSumType(d) : shapedProductType(d);
      if (shapedList !== undefined) return shapedList;
      const reducedList = listElementReductionType(d);
      if (reducedList !== undefined) return reducedList;
    }
    const listReduced = listElementReductionType(ops[0]);
    if (listReduced !== undefined) return listReduced;
  }
  const body = ops[0];
  if (ops.length > 1 && operator !== undefined && body !== undefined) {
    const reduced = bigOpOverDomainType(operator, body, ops.slice(1));
    if (reduced !== undefined) return reduced;
  }
  if (
    ops.length > 1 &&
    body !== undefined &&
    isSubtype(body.type, INDEXED_COLLECTION_SHAPE_TYPE)
  )
    return body.type;
  // A body that is only POSSIBLY a collection carries its `broadcastable<T>`
  // type through for the same reason: `broadcastable<T>` abbreviates the union
  // `T | list<T>`, so it covers both the scalar accumulation and
  // the element-wise one, and the big-op cannot decide between them until the
  // body evaluates. A `Which` whose condition is a comparison the engine
  // cannot statically prove will broadcast (`comparisonResultType` in
  // `library/relational-operator.ts`) is the case that produces such a body.
  const bodyType = body?.type;
  if (
    ops.length > 1 &&
    bodyType !== undefined &&
    typeof bodyType !== 'string' &&
    bodyType.kind === 'broadcastable'
  )
    return bodyType;
  // A body that may be a list and is not read above: a union of numbers and
  // lists (`At(g(x), k)` for `g(t) = [t, 2t]` and `x: any` is
  // `missing | number | vector<2>`), or a body typed `unknown` (`At(L, k)`
  // for `L: list<unknown>`). The terms may be lists, and their sum is then a
  // list. The terms are read as the elements of a list, as in the `Sum(L)`
  // form (`shapedSumType`, then `listReductionType`); a domain may be empty,
  // and so may a list with no length. A symbol whose type was inferred does
  // not count, as in `bigOpTopType`.
  const bodyStructure = body?.structureOf?.();
  if (
    ops.length > 1 &&
    operator !== undefined &&
    body !== undefined &&
    bodyType !== undefined &&
    !(bodyStructure?.kind === 'symbol' && bodyStructure.inferred === true)
  ) {
    const terms: OperandDescriptor = {
      type: { kind: 'list', elements: bodyType },
      facts: body.facts,
    };
    const shapedTerms =
      operator === 'Sum' ? shapedSumType(terms) : shapedProductType(terms);
    if (shapedTerms !== undefined) return shapedTerms;
    const listReduced = listReductionType(bodyType);
    if (listReduced !== undefined) return listReduced;
  }
  return 'number';
}

/**
 * The type of `Product(xs)` when the elements of `xs` are rows or square
 * matrices of numbers, not numbers.
 *
 * `Product` multiplies the elements of its collection operand with
 * `Multiply`, which takes the element-wise product of two rows and the
 * matrix product of two matrices. So a list of rows multiplies to a row, a
 * matrix to the row of the products of its columns, and a list of square
 * matrices to a matrix of the same size: `Product([[1, 2], [3, 4]])` is
 * `[3, 8]`. Each entry is typed by the rule of a scalar product
 * (`extendedReductionType`). This is the counterpart of `shapedSumType`;
 * the type was `number`, so a compiled parent read the row or the matrix as
 * one number.
 *
 * A list with no length may be empty, and the product of an empty list is
 * the number `1`, so the type is then a union with `integer`.
 *
 * Returns `undefined` for elements that are points (the product of two
 * points is an error), for matrices that are known not to be square in a
 * list that is not known to have exactly one element (the product of two
 * such matrices is an `incompatible-dimensions` error), and when an entry is
 * not a number. The `Product` type handler then answers `number`, or
 * `unknown` when the list can hold one matrix (`productOfCollectionType()`,
 * `library/arithmetic.ts`).
 */
function shapedProductType(d: OperandDescriptor): Type | undefined {
  const t = shapedOperandType(d);
  if (t === undefined) return undefined;

  const entryProduct = (c: Type): Type | undefined => {
    if (!isSubtype(c, NUMBER_OR_NAN_TYPE)) return undefined;
    return extendedReductionType('Product', [describeType(c)]) ?? 'number';
  };

  const dims = t.kind === 'list' ? t.dimensions : undefined;
  if (dims === null) {
    // A tensor of unknown rank (`tensor<U>`) multiplies its elements to a
    // cell when it is a vector, and to a tensor of one rank less when its
    // rows multiply (a matrix known not to be square has no product, and
    // the call stays unevaluated; that case is not described). It may also
    // be empty, and the product of no elements is the number `1`.
    const elements = entryProduct(t.elements);
    if (elements === undefined) return undefined;
    return reduceType({
      kind: 'union',
      types: [elements, tensorOf(elements), 'integer'],
    });
  }
  if (dims !== undefined && dims.length > 2 && dims[0] !== 0) {
    // A tensor of rank 3 or more is a list of `dims[0]` tensors of one rank
    // less: `tensor<integer^(2x2x2)>`, the type of a list of two 2x2
    // matrices, is read as `list<matrix<integer^(2x2)>>` of length 2, and
    // the rule for a list of matrices below types it. Without this, the
    // product of such a list was typed `number`, which its value, a matrix,
    // is not.
    return shapedProductType({
      facts: d.facts,
      structureOf: d.structureOf,
      type: {
        kind: 'list',
        elements: {
          kind: 'list',
          elements: t.elements,
          dimensions: dims.slice(1),
        },
        dimensions: [dims[0]],
      },
    });
  }
  if (dims !== undefined && dims.length > 1) {
    // A matrix operand is a list of rows, which multiply element-wise. A
    // dimension of unknown size (`-1`) stays unknown; when it is the first
    // one, the matrix may have no rows, and the product of no rows is the
    // number `1`.
    if (dims.length !== 2 || dims.some((n) => n === 0)) return undefined;
    const elements = entryProduct(t.elements);
    if (elements === undefined) return undefined;
    const row: Type = { kind: 'list', elements, dimensions: dims.slice(1) };
    return dims[0] > 0
      ? row
      : reduceType({ kind: 'union', types: [row, 'integer'] });
  }
  const el = resolveTypeAlias(t.elements);
  if (typeof el !== 'object') return undefined;
  // An element that is a number or a list at run time (`broadcastable<T>`):
  // the product is a number or a list too. A collection that may be empty
  // multiplies to the integer 1, which the product of elements typed `nan`
  // or `+oo` does not include.
  if (el.kind === 'broadcastable') {
    const elements = entryProduct(el.elements);
    if (elements === undefined) return undefined;
    const product: Type = { kind: 'broadcastable', elements };
    return dims === undefined || dims[0] <= 0
      ? reduceType({ kind: 'union', types: [product, 'integer'] })
      : product;
  }
  // An element type that is a union of lists of numbers and numbers
  // (`number | vector<2>`, `number | tensor<number>`), with or without a
  // `missing` arm: as for `shapedSumType`, a list arm multiplies to a list
  // of the same shape (a row element-wise, a square matrix as a matrix, a
  // tensor of unknown rank as a tensor) whose entries are products of its
  // entries and of every number arm, and the number arms alone multiply to
  // a number. An absent element adds `NaN`. A matrix known not to be square
  // has no product, and the type is not read.
  if (el.kind === 'union') {
    const all = el.types.map((m) => resolveTypeAlias(m));
    const absent = all.some((m) => m === 'missing');
    const members = all.filter((m) => m !== 'missing');
    const isRow = (m: Type): m is ListType =>
      typeof m === 'object' &&
      m.kind === 'list' &&
      (m.dimensions === undefined ||
        m.dimensions === null ||
        m.dimensions.length === 1 ||
        (m.dimensions.length === 2 &&
          (m.dimensions[0] < 0 ||
            m.dimensions[1] < 0 ||
            m.dimensions[0] === m.dimensions[1])));
    if (
      !members.some(isRow) ||
      !members.every((m) => isRow(m) || isSubtype(m, NUMBER_OR_NAN_TYPE))
    )
      return undefined;
    const scalars = members.filter((m) => !isRow(m));
    const absentArm: Type[] = absent ? ['nan'] : [];
    const parts: Type[] = [];
    for (const m of members) {
      if (!isRow(m)) continue;
      if (m.dimensions && m.dimensions.some((n) => n === 0)) return undefined;
      const product = entryProduct(
        reduceType({
          kind: 'union',
          types: [m.elements, ...scalars, ...absentArm],
        })
      );
      // Cells that are not numbers: a number or a list of any depth, as
      // for `shapedSumType`.
      if (product === undefined) return NUMBER_OR_LIST_OF_ANY_TYPE;
      parts.push({ ...m, elements: product });
    }
    if (scalars.length > 0 || absent) {
      const product = entryProduct(
        reduceType({ kind: 'union', types: [...scalars, ...absentArm] })
      );
      if (product === undefined) return undefined;
      parts.push(product);
    }
    const product = reduceType({ kind: 'union', types: parts });
    return dims === undefined || dims[0] <= 0
      ? reduceType({ kind: 'union', types: [product, 'integer'] })
      : product;
  }
  if (el.kind !== 'list') return undefined;
  const elDims = el.dimensions;
  // An element that is a tensor of unknown rank (`tensor<U>`, whose
  // `dimensions` is `null`) is not known not to be square, so it is not
  // refused; the product of such elements is a tensor of the same unknown
  // rank, which the spread below keeps.
  if (elDims) {
    // A dimension of unknown size (`-1`, as in `matrix<real>`) stays
    // unknown; a matrix is refused only when it is KNOWN not to be square.
    // A list of exactly one such matrix is not refused: `Product` multiplies
    // the elements starting from `1`, so its product is that matrix. A list
    // of no known length is refused, since it may have two elements.
    if (elDims.some((n) => n === 0)) return undefined;
    if (elDims.length > 2) return undefined;
    if (
      elDims.length === 2 &&
      elDims[0] > 0 &&
      elDims[1] > 0 &&
      elDims[0] !== elDims[1] &&
      dims?.[0] !== 1
    )
      return undefined;
  }
  const elements = entryProduct(el.elements);
  if (elements === undefined) return undefined;
  const shaped: Type = { ...el, elements };

  const mayBeEmpty = dims === undefined || dims[0] <= 0;
  return mayBeEmpty
    ? reduceType({ kind: 'union', types: [shaped, 'integer'] })
    : shaped;
}

/**
 * Result type for the elementary/inverse trig and log functions, dispatched by
 * operator so that pole-capable and domain-restricted operators do not claim
 * `real` where their values are complex/infinite/NaN.
 */
export function elementaryFunctionType(
  operator: string,
  ops: ReadonlyArray<OperandDescriptor>
): Type {
  switch (operator) {
    case 'Ln':
    case 'Log':
    case 'Lb':
    case 'Lg':
    case 'Log2':
    case 'Log10':
      return logType(ops);

    case 'Tan':
    case 'Sec':
    case 'Csc':
    case 'Cot':
    case 'Coth':
    case 'Csch':
      return poleReciprocalType(operator, ops);

    // Pole-free hyperbolics at a provably real ±∞: `sinh`/`cosh`/`arsinh`
    // send it to a PROVABLE ±∞/+∞ (`+oo | -oo`), while `tanh(±∞) = ±1` and
    // `sech(±∞) = 0` are finite reals. (The circular Sin/Cos give NaN at ±∞
    // and correctly keep `number` via `numericTypeHandler`.) The realness
    // test is the TYPE's, and it is EXTENDED realness: the bare name `real`
    // denotes the finite reals, so a `±∞` operand — which is exactly what
    // these arms exist for — does not match it, and testing `real` alone
    // made both arms unreachable. NaN types `nan`, which is outside the
    // extended real line, so `sinh(NaN)` and `tanh(NaN)` still fall through
    // to `numericTypeHandler` and claim the top type rather than a value NaN
    // is not a member of.
    case 'Sinh':
    case 'Cosh':
    case 'Arsinh':
      if (
        ops[0] !== undefined &&
        ops[0].facts.finite === false &&
        factsOf(ops[0].type).extendedReal
      )
        return SIGNED_INFINITY_TYPE;
      return numericTypeHandler(ops);
    case 'Tanh':
    case 'Sech':
      if (
        ops[0] !== undefined &&
        ops[0].facts.finite === false &&
        factsOf(ops[0].type).extendedReal
      )
        return 'real';
      return numericTypeHandler(ops);

    case 'Arcsin':
    case 'Arccos':
      return boundedInverseTrigType(ops, ARCSIN_DOMAIN);

    case 'Arcsec':
    case 'Arccsc':
      return boundedInverseTrigType(ops, ARCSEC_DOMAIN);

    case 'Arctan':
    case 'Arccot':
      return arctanType(ops);

    // Inverse hyperbolic functions with real poles / restricted real domains.
    // `artanh(±1) = ±∞`, `arcoth(±1) = ±∞`, `arsech(0) = +∞`, `arcsch(0) = ~oo`
    // are non-finite, and outside the real domain the value is complex, so
    // neither may claim `real`.
    case 'Artanh':
      return boundedInverseTrigType(ops, ARTANH_DOMAIN);
    case 'Arcoth':
      return boundedInverseTrigType(ops, ARCOTH_DOMAIN);
    case 'Arsech':
      return boundedInverseTrigType(ops, ARSECH_DOMAIN);
    case 'Arcsch':
      return boundedInverseTrigType(ops, ARCSCH_DOMAIN);
    case 'Arcosh':
      return boundedInverseTrigType(ops, ARCOSH_DOMAIN);

    default:
      return numericTypeHandler(ops);
  }
}

/**
 * `Adjoin(R, a, b, …)` — the ring `R` with `a`, `b`, … adjoined.
 *
 * Every element of the adjunction is a polynomial in the adjoined elements
 * with coefficients in `R`, so the smallest sound element type is the **join**
 * of the base ring's element type and the types of the adjoined elements:
 * `ℤ[√2]` is a set of finite reals, `ℤ[i]` a set of finite complexes, and
 * `ℤ[x]` (an indeterminate of unknown type) widens all the way to `unknown`.
 *
 * No non-finite value is introduced by adjunction, so no `+oo | -oo`
 * claim is made (nor withheld): the finiteness of the result is exactly the
 * finiteness carried by the operands' own types.
 */
export function adjoinType(ops: ReadonlyArray<OperandDescriptor>): Type {
  const base = ops[0];
  const baseElements =
    (base ? collectionElementType(base.type) : undefined) ?? 'unknown';
  const adjoined = ops.slice(1).map((d) => d.type);
  // `widen` treats `unknown` as "no information" and drops it, which would let
  // `ℤ[x]` (an INDETERMINATE) claim `set<integer>` — unsound, since the
  // elements are polynomials in `x`, not integers. An adjunct carrying no type
  // information takes the whole claim to `unknown`.
  if (baseElements === 'unknown' || adjoined.some((t) => t === 'unknown'))
    return { kind: 'set', elements: 'unknown' };
  return { kind: 'set', elements: widen(baseElements, ...adjoined) };
}

/**
 * `QuotientRing(R, m)` — the quotient of the ring `R` by the ideal generated
 * by `m` (`ℤ_n` = `ℤ/nℤ`).
 *
 * An element is a residue class, which no element of the base represents
 * (7 and 2 are one element of ℤ/5ℤ, so `set<integer>` would be wrong). The
 * classes of the library `Integers` are `ResidueClass` values, typed
 * `residue`: `QuotientRing(Integers, n)` is a `set<residue>`. For any other
 * base the engine has no value for an element, and the element type is
 * `unknown`, as for an `Adjoin` adjunct the engine cannot type.
 */
export function quotientRingType(ops: ReadonlyArray<OperandDescriptor>): Type {
  const base = ops[0]?.structureOf?.();
  if (base?.kind === 'symbol' && base.name === 'Integers' && base.system)
    return { kind: 'set', elements: 'residue' };
  return { kind: 'set', elements: 'unknown' };
}

/**
 * `MatrixSpace(F, m, n)` — the set of the m×n matrices with entries in `F`.
 *
 * An element is a matrix whose cells are elements of `F`: the type is a
 * set of `matrix<E^(mxn)>`, with `E` the element type of `F`. A dimension
 * that is not a positive integer literal (a symbol) is an open axis.
 */
export function matrixSpaceType(ops: ReadonlyArray<OperandDescriptor>): Type {
  const cells =
    (ops[0] ? collectionElementType(ops[0].type) : undefined) ?? 'number';
  const dims = [ops[1], ops[2]].map((d) => spaceDimension(d) ?? -1);
  return {
    kind: 'set',
    elements: { kind: 'list', elements: cells, dimensions: dims },
  };
}

/**
 * `VectorSpace(F, n)` — the set of the vectors of `n` entries in `F`.
 *
 * An element is a vector or a tuple (a point) of `n` entries of `F`: the
 * type is a set of `vector<E^n> | tuple<E, …, E>`, with `E` the element type
 * of `F`. A dimension that is not a positive integer literal (a symbol)
 * gives `vector<E>`, a vector of any length. The tuple arm is a bare
 * `tuple` when the dimension is a symbol or larger than
 * `MAX_SPACE_TUPLE_ARITY`: a tuple type holds one slot per entry.
 */
export function vectorSpaceType(ops: ReadonlyArray<OperandDescriptor>): Type {
  const entries =
    (ops[0] ? collectionElementType(ops[0].type) : undefined) ?? 'number';
  const n = spaceDimension(ops[1]);
  const tuple: Type =
    n !== undefined && n <= MAX_SPACE_TUPLE_ARITY
      ? {
          kind: 'tuple',
          elements: Array.from({ length: n }, () => ({ type: entries })),
        }
      : 'tuple';
  return {
    kind: 'set',
    elements: {
      kind: 'union',
      types: [
        { kind: 'list', elements: entries, dimensions: [n ?? -1] },
        tuple,
      ],
    },
  };
}

const MAX_SPACE_TUPLE_ARITY = 16;

/** The value of a dimension of `MatrixSpace` or `VectorSpace` that is a
 * positive integer literal, as a safe integer, otherwise `undefined`. */
function spaceDimension(d: OperandDescriptor | undefined): number | undefined {
  const s = d?.structureOf?.();
  if (s?.kind !== 'number' || s.rational === undefined) return undefined;
  const [num, den] = s.rational;
  if (den !== 1n || num < 1n || num > BigInt(Number.MAX_SAFE_INTEGER))
    return undefined;
  return Number(num);
}

/**
 * The type an operand contributes to a COMPOSITE type a handler builds from
 * its operands — a tuple's component, a list's or set's element, a
 * sequence's slot.
 *
 * A composite type synthesized from operands is a STORED contract, and a
 * stored contract carries a number literal's TIER, never its literal type:
 * `(√2, 1)` types `tuple<real, integer>`, not `tuple<real<1.4..1.5>,
 * integer>`. (Literal value types belong to number-literal nodes only —
 * ruling of 2026-08-27, stated in `docs/TYPE-SYSTEM.md` §"Number literal
 * types".) The tier is read off the literal's structure, which reads the
 * value and never builds the literal type. Every other operand contributes
 * its handler-visible type as it stands: a range claim on an application
 * (`Abs(x)` → `real<0..>`) or on a declared constant (`Pi`) is a claim
 * about a value, not literal cargo, and stays; a value node a handler
 * echoes is widened once more at the storage seam (`widenValueTypes`).
 */
export function storedComponentTypeD(d: OperandDescriptor): Type {
  const s = d.structureOf?.();
  return s?.kind === 'number' ? s.tier : d.type;
}
