/** Evidence for a declared engine type during lowering. A lane alone
 *  gives different bounds for a local, a field and a union result. */
import { makeRecordType, type Type } from '../../../common/type/types.js';
import { cannotHoldAList, isSubtype } from '../../../common/type/subtype.js';
import { resolveTypeAlias } from '../../../common/type/utils.js';
import { isRecord, sumArm, type FieldType, type Lane } from './ir.js';
import { isUntyped } from './lower-context.js';

/** A local needs only the shape of a number. A field has the type of
 *  its lane. A real arm of a union result can also be non-finite. */
function scalarType(lane: Lane, use: 'local' | 'field' | 'result') {
  switch (lane) {
    case 'real':
    case 'integer':
    case 'complex':
      return use === 'local' ? ('number' as const) : lane;
    case 'string':
    case 'boolean':
    case 'color':
      return lane;
    case 'nothing':
      return use === 'field' ? lane : undefined;
    default:
      return undefined;
  }
}

/** Only an open shape can take more evidence from lowering. A local
 *  that can be written must also admit the widened initializer type. */
export function localProof(
  actual: Type,
  declared: Type,
  widen?: (t: Type) => Type
): 'proven' | 'open' | 'incompatible' {
  if (!isSubtype(actual, declared))
    return statesShape(actual) ? 'incompatible' : 'open';
  return !widen || isSubtype(widen(actual), declared)
    ? 'proven'
    : 'incompatible';
}

/** Whether the type `t` states the shape of its values: it has no part that
 *  can be a list or not (`number | list<…>`, `broadcastable<…>`, `value`,
 *  `any`, a type that is not known). */
function statesShape(t: Type): boolean {
  if (typeof t === 'object') {
    if (t.kind === 'list')
      return t.dimensions !== null && statesShape(t.elements);
    if (t.kind === 'tuple') return t.elements.every((x) => statesShape(x.type));
    if (t.kind === 'dictionary') return statesShape(t.values);
    if (t.kind === 'record')
      return Object.values(t.elements).every(statesShape);
    if (t.kind === 'union' && !t.types.every(statesShape)) return false;
  }
  return cannotHoldAList(t);
}

/**
 * The type of a lowered value of the IR type `v`, whose expression has the
 * static type `t`: each part of `t` that states its shape (`statesShape()`)
 * is kept, and the type of every other part is read from the lanes and the
 * axes of `v`. The type of `[2a, 1]`, where the type of `a` is not known, is
 * `list<number^2>` when `a` holds a number. `mark` is the axis of `v` that is
 * a tuple (`Lowering.tuples`). The answer is `undefined` when `v` does not
 * settle the type.
 */
export function loweredTypeOf(
  t: Type | undefined,
  v: FieldType,
  mark: number | undefined
): Type | undefined {
  if (t !== undefined && statesShape(t)) return t;
  // A field that names a function holds an index, not a number.
  if (
    v.opaque === 'mixed' ||
    v.mayMiss ||
    v.functions !== undefined ||
    v.engine !== undefined
  )
    return undefined;
  const r = t === undefined ? undefined : resolveTypeAlias(t);
  const s = typeof r === 'object' ? r : undefined;
  // The static type of the elements of a list, also of one of a stated
  // length. The rows of a tensor of a higher rank take theirs from `v`.
  const item =
    s?.kind === 'list' &&
    s.dimensions !== null &&
    (s.dimensions?.length ?? 1) === 1
      ? s.elements
      : undefined;
  if (v.shape.length > 0) {
    const [n, ...shape] = v.shape;
    const length = typeof n === 'number' ? n : undefined;
    const element = (x: Type | undefined): Type | undefined =>
      loweredTypeOf(x, { ...v, shape }, mark ? mark - 1 : undefined);
    if (mark === 0) {
      if (length === undefined) return undefined;
      const types = Array.from({ length }, (_, i) =>
        element(s?.kind === 'tuple' ? s.elements[i]?.type : undefined)
      );
      return types.every((x) => x !== undefined)
        ? { kind: 'tuple', elements: types.map((type) => ({ type })) }
        : undefined;
    }
    const cell = element(item);
    if (cell === undefined) return undefined;
    // A list of numbers or of tensors is a tensor with one more axis.
    const scalar = typeof cell === 'string' || cell.kind === 'numeric';
    const rows =
      typeof cell === 'object' && cell.kind === 'list' && cell.dimensions;
    if (rows) return { ...cell, dimensions: [length ?? -1, ...rows] };
    return scalar
      ? { kind: 'list', elements: cell, dimensions: [length ?? -1] }
      : { kind: 'list', elements: cell };
  }
  if (v.lane === 'record') {
    if (v.nominal !== undefined || !v.fields?.length) return undefined;
    const types = v.fields.map((f, i) => {
      const key = v.names?.[i];
      let x = item;
      if (s?.kind === 'tuple') x = s.elements[i]?.type;
      else if (s?.kind === 'dictionary') x = s.values;
      else if (s?.kind === 'record' && key !== undefined) x = s.elements[key];
      return loweredTypeOf(x, f, v.marks?.[i]);
    });
    if (!types.every((x) => x !== undefined)) return undefined;
    if (v.head === 'Dictionary')
      return v.names === undefined
        ? undefined
        : makeRecordType(
            Object.fromEntries(v.names.map((k, i) => [k, types[i]]))
          );
    // A record of no names does not say whether a `Tuple` or a `List`
    // literal made it: the static type does, also a union that holds no list
    // (`string | tuple<…>`).
    if (
      v.head === 'Tuple' ||
      s?.kind === 'tuple' ||
      (r !== undefined && cannotHoldAList(r))
    )
      return { kind: 'tuple', elements: types.map((type) => ({ type })) };
    return v.head === 'List' || s?.kind === 'list'
      ? { kind: 'list', elements: { kind: 'union', types } }
      : undefined;
  }
  if (v.lane === 'sum') {
    const types = v.arms?.map((arm) =>
      loweredTypeOf(undefined, arm, undefined)
    );
    return types?.every((x) => x !== undefined)
      ? { kind: 'union', types }
      : undefined;
  }
  // A list of rows of numbers of run-time length.
  if (v.lane === 'rows')
    return { kind: 'list', elements: { kind: 'list', elements: 'number' } };
  return scalarType(v.lane, 'local');
}

