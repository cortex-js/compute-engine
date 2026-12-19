import type { NamedElement, TupleType, Type } from '../../common/type/types.js';
import { isInternedType, keepOwnIdentity } from '../../common/type/intern.js';
import { INDEXED_COLLECTION_SHAPE_TYPE } from '../../common/type/primitive.js';
import { reduceType } from '../../common/type/reduce.js';
import { isSubtype, widen } from '../../common/type/subtype.js';
import {
  collectionElementType,
  narrow,
  resolveTypeAlias,
} from '../../common/type/utils.js';

/**
 * True when `t` is `dictionary<any> | indexed_collection<any>`, with or
 * without a bare `tuple` arm: the type that
 * the validation of `At` writes on an undeclared base before a read gives an
 * element type (`c[5] > 0` alone). Its `any` means "no element type yet"
 * (`parameterIndexReadType()` in `library/collections.ts`), so it holds no
 * evidence beyond "a collection read by a key or an index".
 */
export function isUnreadIndexShape(t: Readonly<Type>): boolean {
  const r = resolveTypeAlias(t as Type);
  if (typeof r !== 'object' || r.kind !== 'union') return false;
  // The validation of `At` also admits a bare `tuple` (a tuple is not a
  // collection, but `At` reads its components): the arm says nothing more.
  const types = r.types.filter((m) => m !== 'tuple');
  if (types.length !== 2 || r.types.length - types.length > 1) return false;
  let dictionary = false;
  let indexed = false;
  for (const m of types) {
    if (typeof m !== 'object') return false;
    if (m.kind === 'dictionary' && m.values === 'any') dictionary = true;
    else if (m.kind === 'indexed_collection' && m.elements === 'any')
      indexed = true;
  }
  return dictionary && indexed;
}

/**
 * The tuple types that only the index reads of a bare function parameter
 * made.
 *
 * Index reads such as `p[1] + p[2]` type a bare parameter `p` as
 * `tuple<number, number>` (`parameterIndexReadType()` in
 * `library/collections.ts`), but they do not prove that the argument is a
 * tuple of that length: a list of three numbers is read correctly too. A
 * call such as `g(p)` with `g: (tuple<number, number>) -> number`, or an
 * annotation, does prove it. So a FREE symbol passed at the slot of such a
 * parameter learns one element type when the tuple came from index reads
 * only (`indexed_collection<number>`, user decision of 2026-10-15), and the
 * tuple itself otherwise (`oneElementTypeOf()` in `boxed-expression/box.ts`).
 *
 * The origin is recorded on the type OBJECT. The parameter's definition
 * stores the object that the index reads made, and the inferred signature
 * of the function literal uses that same object for the parameter's slot, so
 * the mark reaches the slot with no other bookkeeping. A parameter that
 * forwards its argument (`q ↦ h(q)`) receives the same object from the slot
 * of `h`, so it keeps the index-read origin too.
 *
 * Any other write gives the parameter a different object, which has no mark:
 * a call that narrows the components, or a call whose tuple requirement the
 * type already meets (the narrow write then stores a copy, see
 * {@link contractTupleOfNarrow}).
 *
 * An interned type (`common/type/intern.ts`) is shared by every type with
 * the same spelling, so a mark on it would reach types that index reads did
 * not make. A marked object that was interned later counts as unmarked: the
 * free symbol then learns the tuple, which is the type the slot states.
 */
const INDEX_READ_TUPLES = new WeakSet<object>();

/** Record that the tuple type `t` was made by index reads only. Returns `t`. */
export function markIndexReadTuple(t: Type): Type {
  if (typeof t === 'object' && t.kind === 'tuple') {
    INDEX_READ_TUPLES.add(t);
    keepOwnIdentity(t);
  }
  return t;
}

/** True when `t` is a tuple type that index reads only made. */
export function isIndexReadTuple(t: Readonly<Type>): boolean {
  return (
    typeof t === 'object' &&
    t.kind === 'tuple' &&
    INDEX_READ_TUPLES.has(t) &&
    !isInternedType(t)
  );
}

