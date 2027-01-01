import { partialValueFits } from './type-compatibility-error.js';
import type {
  TupleType,
  Type,
  TypeReference,
} from '../../common/type/types.js';
import {
  hasRecordField,
  isComplexInfinityValue,
  requiredFieldKeys,
} from '../../common/type/types.js';
import { isSubtype, provablyDisjoint } from '../../common/type/subtype.js';
import { aliasDefinitionAt } from '../../common/type/instantiate.js';

import type { Expression, NumberLiteralInterface } from '../global-types.js';
import { BigDecimal } from '../../big-decimal/index.js';
import {
  ExactNumericValue,
  orderExactAgainstInexact,
} from '../numeric-value/exact-numeric-value.js';

import { matchesForValueCheck } from './broadcast-cell-widening.js';
import { exactCompareNumbers } from './constraint-subject.js';
import {
  isAbsentSymbol,
  isCharacter,
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from './type-guards.js';

/**
 * Value membership — does a *concrete value* inhabit a type containing
 * value-kind (literal) or bounded-numeric components?
 *
 * See `docs/TYPE-SYSTEM.md`.
 *
 * Subtyping compares a value's *synthesized* type (`ce.box(0).type` is
 * `integer`), which can never witness membership in a value type such
 * as `0` — the type would reject its own witness. This predicate tests the
 * value itself. It is consulted as an ADMISSION fallback wherever a concrete
 * value is at hand (argument validation, assign compatibility, overload arm
 * filtering) and never replaces the synthesized-type check.
 *
 * Contract:
 * - **Side-effect-free**: never evaluates; the only indirection followed is
 *   one symbol → literal-value hop through the symbol's existing binding.
 * - **Exactness (D1)**: number comparison is `isSame` — the engine's exact
 *   value identity (`0.0` boxes to the exact integer `0`; `3.5 ≡ 7/2`).
 *   `NaN` is a member of exactly the `NaN` value type (amended 2026-08-02;
 *   see `acceptsValueLiteral`) and of no other value type or range. Range
 *   endpoints are inclusive, except an endpoint the type excludes
 *   (`real<0<..>`). The same "match only themselves" rule covers the
 *   unsigned complex infinity `~oo`, whose value type carries a tagged
 *   sentinel instead of a JavaScript number (see `acceptsValueLiteral`).
 * - **Primitives that no value synthesizes**: membership in a primitive name
 *   normally coincides with subtyping the value's synthesized type, but the
 *   `nan` and `infinity` primitives name values whose synthesized type is
 *   still the wide `number`, so subtyping alone would make each of them
 *   reject its own members. Those two are decided on the value (see
 *   `accepts`).
 * - Error values are members of nothing.
 * - **Composite values**: a dictionary, a list, a set or a tuple that is not a
 *   concrete value is read component by component (`admissionByComponents`),
 *   also at a type with no value component: the type of `{a: 2}` is
 *   `record{a: integer}`, not `record{a: integer<0..9>}`. A composite with a
 *   component that is a variable symbol is not a member: the answer is kept
 *   with a stored value, and a later assignment can change the symbol.
 * - **Tuple names**: a tuple is a member of a tuple type with names only when
 *   it has those names. `admissionOf` admits `(3, 4)` at a parameter of type
 *   `tuple<x: integer, y: integer>`; this predicate does not.
 * - `false` means "not provably a member" — another symbolic or
 *   partially-known expression yields `false` and the caller keeps its
 *   ordinary behavior (the tri-state refinement is Phase 1 of the design).
 */
export function typeAcceptsValue(
  expr: Expression,
  type: Type | undefined
): boolean {
  if (type === undefined) return false;
  // The answer is kept with the stored value (`storeAdmission()`), so a
  // component that a later assignment can change decides nothing: with
  // `a := 2`, `{a: a}` is not a `record{a: integer}` for good.
  if (holdsVariableComponent(expr)) return false;
  const v = concreteValueOf(expr);
  if (v === undefined)
    return expr.isValid && admissionByComponents(expr, type, true) === 'admit';

  // Fast bail: without a value-kind/bounded-numeric component, membership
  // coincides with subtyping and the caller has already checked that. The
  // `nan` and `infinity` primitives are the exception — they are decided on
  // the value by `accepts` — so this entry point does not answer for them;
  // `admissionOf` reaches `accepts` directly and does.
  //
  // The names of a tuple type are part of it: `(3, 4)` is not a
  // `tuple<x: integer<0..9>, y: integer>`, as it is not a
  // `tuple<x: integer, y: integer>`.
  return hasValueComponent(type) && accepts(v, type, undefined, true);
}

/**
 * Whether the value `v` is of type `t`: the check whose answer decides a
 * value, such as a type test (`(2, 3) is tuple<integer<0..9>, integer>`) or
 * the store of a value in an array cell or in a field of an object. The type
 * of a composite value gives the tier of each number in it
 * (`tuple<integer, integer>`), so a value whose type does not match is read
 * component by component.
 */
export function valueHasType(v: Expression, t: Type): boolean {
  return matchesForValueCheck(v, t) || typeAcceptsValue(v, t);
}

/** The refusal of a store into a typed slot that holds expressions. */
export function slotStoreRefusal(
  v: Expression,
  t: Type
): Expression | undefined {
  const fits = partialValueFits(v, t, true, valueHasType) ?? valueHasType(v, t);
  return fits ? undefined : v.engine.typeError(t, v.type, v);
}

/**
 * Tri-state admission of one operand against one parameter type
 * (`docs/TYPE-SYSTEM.md`) — ONE
 * implementation consumed by both static resolution and the runtime clause
 * selector, so the two can never disagree.
 *
 * - `'admit'` — the operand certainly satisfies the parameter: a fully-known
 *   concrete value passing membership, or a static type that is a subtype of
 *   the parameter.
 * - `'refute'` — certainly not: a fully-known concrete value failing
 *   membership, or a static type PROVABLY disjoint from the parameter.
 *   Refutation from a static type uses `provablyDisjoint` — `couldMatch`
 *   answers "could be" and `!isDisjointFrom` is not the same claim; only
 *   proven disjointness refutes.
 * - `'undecidable'` — neither: e.g. a symbolic operand against a value-type
 *   parameter. Unknown/`any` operands are always undecidable (an unknown
 *   operand never refutes — same rule as `validateArguments`).
 *
 * Write-free: never infers or narrows.
 */
export type Admission = 'admit' | 'refute' | 'undecidable';

export function admissionOf(op: Expression, param: Type): Admission {
  return admission(op, param, false);
}

/** `admissionOf()`. With `named`, a tuple is of a tuple type only when it has
 * the names of its slots: a parameter accepts `(3, 4)` at
 * `tuple<x: integer, y: integer>`, but the tuple is not a value of that
 * type. */
function admission(op: Expression, param: Type, named: boolean): Admission {
  if (!op.isValid) return 'refute';

  const opType = op.type;
  if (opType.isUnknown || opType.type === 'any') return 'undecidable';

  // A static subtype match admits regardless of value components: a symbol
  // DECLARED type `0` (no value yet) statically satisfies parameter `0` —
  // classifying it undecidable would needlessly block dispatch and widen
  // result types.
  if (opType.matches(param)) return 'admit';

  // A FULLY-KNOWN concrete value decides EXACTLY, in BOTH directions, against
  // ANY parameter (USER RULING 2026-08-12): a fully-known value never keeps
  // dispatch inert. `accepts` implements the total §4.1 membership definition
  // — value components test the value, everything else falls back to
  // subtyping the value's synthesized type, which for a literal IS its
  // principal type — so it refutes as precisely as it admits.
  //
  // The `hasValueComponent` fast bail (`typeAcceptsValue`) is sound for
  // ADMISSION only: without a value component, membership coincides with the
  // subtype check already made above. It is NOT sound for REFUTATION —
  // failing to match `integer` is a refutation for the value `0.3` but only
  // an open question for a symbol. That asymmetry is why the verdict is
  // taken here, on the value, rather than through `typeAcceptsValue`.
  //
  // This subsumes the former NaN carve-out (`NaN` vs a `real` parameter was
  // "undecidable" — its synthesized type is the wide `number`, so neither
  // the subtype match above nor disjointness below could settle it): NaN is
  // simply one fully-known value among all the others.
  const v = concreteValueOf(op);
  if (v !== undefined)
    return accepts(v, param, undefined, named) ? 'admit' : 'refute';

  const byComponents = admissionByComponents(op, param, named);
  if (byComponents !== 'undecidable') return byComponents;

  // No concrete value: a value component keeps the answer open, and so does
  // any other parameter, unless the STATIC types are already disjoint (an
  // operand typed `string` can never inhabit `0`).
  return provablyDisjoint(opType.type, param) ? 'refute' : 'undecidable';
}

/** `list<any>`: a value of this type is a list. */
const LIST_OF_ANY: Type = Object.freeze({ kind: 'list', elements: 'any' });

/**
 * The admission of a dictionary, or of a `List`, `Set` or `Tuple` that is not
 * a concrete value (`concreteValueOf()`), read component by component. The
 * type of such a value holds the tier of each number in it, not the number:
 * `{a: 2}` is a `record{a: integer}`, which is not a subtype of
 * `record{a: integer<0..9>}`, although the value is of that type.
 *
 * A dictionary is refuted at a record type by a missing key, by a key that
 * the record does not have, or by a field that is refuted, and at a
 * dictionary type by a value that is refuted. In every other
 * case, a component that is not admitted gives `'undecidable'`: the
 * callers decide the other collections by their types. `'undecidable'` is
 * also the answer for an expression that is none of these values.
 *
 * `named` is that of `admission()`. `seen` holds the transparent aliases
 * unfolded for `v` itself, and is dropped for a component, which is a smaller
 * value.
 */
function admissionByComponents(
  v: Expression,
  t: Type,
  named: boolean,
  seen: ReadonlyArray<TypeReference> = []
): Admission {
  if (typeof t === 'string') return 'undecidable';
  const dictionary = isDictionary(v);
  if (
    !dictionary &&
    !isFunction(v, 'List') &&
    !isFunction(v, 'Tuple') &&
    !isFunction(v, 'Set')
  )
    return 'undecidable';

  const all = (xs: ReadonlyArray<Expression>, element: Type): Admission =>
    xs.every((x) => componentAdmission(x, element, named) === 'admit')
      ? 'admit'
      : 'undecidable';

  switch (t.kind) {
    case 'reference': {
      // A value of a nominal type is tagged: its definition is not read.
      if (t.alias !== true || seen.includes(t)) return 'undecidable';
      const def = aliasDefinitionAt(t);
      if (def === undefined) return 'undecidable';
      return admissionByComponents(v, def, named, [...seen, t]);
    }
    case 'union': {
      let refuted = true;
      for (const arm of t.types) {
        if (isSubtype(v.type.type, arm)) return 'admit';
        const a = admissionByComponents(v, arm, named, seen);
        if (a === 'admit') return 'admit';
        if (a !== 'refute' && !provablyDisjoint(v.type.type, arm))
          refuted = false;
      }
      return refuted ? 'refute' : 'undecidable';
    }
    case 'record': {
      if (!dictionary) return 'undecidable';
      const keys = v.keys;
      if (
        keys.some((k) => !hasRecordField(t, k)) ||
        requiredFieldKeys(t).some((k) => !keys.includes(k))
      )
        return 'refute';
      let result: Admission = 'admit';
      for (const k of keys) {
        const a = componentAdmission(v.get(k)!, t.elements[k], named);
        if (a === 'refute') return 'refute';
        if (a === 'undecidable') result = 'undecidable';
      }
      return result;
    }
    case 'dictionary': {
      if (!dictionary) return 'undecidable';
      // Each value must be of the type of the values, as each field of a
      // record must be of the type of its field.
      let result: Admission = 'admit';
      for (const x of v.values) {
        const a = componentAdmission(x, t.values, named);
        if (a === 'refute') return 'refute';
        if (a === 'undecidable') result = 'undecidable';
      }
      return result;
    }
    case 'tuple':
      return isFunction(v, 'Tuple') &&
        v.nops === t.elements.length &&
        (!named || hasSlotNames(v, t)) &&
        v.ops.every(
          (x, i) => componentAdmission(x, t.elements[i].type, named) === 'admit'
        )
        ? 'admit'
        : 'undecidable';
    case 'set':
      return isFunction(v, 'Set') ? all(v.ops, t.elements) : 'undecidable';
    case 'collection':
      return isFunction(v, 'List') || isFunction(v, 'Set')
        ? all(v.ops, t.elements)
        : 'undecidable';
    case 'indexed_collection':
      return isFunction(v, 'List') ? all(v.ops, t.elements) : 'undecidable';
    case 'list': {
      if (!isFunction(v, 'List')) return 'undecidable';
      // The shape of a matrix or of a tensor is decided by the types.
      if (t.dimensions === null || (t.dimensions?.length ?? 0) > 1)
        return 'undecidable';
      const length = t.dimensions?.[0];
      if (
        length !== undefined &&
        Number.isFinite(length) &&
        length >= 0 &&
        v.nops !== length
      )
        return 'undecidable';
      // The elements of a rank-1 tensor are cells, and a cell is not a list:
      // a value with an element that can be a list is decided by the types,
      // which read the rank.
      if (
        t.dimensions !== undefined &&
        v.ops.some(
          (x) =>
            isFunction(x, 'List') || !provablyDisjoint(x.type.type, LIST_OF_ANY)
        )
      )
        return 'undecidable';
      return all(v.ops, t.elements);
    }
    default:
      return 'undecidable';
  }
}

/** The admission of the component `x` of a composite value. An absent
 * component and a `NaN` are not refuted: whether a call accepts them at a
 * type that does not hold them is the decision of the caller. */
function componentAdmission(x: Expression, t: Type, named: boolean): Admission {
  const a = admission(x, t, named);
  return a === 'refute' && x.isValid && (x.isNaN === true || isAbsentSymbol(x))
    ? 'undecidable'
    : a;
}

/** Whether a component of the list, set, tuple or dictionary `expr`, at any
 * depth, is a symbol whose value is not constant. */
function holdsVariableComponent(expr: Expression): boolean {
  const variable = (x: Expression): boolean => {
    if (isSymbol(x))
      return !isBooleanLiteral(x) && x.valueDefinition?.isConstant !== true;
    return holdsVariableComponent(x);
  };
  if (isDictionary(expr)) return expr.values.some(variable);
  if (
    isFunction(expr, 'List') ||
    isFunction(expr, 'Tuple') ||
    isFunction(expr, 'Set')
  )
    return expr.ops.some(variable);
  return false;
}

/** Whether the tuple `v` has the name of each named slot of `t`. */
function hasSlotNames(v: Expression, t: TupleType): boolean {
  if (t.elements.every((e) => e.name === undefined)) return true;
  const own = v.type.type;
  return (
    typeof own !== 'string' &&
    own.kind === 'tuple' &&
    t.elements.every(
      (e, i) => e.name === undefined || own.elements[i]?.name === e.name
    )
  );
}

/** Does `type` contain a component whose membership depends on the VALUE
 * (a literal value type or a bounded numeric), so that `typeAcceptsValue`
 * could answer differently from subtyping? */
export function hasValueComponent(t: Type): boolean {
  return valueComponent(t, undefined);
}

/** `hasValueComponent`, carrying the set of alias references currently being
 * unfolded on THIS path — the same cycle guard `isSubtype` applies at its own
 * unfold sites (`common/type/subtype.ts`), which this predicate previously
 * lacked: a self-recursive alias (`type alias json = … | list<json>`) unfolded
 * forever and overflowed the stack.
 *
 * Answering `false` on re-entry is EXACT here, not merely conservative: every
 * component reachable by going around the cycle is also reachable on the first
 * unfold, so no value component can be lost by cutting the back edge.
 *
 * The set is path-scoped (each frame deletes its own entry in a `finally`) and
 * allocated lazily at the first reference, so the ground-type path — types with
 * no reference in them at all — allocates nothing. */
function valueComponent(
  t: Type,
  seen: Set<TypeReference> | undefined
): boolean {
  if (typeof t === 'string') return false;
  switch (t.kind) {
    case 'value':
    case 'numeric':
      return true;
    case 'union':
    case 'intersection':
      return t.types.some((x) => valueComponent(x, seen));
    case 'negation':
      return valueComponent(t.type, seen);
    case 'reference': {
      // Structural aliases unfold; a nominal reference stays opaque. The
      // definition is read with the type arguments of a parameterized alias
      // substituted (`aliasDefinitionAt`), as the subtype relation reads it.
      if (t.alias !== true) return false;
      const def = aliasDefinitionAt(t);
      if (def === undefined) return false;
      if (seen === undefined) seen = new Set();
      else if (seen.has(t)) return false; // cycle — cut the back edge
      seen.add(t);
      try {
        return valueComponent(def, seen);
      } finally {
        seen.delete(t);
      }
    }
    case 'broadcastable':
    case 'list':
      return valueComponent(t.elements, seen);
    case 'tuple':
      return t.elements.some((e) => valueComponent(e.type, seen));
    default:
      return false;
  }
}

/** The concrete literal `expr` denotes, or `undefined` when `expr` is not a
 * concrete value. Never evaluates: literals answer directly; a symbol is
 * followed one hop into its existing binding iff that binding holds a
 * literal.
 *
 * Exported for the runtime conformance check (`validate.ts`), which must
 * make the same concrete-vs-symbolic split this module's admission makes:
 * a concrete evaluated operand decides exactly, a symbolic one is left
 * alone. */
export function concreteValueOf(expr: Expression): Expression | undefined {
  if (!expr.isValid) return undefined;
  if (isNumber(expr) || isString(expr)) return expr;
  if (isSymbol(expr)) {
    const name = expr.symbol;
    if (name === 'True' || name === 'False') return expr;
    const bound = expr.valueDefinition?.value;
    if (
      bound !== undefined &&
      bound !== expr &&
      (isNumber(bound) || isString(bound) || isBooleanLiteral(bound))
    )
      return bound;
    return undefined;
  }
  // A `List`/`Tuple` application whose elements are ALL concrete is itself a
  // concrete value (fully-known shape, spec §4.1); anything less — a lazy or
  // symbolic collection, any other application, error values — is not.
  if (isFunction(expr, 'List') || isFunction(expr, 'Tuple')) {
    if (expr.ops.every((op) => concreteValueOf(op) !== undefined)) return expr;
    return undefined;
  }
  return undefined;
}

function isBooleanLiteral(expr: Expression): boolean {
  return isSymbol(expr, 'True') || isSymbol(expr, 'False');
}

/** `admissionOf`, but an operand HOLDING a concrete value is judged by that
 * value even when the operand's own type is `any`/`unknown` (where
 * `admissionOf` bails to `undecidable` before looking at the value — a rule
 * about TYPE-based refutation: an unknown STATIC type never refutes). The
 * runtime conformance check makes the same concrete-vs-symbolic split; use
 * this wherever held-value evidence should decide — e.g. the `Rational`
 * constructor refusing `Rational(3, x)` with `x := 2.5`. */
export function evidenceAdmissionOf(op: Expression, param: Type): Admission {
  const v = concreteValueOf(op);
  if (v !== undefined && v !== op) return admissionOf(v, param);
  return admissionOf(op, param);
}

/** Does this operand hold a concrete non-numeric SCALAR (a string or a
 * boolean)?
 *
 * The unary `Multiply`/`Subtract` canonicalization folds a lone operand to
 * itself, which erases the operator before the arithmetic evaluate guard can
 * examine it — the one arithmetic route where a wrong-kind operand flowed
 * through unexamined (`Multiply(s)` with `s := "str"` evaluated to `"str"`
 * while the literal `Multiply("str")` refused). Those fold sites consult this
 * predicate and reject when it answers `true`.
 *
 * Only scalar evidence counts: a lone list/tensor operand is the legitimate
 * broadcast identity (`Multiply([1, 2])` is `[1, 2]`), and a symbol with no
 * held value stays admitted — the same concrete-vs-symbolic split the
 * admission machinery above makes. A `character` counts as such a scalar too,
 * and has to be recognized separately: `concreteValueOf` does not report
 * character literals, so both a bare character operand and a symbol whose
 * binding holds one are checked here directly. */
export function heldNonNumericScalar(op: Expression): boolean {
  const v = concreteValueOf(op);
  if (v !== undefined) return isString(v) || isBooleanLiteral(v);
  // `concreteValueOf` deliberately excludes `character` literals; a held
  // character is equally a non-numeric scalar.
  if (isCharacter(op)) return true;
  if (isSymbol(op)) {
    const bound = op.valueDefinition?.value;
    return bound !== undefined && bound !== op && isCharacter(bound);
  }
  return false;
}

/** Recursive membership of the concrete literal `v` in `t`. Components with
 * no value dependence fall back to subtyping on the synthesized type.
 *
 * `seen` carries the alias unfolds live on THIS path — see the `reference`
 * case. It is threaded rather than module-level because the recursion never
 * leaves this file (`isSubtype` cannot call back into `accepts`), and it is
 * allocated lazily at the first structural alias, so the ground-type path
 * allocates nothing. `named` is that of `admission()`. */
function accepts(
  v: Expression,
  t: Type,
  seen?: Map<TypeReference, Set<Expression>>,
  named = false
): boolean {
  if (typeof t === 'string') {
    // Two primitive names have members whose SYNTHESIZED type is the wide
    // `number`, so subtyping alone would make each of them reject its own
    // members: a boxed NaN types `number`, and so does the unsigned complex
    // infinity `~oo`. Decide those on the value.
    //
    // The signed infinities need no arm here: they synthesize
    // `+oo | -oo`, which IS a primitive subtype of `infinity`, so the
    // subtype fallback below already admits them.
    if (t === 'nan') return isNumber(v) && v.isNaN === true;
    if (t === 'infinity' && isComplexInfinityLiteral(v)) return true;
    return isSubtype(v.type.type, t);
  }

  switch (t.kind) {
    case 'value':
      return acceptsValueLiteral(v, t.value);

    case 'broadcastable':
      // A scalar probability can lie inside [0, 1] even when its rounded
      // type bounds straddle 1. A mapped list checks each cell on dispatch.
      if (isFunction(v, 'List')) return isSubtype(v.type.type, t);
      return accepts(v, t.elements, seen, named);

    case 'numeric': {
      // Bounds are only meaningful over an ordered (real) domain — a
      // non-real value (e.g. `5+1000i` against `complex<0..10>`) is never a
      // member. Mirrors `rangeContains` (match-dispatch.ts).
      if (!isNumber(v) || v.isNaN === true || v.isExtendedReal !== true)
        return false;
      // The base kind is judged on the synthesized type (an integer literal
      // inhabits `integer<…>`; a non-integer float does not).
      if (!isSubtype(v.type.type, t.type)) return false;
      // The bounds are inclusive unless the type EXCLUDES them (`real<0<..>`
      // is x > 0, `lowerOpen`/`upperOpen`). They are compared through the
      // boxed exactness-aware comparators — `.re` would project an exact
      // bignum or rational onto a double and could round it onto an
      // endpoint (e.g. 2^53 + 1 admitted by an upper bound of 2^53).
      // They compare at the working precision, so an exact value must also be
      // within a closed end exactly (`isExactlyBeyondEnd()`). An open end
      // needs no such check: a value that is beyond it once rounded is beyond
      // it exactly.
      const ce = v.engine;
      if (t.lower !== undefined) {
        const lower = ce.number(t.lower);
        const above =
          t.lowerOpen === true ? v.isGreater(lower) : v.isGreaterEqual(lower);
        if (above !== true) return false;
        if (t.lowerOpen !== true && isExactlyBeyondEnd(v, t.lower, -1))
          return false;
      }
      if (t.upper !== undefined) {
        const upper = ce.number(t.upper);
        const below =
          t.upperOpen === true ? v.isLess(upper) : v.isLessEqual(upper);
        if (below !== true) return false;
        if (t.upperOpen !== true && isExactlyBeyondEnd(v, t.upper, 1))
          return false;
      }
      return true;
    }

    case 'union':
      return t.types.some((u) => accepts(v, u, seen, named));
    case 'intersection':
      return t.types.every((u) => accepts(v, u, seen, named));
    case 'negation':
      return !accepts(v, t.type, seen, named);
    case 'reference': {
      // Nominal references are opaque — synthesized subtyping decides.
      if (!t.alias || t.def === undefined) return isSubtype(v.type.type, t);
      // The definition with the type arguments of a parameterized alias
      // substituted, as the subtype relation reads it. A reference whose
      // arguments do not match the parameters has no definition to unfold.
      const def = aliasDefinitionAt(t);
      if (def === undefined) return isSubtype(v.type.type, t);

      // Structural aliases unfold, under a cycle guard keyed on the PAIR
      // (the alias record + the IDENTITY of the value being tested) — the
      // same discriminator `isSubtype`'s rhs unfold uses
      // (`beginUnfoldAgainst`, `common/type/subtype.ts`). Keying on the
      // record alone would be wrong here for exactly the reason it is wrong
      // there: an equirecursive alias legitimately reaches itself through a
      // CONSTRUCTOR (`type alias json = number | list<json>`), once per level
      // of a nested list, each time against a strictly SMALLER value — a
      // record-keyed guard would cut that off and report a non-member. A
      // value is an immutable tree, so descending into a `list`/`tuple`
      // element always yields a different object; re-entering with the same
      // value object is therefore exactly the non-progressing cycle
      // (`type alias a = a | number`, or a mutual alias chain), which
      // recursed forever and overflowed the stack.
      //
      // VERDICT ON A CYCLE: `false`. Membership in an equirecursive alias is
      // the LEAST fixed point — a member needs a finite unfolding that makes
      // progress, and a back edge reached at the same value witnesses
      // nothing, so no member can be lost by cutting it. `false` is EXACT
      // here, not merely conservative, the same claim `valueComponent`'s
      // guard makes above: for `type alias a = a | number` the members are
      // exactly `number`, which the non-cyclic union arm already supplies.
      // That is the right answer for BOTH callers. `typeAcceptsValue` reads
      // it as its documented "not provably a member". `admissionOf` reads it
      // as `'refute'`, which is both sound (the value genuinely is not a
      // member) and the verdict its contract wants — a fully-known value
      // must never leave dispatch inert — and it keeps this predicate
      // agreeing with `isSubtype`/`provablyDisjoint`, which likewise answer
      // negatively when they cut an alias cycle.
      if (seen === undefined) seen = new Map();
      let values = seen.get(t);
      if (values === undefined) seen.set(t, (values = new Set()));
      else if (values.has(v)) return false;
      values.add(v);
      try {
        return accepts(v, def, seen, named);
      } finally {
        // Path-scoped: each frame drops its OWN entry, so a sibling arm asked
        // later at the same value still gets a full unfold.
        values.delete(v);
      }
    }

    // Fully-known constructor shapes recurse element-wise (spec §4.1):
    // `List(0)` inhabits `list<0>`. `concreteValueOf` only admits List/Tuple
    // applications whose elements are all concrete, so `v.ops` is safe to
    // walk here. A set or a dictionary is not a concrete value
    // (`concreteValueOf`): `admissionByComponents` reads it.
    case 'list': {
      if (!isFunction(v, 'List')) return isSubtype(v.type.type, t);
      // A tensor of unknown rank (`tensor<U>`, whose `dimensions` is
      // `null`) holds a rectangular value of rank 1 or more whose cells are
      // `U`. The shape of the value is read first: a value whose rows
      // differ in length or depth (`[[1], [2, 3]]`, `[1, [2]]`) is not a
      // tensor, whatever the cell type (`tensor<any>` included). Then every
      // cell is checked against `U`, so that a literal cell type admits
      // its values at any rank (`[[0, 0], [0, 0]]` is a `tensor<0>`). The
      // immediate elements are not cells: the rows of a matrix are lists.
      if (t.dimensions === null) {
        const cells: Expression[] = [];
        if (concreteTensorShape(v, cells) === undefined) return false;
        return cells.every((cell) => accepts(cell, t.elements, seen, named));
      }
      // A tensor of rank 2 or more (`matrix<0^(2x2)>`) is read the same
      // way: the shape of the value must have the same rank, and each fixed
      // axis must have its length; then every cell is checked against the
      // cell type.
      if (t.dimensions && t.dimensions.length > 1) {
        const dims = t.dimensions;
        const cells: Expression[] = [];
        const shape = concreteTensorShape(v, cells);
        if (shape === undefined || shape.length !== dims.length) return false;
        if (dims.some((d, i) => Number.isFinite(d) && d >= 0 && shape[i] !== d))
          return false;
        return cells.every((cell) => accepts(cell, t.elements, seen, named));
      }
      // A declared length of a rank-1 list must match the element count.
      // The elements of a rank-1 tensor (`vector<U>`, `list<U^N>`) are its
      // cells, and a cell is not a list: a matrix is not a rank-1 tensor,
      // also at `vector<unknown>` (`listElementType()`).
      if (t.dimensions && t.dimensions.length > 0) {
        const d0 = t.dimensions[0];
        if (Number.isFinite(d0) && d0 >= 0 && v.ops.length !== d0) return false;
        if (v.ops.some((op) => isFunction(op, 'List'))) return false;
      }
      return v.ops.every((op) => {
        const el = concreteValueOf(op);
        return el !== undefined && accepts(el, t.elements, seen, named);
      });
    }
    case 'tuple': {
      if (!isFunction(v, 'Tuple')) return isSubtype(v.type.type, t);
      if (v.ops.length !== t.elements.length) return false;
      if (named && !hasSlotNames(v, t)) return false;
      return v.ops.every((op, i) => {
        const el = concreteValueOf(op);
        return el !== undefined && accepts(el, t.elements[i].type, seen, named);
      });
    }

    default:
      return isSubtype(v.type.type, t);
  }
}

/**
 * Whether the exact number `v` is outside the closed end `end` of a type
 * range: above it for the `side` `1` (an upper end), below it for `-1`.
 * `3/10 + 10⁻³⁰` is equal to the end of `real<..0.3>` at the working
 * precision, but it is above `3/10`, and the type proves that its values are at
 * most `3/10`. `false` for a float, which has the working precision only.
 *
 * The end is the number `ce.number(end)`. At machine precision this is a
 * double, whose value is not always the decimal that its digits spell: the
 * double `0.3` is below `3/10`, which is the end as it was written. So a value
 * is beyond an end that is not an integer only when it is beyond both. An
 * integer end is the exact integer that the double holds, `2^60` for
 * `1152921504606847000`: of the integers between the two, only the one that was
 * written is within the range.
 */
function isExactlyBeyondEnd(
  v: Expression & NumberLiteralInterface,
  end: number,
  side: -1 | 1
): boolean {
  const x = v.numericValue;
  // An exact number that is a JavaScript number is a safe integer: the
  // comparison at the working precision is exact.
  if (!(x instanceof ExactNumericValue)) return false;
  if (exactCompareNumbers(v, v.engine.number(end)) !== side) return false;
  const order = orderExactAgainstInexact(x, new BigDecimal(end.toString()));
  return Number.isInteger(end) ? order !== 0 : order === side;
}

/** The shape of the concrete `List` value `v` read as a tensor, with its
 * cells pushed to `cells` in order: `[2, 3]` for a 2×3 matrix, `[3]` for a
 * list of three values that are not lists, `[0]` for the empty list. Every
 * element that is a `List` is one more level; any other element (a number,
 * a string, a boolean, a `Tuple`) is a cell. `undefined` when the value is
 * not rectangular (its rows differ in length, or some elements are lists
 * and others are not) or an element is not a concrete value. */
function concreteTensorShape(
  v: Expression,
  cells: Expression[]
): number[] | undefined {
  if (!isFunction(v, 'List')) return undefined;
  let inner: number[] | undefined = undefined;
  for (const op of v.ops) {
    const el = concreteValueOf(op);
    if (el === undefined) return undefined;
    let shape: number[];
    if (isFunction(el, 'List')) {
      const sub = concreteTensorShape(el, cells);
      if (sub === undefined) return undefined;
      shape = sub;
    } else {
      cells.push(el);
      shape = [];
    }
    if (inner === undefined) inner = shape;
    else if (
      inner.length !== shape.length ||
      inner.some((d, i) => d !== shape[i])
    )
      return undefined;
  }
  return [v.ops.length, ...(inner ?? [])];
}

/** Membership in a literal value type (`0`, `"red"`, `true`): the engine's
 * exact value identity (`isSame`). `NaN` is a member of exactly the `NaN`
 * value type — "match only themselves", like the infinities (amended
 * 2026-08-02; v1 ruled NaN a member of NO value type, which made a `NaN`
 * literal parameter unreachable). NaN never inhabits any OTHER value type
 * even though `isSame(NaN, NaN)` is `true`, so both directions stay
 * explicit.
 *
 * The unsigned complex infinity `~oo` matches only itself too, and needs its
 * own arm: it has no JavaScript number to stand for it, so its value type
 * carries the frozen `COMPLEX_INFINITY_VALUE` sentinel object instead, which
 * the `typeof` chain below would answer `false` for — including against the
 * very value the type names. */
function acceptsValueLiteral(v: Expression, value: unknown): boolean {
  if (isComplexInfinityValue(value)) return isComplexInfinityLiteral(v);
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return isNumber(v) && v.isNaN === true;
    if (!isNumber(v) || v.isNaN === true) return false;
    return v.isSame(v.engine.number(value));
  }
  if (typeof value === 'string') return isString(v) && v.string === value;
  if (typeof value === 'boolean')
    return isSymbol(v) && v.symbol === (value ? 'True' : 'False');
  return false;
}

/** Is `v` the boxed unsigned complex infinity `~oo`?
 *
 * It cannot be recognized the way the signed infinities are: its synthesized
 * type is the wide `number`, and no JavaScript number denotes it. The flag
 * lives on the numeric value instead (`isComplexInfinity`,
 * `numeric-value/types.ts`), and only a NumericValue object carries it — a
 * number literal held as a plain JavaScript `number` is never `~oo`. */
function isComplexInfinityLiteral(v: Expression): boolean {
  if (!isNumber(v)) return false;
  const nv = v.numericValue;
  return typeof nv === 'object' && nv !== null && nv.isComplexInfinity;
}