/** The scalar of the IR type `t` (no tuple mark when `!marked`) is of the
 *  engine type `d`: its lane names an engine type that is a subtype of
 *  `d`. A list, a tuple and a record do not prove a type here, nor does a
 *  `mixed` opaque value, whose lane is one of those it can hold. */
export function laneProves(t: FieldType, marked: boolean, d: Type): boolean {
  if (t.shape.length > 0 || marked || t.opaque === 'mixed') return false;
  // An array: its type, of its cells (`lower-arrays.ts`).
  if (t.array !== undefined)
    return isSubtype({ kind: 'array', elements: t.array.type }, d);
  const e = scalarType(t.lane, 'field');
  return e !== undefined && isSubtype(e, d);
}

/** A value of the IR type `t` (no tuple mark when `!marked`) is a list of
 *  the declared list type `d` (`list`, `list<real | string>`; CE-1921) by
 *  its lanes: a flat list of a lane that proves the element type, a record
 *  of no names (a `List` literal of mixed lanes, not a dictionary nor the
 *  arguments of a rest parameter) each of whose fields does, or a list of
 *  records. An element type `any` or `unknown` (`list`) admits every
 *  element; another one a scalar field only (`laneProves()`).
 *
 *  A `Tuple` of mixed lanes has the same IR type as such a `List`: a
 *  caller refuses it by its static type where it has one (`held()`). Held
 *  at `any`, it is admitted, where the interpreter gives `incompatible-type`:
 *  an error that the static type does not show, so the value is
 *  unspecified (AGENTS.md). */
export function listProves(t: FieldType, marked: boolean, d: Type): boolean {
  const x =
    d === 'list'
      ? 'any'
      : typeof d === 'object' && d.kind === 'list' && d.dimensions === undefined
        ? d.elements
        : undefined;
  if (x === undefined || marked) return false;
  const admits = (f: FieldType, mark: number | undefined) =>
    isUntyped(x) || laneProves(f, mark !== undefined, x);
  if (isRecord(t))
    return (
      t.names === undefined &&
      t.nominal === undefined &&
      (t.head === undefined || t.head === 'List') &&
      (t.fields ?? []).every((f, k) => admits(f, t.marks?.[k]))
    );
  if (t.shape.length !== 1) return false;
  if (t.lane === 'record') return isUntyped(x);
  return (
    ['real', 'integer', 'boolean', 'string'].includes(t.lane) &&
    admits({ ...t, shape: [] }, undefined)
  );
}

/** Whether the declared type `r` holds every value of the IR type `t`: a
 *  real, integer, boolean or string scalar, a flat list of them, or a sum of
 *  such arms (`IRType.arms`). A number of the real lane can be NaN or
 *  infinite. The type of a list arm has the width when the arm fixes it. */
export function declaredHolds(r: Type, t: FieldType): boolean {
  if (t.lane === 'sum')
    return t.shape.length === 0 && t.arms!.every((a) => declaredHolds(r, a));
  const kind = sumArm(t);
  if (kind === undefined || t.fields !== undefined) return false;
  const lane = scalarType(t.lane, 'result');
  if (lane === undefined) return false;
  const scalar = lane === 'real' ? 'real | nan | signed_infinity' : lane;
  const n = t.shape[0];
  const width = typeof n === 'number' ? `^${n}` : '';
  return isSubtype(kind === 'list' ? `list<(${scalar})${width}>` : scalar, r);
}