/**
 * True when `t`, or a member of the union `t`, is a tuple that index reads
 * only made. Such a tuple does not prove that the argument is a point:
 * `L ↦ L[1] + L` types `L` as `tuple<number>`, and the argument `[3, 4]` is
 * a list, so the sum is `[6, 7]`. A caller reads it on the type of the
 * operand before `stripMissingFromType`, which copies a tuple and so drops
 * the mark.
 */
export function holdsIndexReadTuple(t0: Readonly<Type>): boolean {
  const t = resolveTypeAlias(t0 as Type);
  if (isIndexReadTuple(t)) return true;
  return (
    typeof t === 'object' &&
    t.kind === 'union' &&
    t.types.some((m) => isIndexReadTuple(resolveTypeAlias(m)))
  );
}

/**
 * The type that a narrow write with the requirement `requirement` stores,
 * given the meet `t` of the current type and the requirement.
 *
 * When the requirement is a tuple that index reads did not make (a call such
 * as `g(p)` with a `tuple<number, number>` parameter), the result is a
 * contract. `narrow` returns the current object when the requirement adds
 * nothing, and that object can carry the index-read mark, so a copy without
 * the mark is returned instead. Without the copy, the origin would depend on
 * the order of the uses: `p ↦ {p[1] + p[2]; g(p)}` would keep the index-read
 * origin, and `p ↦ {g(p); p[1] + p[2]}` would not.
 *
 * A requirement that is itself an index-read tuple (a parameter `q` passed to
 * a function `h` whose slot index reads made) proves nothing more, and the
 * mark stays.
 */
export function contractTupleOfNarrow(t: Type, requirement: Type): Type {
  if (typeof t !== 'object' || t.kind !== 'tuple' || !isIndexReadTuple(t))
    return t;
  const r = resolveTypeAlias(requirement);
  if (typeof r !== 'object' || r.kind !== 'tuple' || isIndexReadTuple(r))
    return t;
  return { ...t };
}

/**
 * The index-read tuples that `current` holds, and its other members: the
 * tuple itself when `current` is an index-read tuple, or the marked tuple
 * members of a union with at least one (the type a parameter takes after a
 * union collection slot, `indexReadTupleAtCollectionSlot`). `undefined` when
 * `current` holds no index-read tuple: the two index-read rules do not apply.
 */
function indexReadMembers(
  current: Type
): { marked: TupleType[]; others: Type[] } | undefined {
  if (typeof current !== 'object') return undefined;
  if (current.kind === 'tuple')
    return isIndexReadTuple(current)
      ? { marked: [current], others: [] }
      : undefined;
  if (current.kind !== 'union') return undefined;
  const marked: TupleType[] = [];
  const others: Type[] = [];
  for (const m of current.types) {
    if (typeof m === 'object' && m.kind === 'tuple' && isIndexReadTuple(m))
      marked.push(m);
    else others.push(m);
  }
  return marked.length === 0 ? undefined : { marked, others };
}

/**
 * The signature `t` as the compatibility check of a callback reads it
 * (`callbackIncompatibility()`): each parameter slot that holds an
 * index-read tuple (`isIndexReadTuple()`) also admits an indexed collection
 * of the element type that the reads gave.
 *
 * `f(p) = p[1] + p[2]` types `p` as `tuple<number, number>`, but the reads
 * do not prove that the argument is a tuple: the call `f([1, 2])` binds a
 * list and gives 3. So `Map(f, [[1, 2], [3, 4]])`, which supplies
 * `vector<integer^2>` at the slot, is not refused. A read component that is
 * `unknown` gives no element type; when no component was read, the element
 * type is `any`. The result is for the check only: it is not stored.
 *
 * `t` is returned unchanged when it is not a signature, when no slot holds
 * an index-read tuple, or when its result type mentions a tuple. The result
 * type was inferred with the parameter as a tuple, and a body that uses the
 * parameter whole gives a tuple there: `f(L) = L[1] + L` is typed
 * `(L: tuple<number>) -> number | tuple<number>`, while `f([3, 4])` is the
 * list `[6, 7]`. Admitted, `Map(f, [[3, 4], [1, 2]])` would be typed as a
 * list of 1-tuples. So such a callback stays refused.
 */
export function indexReadSlotsAdmitCollections(t: Type): Type {
  if (typeof t !== 'object' || t.kind !== 'signature') return t;
  if (mentionsTuple(t.result, new Set())) return t;
  let changed = false;
  const admit = (el: NamedElement): NamedElement => {
    const members = indexReadMembers(el.type);
    if (members === undefined) return el;
    changed = true;
    const types: Type[] = [...members.marked, ...members.others];
    for (const tuple of members.marked) {
      const read = tuple.elements
        .map((e) => e.type)
        .filter((c) => c !== 'unknown');
      types.push({
        kind: 'indexed_collection',
        elements: read.length === 0 ? 'any' : widen(...read),
      });
    }
    return { ...el, type: { kind: 'union', types } };
  };
  const args = t.args?.map(admit);
  const optArgs = t.optArgs?.map(admit);
  const variadicArg = t.variadicArg && admit(t.variadicArg);
  if (!changed) return t;
  return {
    ...t,
    ...(args !== undefined ? { args } : {}),
    ...(optArgs !== undefined ? { optArgs } : {}),
    ...(variadicArg !== undefined ? { variadicArg } : {}),
  };
}

/**
 * True when the type `t` has a tuple anywhere in it: the bare `tuple`, a
 * tuple type, or a type that contains one (`list<tuple<number>>`,
 * `record{v: number | tuple<number>}`, an alias whose definition holds one).
 * `seen` guards a recursive alias. A type variable does not count: both
 * callers admit no signature that has a free type variable on this route.
 */
function mentionsTuple(t: Readonly<Type>, seen: Set<object>): boolean {
  if (typeof t === 'string') return t === 'tuple';
  if (seen.has(t)) return false;
  seen.add(t);
  const any = (ts: ReadonlyArray<Type> | undefined): boolean =>
    ts !== undefined && ts.some((m) => mentionsTuple(m, seen));
  const elements = (els: ReadonlyArray<NamedElement> | undefined): Type[] =>
    els?.map((e) => e.type) ?? [];
  switch (t.kind) {
    case 'tuple':
      return true;
    case 'union':
    case 'intersection':
      return any(t.types);
    case 'negation':
      return mentionsTuple(t.type, seen);
    case 'collection':
    case 'indexed_collection':
    case 'list':
    case 'set':
    case 'array':
    case 'broadcastable':
      return mentionsTuple(t.elements, seen);
    case 'dictionary':
      return mentionsTuple(t.values, seen);
    case 'record':
    case 'object':
      return any(Object.values(t.elements));
    case 'signature':
      return (
        mentionsTuple(t.result, seen) ||
        any(elements(t.args)) ||
        any(elements(t.optArgs)) ||
        any(elements(t.variadicArg ? [t.variadicArg] : undefined))
      );
    case 'reference':
      return (t.def !== undefined && mentionsTuple(t.def, seen)) || any(t.args);
    default:
      return false;
  }
}

/**
 * The union of `types` as a parameter type: the one type when there is one,
 * else the reduced union (`reduceType`: duplicates and subsumed members
 * dropped, members sorted). The reducer rebuilds each member, so the
 * index-read mark of a tuple in `marked` is put back on the member that
 * spells it.
 */
export function unionOfResults(
  types: Type[],
  marked: ReadonlyArray<Type>
): Type {
  if (types.length === 1) return types[0];
  const reduced = reduceType({ kind: 'union', types });
  const remark = (t: Type): Type =>
    typeof t === 'object' &&
    t.kind === 'tuple' &&
    marked.some((f) => isSubtype(f, t) && isSubtype(t, f))
      ? markIndexReadTuple(t)
      : t;
  if (typeof reduced === 'object' && reduced.kind === 'union')
    reduced.types.forEach(remark);
  return remark(reduced);
}

/**
 * The type that a parameter whose current type `current` is an index-read
 * tuple takes at a call that requires the LONGER tuple `param`, or at a call
 * whose slot is an index-read tuple of any length, or `undefined` when the
 * rule does not apply.
 *
 * Index reads do not prove the length of the argument, so a call such as
 * `g(p)` with `g: (tuple<number, number>) -> number` after the single read
 * `p[1] + 1` is not a conflict: the call proves the length. The result has
 * the components of `param`, each narrowed by the component that the reads
 * gave at the same position (an `unknown` component takes the component of
 * `param`). It is a contract, so it carries no index-read mark.
 *
 * When `param` is itself an index-read tuple (`c` passed to `touches(p, q)`
 * whose body reads `p[1]` to `p[3]`), the call proves no length either, and
 * the result keeps the index-read mark. Without the extension, the type
 * depended on the order of the uses: `c ↦ {c[1] > 0; touches(c, p)}` typed
 * `c` as `tuple<number>`, and `c ↦ {touches(c, p); c[1] > 0}` as the
 * three-element tuple of the slot (CE-1489). Such a slot is merged at any
 * length: the result is as long as the longer tuple, and each component is
 * the meet of the two components at its position. With `other(q)` reading
 * `q[1]` and `q[5]`, `touches(c, p) && other(c) > 0` and
 * `other(c) > 0 && touches(c, p)` both type `c` as
 * `tuple<number, number, number, unknown, number>`; before, a shorter slot
 * after a longer tuple added nothing (CE-1493). A `current` that is a union
 * with other members (a list) is not extended by such a slot.
 *
 * When `current` is the union a union collection slot stored
 * (`indexReadTupleAtCollectionSlot`), each index-read tuple member is
 * extended, and the other members are kept only when `param` admits them:
 * after `g(p)` with `g: (indexed_collection<integer> | list<real>) ->
 * number` stored `list<real> | tuple<integer, integer>`, the call `h(p)`
 * with `h: (tuple<integer, integer, integer>) -> number` gives
 * `tuple<integer, integer, integer>`, as it did before the slot kept the
 * list alternative.
 *
 * The rule does not apply when `current` holds no index-read tuple, when
 * `param` is not a tuple, when `param` is a contract that is not longer than
 * every index-read tuple of `current` (the ordinary narrowing handles a
 * tuple of the same length), or when a component of the reads has no common
 * value with the component of `param` (the call is then an error, as for any
 * other conflict).
 */
export function indexReadTupleExtension(
  current: Type,
  param: Type
): Type | undefined {
  const members = indexReadMembers(current);
  if (members === undefined) return undefined;
  const p = resolveTypeAlias(param);
  if (typeof p !== 'object' || p.kind !== 'tuple') return undefined;
  const fromReads = isIndexReadTuple(p);
  // A slot that index reads typed proves no shape: the other members of a
  // union (`list<real>`) stay possible, and the exact-tuple filter below
  // would drop them, so such a union is not extended.
  if (fromReads && members.others.length > 0) return undefined;
  const results: Type[] = [];
  for (const tuple of members.marked) {
    const extended = extendIndexReadTuple(tuple, p, fromReads);
    if (extended !== undefined)
      results.push(fromReads ? markIndexReadTuple(extended) : extended);
  }
  if (results.length === 0) return undefined;
  const extensions = fromReads ? [...results] : [];
  for (const other of members.others)
    if (isSubtype(other, param)) results.push(other);
  return unionOfResults(results, extensions);
}

/** The extension of the one index-read tuple `current` to the tuple `p` (see
 * `indexReadTupleExtension`), or `undefined`. A tuple `p` that is a contract
 * extends `current` only when it is longer. A tuple `p` that index reads made
 * (`fromReads`) is merged at any length: the result is as long as the longer
 * of the two, and each component is the meet of the components that the two
 * give at its position (an `unknown` component takes the other one). */
function extendIndexReadTuple(
  current: TupleType,
  p: TupleType,
  fromReads: boolean
): Type | undefined {
  const n = Math.max(p.elements.length, current.elements.length);
  if (!fromReads && p.elements.length <= current.elements.length)
    return undefined;
  const elements: NamedElement[] = [];
  for (let i = 0; i < n; i++) {
    const e = p.elements[i] ?? current.elements[i];
    const read = current.elements[i]?.type;
    const type =
      read === undefined || read === 'unknown'
        ? e.type
        : e.type === 'unknown'
          ? read
          : narrow(read, e.type);
    if (type === 'never') return undefined;
    elements.push({ ...e, type });
  }
  return { kind: 'tuple', elements };
}

/**
 * The type that a parameter whose current type `current` is an index-read
 * tuple takes at a slot that requires a collection that is not a tuple
 * (`Drop(p, 2)` requires `indexed_collection<number> | string`), or
 * `undefined` when the rule does not apply.
 *
 * `p[2] + 1` types `p` as `tuple<unknown, number>`, and a tuple with an
 * `unknown` component is not a subtype of `indexed_collection<number>`, so
 * every collection operator refused the parameter (issue #448). Index reads
 * prove neither the length of the argument nor the type of the components
 * they did not read, so a collection requirement is not a conflict with
 * them. The parameter takes the tuple whose unread components are the
 * required element type and whose read components are narrowed by it, when
 * that tuple satisfies the slot; it keeps the index-read mark, so later
 * reads are still recorded per index. When the slot requires a collection
 * constructor that a tuple is not (`list<number>`), the parameter takes the
 * required arm itself, as a parameter typed `indexed_collection<number>`
 * narrows to it; the per-index types are then lost, as after a read at an
 * index that is not a literal.
 *
 * When more than one arm of a union requirement admits the parameter
 * (`indexed_collection<integer> | list<real>` after `p[2] + 1`), the result
 * is the union of the types each arm gives (`tuple<integer, integer> |
 * list<real>`), so the choice does not depend on the order of the arms and
 * a later use that requires one of them is still admitted. Each filled
 * tuple is checked against its own arm, and an arm that a tuple does not
 * satisfy contributes the arm itself. The union is reduced and the
 * index-read mark is put back on each tuple member (`unionOfResults`).
 *
 * When `current` is already such a union, each index-read tuple member is
 * filled at the arms, and the other members are kept when the requirement
 * admits them (a member it does not admit is dropped, as a narrowing drops
 * it). A parameter typed by a union is not a tuple, so a later read at an
 * index is not recorded per index.
 *
 * The rule does not apply when `current` holds no index-read tuple, when
 * no arm of the requirement is an indexed collection other than a tuple or a
 * string with a known element type, or when a read component has no common
 * value with the required element type (the use is then an error, as for any
 * other conflict).
 */
export function indexReadTupleAtCollectionSlot(
  current: Type,
  param: Type
): Type | undefined {
  const members = indexReadMembers(current);
  if (members === undefined) return undefined;
  const p = resolveTypeAlias(param);
  const arms = typeof p === 'object' && p.kind === 'union' ? p.types : [p];
  const filledTuples: Type[] = [];
  const results: Type[] = [];
  for (const tuple of members.marked) {
    for (const arm of arms) {
      const a = resolveTypeAlias(arm);
      if (typeof a === 'object' && a.kind === 'tuple') continue;
      if (!isSubtype(a, INDEXED_COLLECTION_SHAPE_TYPE)) continue;
      if (isSubtype(a, 'string')) continue;
      const elt = collectionElementType(a);
      if (elt === undefined) continue;
      const elements: NamedElement[] = [];
      let conflict = false;
      for (const e of tuple.elements) {
        const type = e.type === 'unknown' ? elt : narrow(e.type, elt);
        if (type === 'never') {
          conflict = true;
          break;
        }
        elements.push({ ...e, type });
      }
      if (conflict) continue;
      const filled = markIndexReadTuple({ kind: 'tuple', elements });
      if (isSubtype(filled, a)) {
        filledTuples.push(filled);
        results.push(filled);
        continue;
      }
      // A tuple is not a collection, so the parameter takes the required
      // arm, with the element type that the reads gave
      // (`docs/plans/2026-11-29-tuple-as-value.md`).
      const read = elements
        .filter((_, i) => tuple.elements[i].type !== 'unknown')
        .map((e) => e.type);
      const withReads =
        read.length === 0
          ? a
          : narrow(a, { kind: 'indexed_collection', elements: widen(...read) });
      results.push(withReads === 'never' ? a : withReads);
    }
  }
  if (results.length === 0) return undefined;
  for (const other of members.others)
    if (isSubtype(other, param)) results.push(other);
  return unionOfResults(results, filledTuples);
}
