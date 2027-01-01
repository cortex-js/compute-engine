/**
 * The lowering of user functions: a call of a user function is a call of
 * an IR function, which is lowered once per binding (the definition that
 * the call's head resolves to, not its name), with its parameters and the
 * inputs that its body reads (`capture()`) as its only names. The
 * parameter and result types come from the binding's signature; the
 * effects of the functions are their least fixed point
 * (`functionEffects()`), computed when a function is lowered. A call of a
 * function still being lowered (a recursive call) has the effect that
 * `assumption` gives: `may-fail` in the first lowering, `effectful` in the
 * second. `checkAssumed()` declines a program whose final effect of such a
 * function is `effectful`, and `lowerWide()` (`lower.ts`) then lowers it
 * again with `effectful`, so a decision never rests on an effect below the
 * final one (CE-2255).
 */

import {
  instantiateSolvedArm,
  solveArm,
} from '../../boxed-expression/generic-instantiation.js';
import { declaredHolds, listProves } from './declared-type.js';
import {
  exactScale,
  isText,
  readsOnly,
  searchNeedle,
} from './lower-strings.js';
import { variantType } from './lower-variants.js';
import type { Capabilities } from './capabilities.js';
import {
  isBoxedDictionaryField,
  objectReference,
  optionalRecord,
} from './lower-objects.js';
import { keyName, recordKey } from '../../scoped-registry.js';
import type {
  ListType,
  TupleType,
  Type,
  TypeReference,
  TypeString,
} from '../../../common/type/types.js';
import { typeToString as engineTypeToString } from '../../../common/type/serialize.js';
import {
  asNumericRange,
  cannotHoldAList,
  isSubtype,
} from '../../../common/type/subtype.js';
import { resolveTypeAlias } from '../../../common/type/utils.js';
import type {
  BoxedValueDefinition,
  Expression,
  IComputeEngine,
  Scope,
} from '../../global-types.js';
import {
  freeBinding,
  readBinding,
  isCharacter,
  isDictionary,
  isFreeCallHead,
  isNumber,
  isFunction,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import {
  isRecord,
  isSubLane,
  isSubType,
  sameArrayCells,
  sumArm,
  sameShape,
  treeCell,
  scalarType,
  typeToString,
  type FieldType,
  type IRFunction,
  type Instr,
  type IRType,
  withShape,
  type Lane,
  type Length,
  type V,
} from './ir.js';
import { isPreparedInferredRow } from '../../boxed-expression/call-result-type.js';
import { functionEffects, type Effect } from './effects.js';
import { arrayCells } from './lower-arrays.js';
import {
  coversListed,
  declaredSum,
  decline,
  hasOwnLowering,
  hasUnsettledShape,
  isScalarSum,
  isUntyped,
  LANE_MISMATCH,
  OUTSIDE_PROFILE,
  typeMismatch,
  listedOf,
  provenInteger,
  tupleBody,
  isDeclaredRecordType,
  isDictionaryType,
  UNSETTLED_SHAPE,
  type Binding,
  type Capture,
  type DeclaredRecord,
  type Fn,
  type Listed,
  type Lowering,
  type SettledResults,
  Decline,
  SettleResult,
  LowerAgain,
  text,
  readsNoProgramName,
  localCallSource,
  userBinding,
  typeGivenParameters,
} from './lower-context.js';
import { broadcastableParamSlots } from '../../boxed-expression/boxed-function.js';
import { isPointParameterType } from '../../collection-utils.js';
import {
  CONTROL_FLOW_HEADS,
  MAX_FOLD_EXPANDED_NODES,
  OVERRIDABLE_CONTROL_FLOW_HEADS,
} from '../compiler-tables.js';
import { isUnknownParameterType } from '../../boxed-expression/function-literal.js';
import { isHostFunctionDefinition } from '../../boxed-expression/definition-guards.js';
import {
  branchOnlyParameters,
  pointwiseUntypedParameters,
} from './pointwise-parameters.js';
import { machinePrecision } from './lower-match.js';
import {
  literalList,
  parameterName,
  type listLowering,
} from './lower-lists.js';

/**
 * The IR type of an input of the engine type `t`: a real, an integer, a
 * boolean, a complex (a scalar), or a list of reals, integers or booleans
 * of stated lengths, or of a run-time length (the outer list). A scalar
 * with no declared type (`unknown`) or of type `number` is `wide`: a real,
 * or a complex in `mode: 'complex'`. `any`, a list element of type
 * `unknown` or `any`, and an inner list of run-time length have no IR
 * type. With `strings`, a `string` or `character` scalar, or the element of
 * a list of rank 1, is a string (CE-1548).
 */
export function inputType(
  t: Type,
  wide: 'real' | 'complex' = 'real',
  strings = false
): { lane: Lane; shape: (number | 'run-time')[] } | undefined {
  const lane = (t: Type, element: boolean, rank: number): Lane | undefined => {
    t = present(t);
    if (
      strings &&
      rank <= 1 &&
      t !== 'never' &&
      (isSubtype(t, 'string') || isSubtype(t, 'character'))
    )
      return 'string';
    // A complex list entry declines (below).
    if (t === 'number' || (t === 'unknown' && !element))
      return !element ? wide : wide === 'complex' ? undefined : 'real';
    if (t === 'unknown' || t === 'any') return undefined;
    if (isSubtype(t, 'integer')) return 'integer';
    if (isSubtype(t, 'real') || extendedReal(t)) return 'real';
    // A list entry of a complex list can be a number or a `{re, im}`
    // object (docs/COMPILATION-MODEL.md, the ABI): only a run-time test
    // tells them apart, so such a list declines.
    if (isSubtype(t, 'complex')) return element ? undefined : 'complex';
    return isSubtype(t, 'boolean') ? 'boolean' : undefined;
  };
  const shape: (number | 'run-time')[] = [];
  while (typeof t === 'object' && t.kind === 'list') {
    // A length of -1 is a stated rank of no stated length (`vector`).
    const free = t.dimensions === undefined || t.dimensions?.join() === '-1';
    if (free && shape.length === 0) shape.push('run-time');
    else if (!t.dimensions?.every((n) => Number.isInteger(n) && n > 0))
      return undefined;
    else shape.push(...t.dimensions);
    t = t.elements;
  }
  const l = lane(t, shape.length > 0, shape.length);
  return l === undefined ? undefined : { lane: l, shape };
}

/** The IR type of a colour input, an input of the type `color` of the root
 *  or that the body of a user function reads (CE-1952): a colour in sRGB
 *  (`input()` of `lower.ts`). The host gives the colour in a space of its
 *  choice, which is the head of the interpreter's value, so the type is
 *  `mixed`: an operator whose value depends on the head declines it
 *  (`AsHsv` of the input `Hsv(270, 1, 0)` is that colour for the
 *  interpreter, and `Hsv(0, 0, 0)` from its sRGB form). */
export const COLOR_INPUT: IRType = Object.freeze({
  lane: 'color',
  shape: [],
  space: 'rgb',
  mixed: true,
});

/** The type of a colour parameter that holds the colour of the type `t`: a
 *  scalar colour of its space, `mixed` or not. */
const colorType = (t: IRType): IRType => ({
  lane: 'color',
  shape: [],
  ...(t.space === undefined ? {} : { space: t.space }),
  ...(t.mixed === true ? { mixed: true as const } : {}),
});

/** The lane of the elements of a list of lists of integers or reals whose
 *  two lengths are not stated (`list<list<integer>>`), or `undefined`. On
 *  JavaScript such an input or parameter is the host's array of arrays,
 *  held whole on the lane `rows`: its rows can have different lengths, so
 *  the only reader of an element is `At(At(g, i), j)` (`rows.at`), and a
 *  call passes it whole to a parameter of such a type (README.md, "The
 *  rows lane"). An element of type `number` is a real, as the element of a
 *  list input is (`inputType()`), except where `wide` is `complex`: the
 *  host could pass a complex element there (CE-1721). */
export function rowsElementLane(
  t: Type,
  wide: 'real' | 'complex' = 'real'
): 'integer' | 'real' | undefined {
  const x = rowsElement(t);
  if (x === undefined || x === 'never' || x === 'unknown' || x === 'any')
    return undefined;
  if (x === 'number') return wide === 'real' ? 'real' : undefined;
  if (isSubtype(x, 'integer')) return 'integer';
  return isSubtype(x, 'real') ? 'real' : undefined;
}

/** `t` is a matrix type whose two dimensions are not stated (`matrix`,
 *  `matrix<real>`): a list of lists whose rows have one length, which the
 *  compiled code does not test (R5 of `docs/COMPILATION-MODEL.md`). On
 *  JavaScript it is read on the lane `rows` (`rowsElementLane()`), with the
 *  length of its first row as the length of every row (`rowWidths`): the
 *  operation `rows.width`, or for an input of the entry a parameter before
 *  it (`input()` of `lower.ts`). */
export function isFreeMatrix(t: Type): boolean {
  t = present(t);
  return (
    typeof t === 'object' &&
    t.kind === 'list' &&
    t.dimensions?.join() === '-1,-1'
  );
}

/** The rows lane carries no element type. A matrix also requires
 *  proof that all rows have one width. */
export function rowsParameter(t: Type, wide: 'real' | 'complex') {
  const element = rowsElementLane(t, wide);
  if (element === undefined) return undefined;
  return {
    lane: 'rows' as const,
    shape: [],
    element,
    ...(isFreeMatrix(t) ? { width: true } : {}),
  };
}

/** The type of the elements of a list of lists of two lengths not stated
 *  (also a matrix type of no stated dimensions, `isFreeMatrix()`), or
 *  `undefined`. */
function rowsElement(t: Type): Type | undefined {
  const free = (x: Type): x is ListType =>
    typeof x === 'object' &&
    x.kind === 'list' &&
    (x.dimensions === undefined || x.dimensions?.join() === '-1');
  t = present(t);
  if (isFreeMatrix(t)) return present((t as ListType).elements);
  if (!free(t)) return undefined;
  const inner = resolveTypeAlias(present(t.elements));
  return free(inner) ? present(inner.elements) : undefined;
}

/** A numeric tuple can keep its layout through a transparent alias in a
 * list local or result. Leave nominal elements and other aliases alone. */
export function tupleListLayout(t: Type): Type {
  const list = resolveTypeAlias(t);
  if (typeof list !== 'object' || list.kind !== 'list') return t;
  const elements = resolveTypeAlias(list.elements);
  if (typeof elements !== 'object' || elements.kind !== 'tuple') return t;
  return elements === list.elements ? list : { ...list, elements };
}

/** The tuple types of `t`: a tuple, or a union of tuples. */
const tupleMembers = (t: Type): TupleType[] | undefined =>
  typeof t !== 'object'
    ? undefined
    : t.kind === 'tuple'
      ? [t]
      : t.kind === 'union' &&
          t.types.every((u) => typeof u === 'object' && u.kind === 'tuple')
        ? (t.types as TupleType[])
        : undefined;

/** The axis of the tuple mark of a value of the type `t`: 0 for a tuple (or
 *  a union of tuples), 1 for a list of them, or `undefined`. */
export function tupleAxis(t: Type): 0 | 1 | undefined {
  if (tupleMembers(t)) return 0;
  return typeof t === 'object' && t.kind === 'list' && tupleMembers(t.elements)
    ? 1
    : undefined;
}

/** `inputType()`, and a tuple of scalars of one lane (an integer among
 *  reals is a real) as the list of its elements (`shape: [n]`): a union of
 *  tuples of one length is the tuple of the lanes at each position. A list
 *  of tuples of real or integer numbers (a list of points) is a list of
 *  rank 2 of such a tuple; `tupleAxis()` gives the mark. */
export function tupleOrInputType(
  t: Type,
  wide: 'real' | 'complex' = 'real'
): ReturnType<typeof inputType> {
  if (tupleAxis(t) === 1) {
    const list = t as ListType;
    const point = tupleOrInputType(list.elements, wide);
    const outer = inputType({ ...list, elements: 'real' }, wide)?.shape;
    return point === undefined ||
      point.lane === 'boolean' ||
      outer?.length !== 1
      ? undefined
      : { lane: point.lane, shape: [...outer, ...point.shape] };
  }
  const members = tupleMembers(t);
  if (members === undefined) return inputType(t, wide);
  const n = members[0].elements.length;
  if (members.some((m) => m.elements.length !== n)) return undefined;
  const lanes = new Set(
    members.flatMap((m) =>
      m.elements.map((x) => {
        // An element of type `unknown` declines, as in a list.
        const ir = x.type === 'unknown' ? undefined : inputType(x.type, wide);
        return ir?.shape.length === 0 ? ir.lane : 'none';
      })
    )
  );
  const lane =
    lanes.size === 1
      ? [...lanes][0]
      : lanes.size === 2 && lanes.has('real') && lanes.has('integer')
        ? 'real'
        : 'none';
  return lane === 'none' || lane === 'complex'
    ? undefined
    : { lane, shape: [n] };
}

/** The lane of each part of a tuple whose parts are not all scalars of
 *  one lane, a string or a list among them (`tuple<string, integer>`,
 *  `tuple<integer, list<list<integer>>>`), or `undefined`: a scalar of the
 *  lane `string`, `integer`, `real` or `boolean`, an integer among reals at
 *  one position of a union of tuples being a real; a list of reals or
 *  integers of a run-time length (`list`); a list of lists of two lengths
 *  not stated, of the lane `rows` (`rowsElementLane()`). On JavaScript such
 *  an input is read part by part (`partOf`), each part on its lane: the
 *  compiled code reads a part at a constant index only. */
export function tupleParts(
  t: Type,
  wide: 'real' | 'complex' = 'real'
): { lane: Lane; list: boolean }[] | undefined {
  const members = tupleMembers(present(t));
  if (members === undefined) return undefined;
  const n = members[0].elements.length;
  if (n === 0 || members.some((m) => m.elements.length !== n)) return undefined;
  const parts: { lane: Lane; list: boolean }[] = [];
  for (let j = 0; j < n; j++) {
    const at = new Set(
      members.map((m) => {
        const x = m.elements[j].type;
        if (x === 'unknown') return undefined;
        const rows = rowsElementLane(x, wide);
        if (rows !== undefined) return `rows ${rows}`;
        const ir = inputType(x, wide, true);
        if (ir?.shape.length === 0) return ir.lane;
        return ir?.shape.length === 1 &&
          ir.shape[0] === 'run-time' &&
          (ir.lane === 'integer' || ir.lane === 'real')
          ? `list ${ir.lane}`
          : undefined;
      })
    );
    const lane =
      at.size === 1
        ? [...at][0]
        : at.size === 2 && at.has('real') && at.has('integer')
          ? 'real'
          : at.size === 2 && at.has('list real') && at.has('list integer')
            ? 'list real'
            : undefined;
    if (lane === 'rows integer' || lane === 'rows real')
      parts.push({ lane: 'rows', list: false });
    else if (lane === 'list integer' || lane === 'list real')
      parts.push({ lane: lane.slice(5) as Lane, list: true });
    else if (
      lane === 'string' ||
      lane === 'integer' ||
      lane === 'real' ||
      lane === 'boolean'
    )
      parts.push({ lane, list: false });
    else return undefined;
  }
  return parts.some((p) => p.lane === 'string' || p.lane === 'rows' || p.list)
    ? parts
    : undefined;
}

/** A union of one type and `nan` or `missing` members is that type
 *  (`missing | rational`, `integer | nan` is an integer, `nan | number`,
 *  `complex | nan`): the compiled
 *  code gives NaN where the interpreter gives `Missing` (the caveats of
 *  compiled code). */
function present(t: Type): Type {
  if (typeof t !== 'object' || t.kind !== 'union') return t;
  const rest = t.types.filter((u) => u !== 'nan' && u !== 'missing');
  return rest.length === 1 ? rest[0] : t;
}

/** The engine type of a scalar of a lane that names one. */
const SCALAR_LANE_TYPES: Partial<Record<Lane, ScalarHandlerType>> = {
  string: 'string',
  color: 'color',
  boolean: 'boolean',
  integer: 'integer',
  real: 'real',
  nothing: 'nothing',
};

/** The types that `Lowering.handlerTypes` gives a parameter, each one before
 *  the types that hold it. */
const HANDLER_TYPES = [
  'integer',
  'real',
  'number',
  'boolean',
  'string',
  'color',
  'nothing',
  'list<number>',
] as const;
type HandlerType = (typeof HANDLER_TYPES)[number];
type ScalarHandlerType = Exclude<HandlerType, 'list<number>'>;
const NUMBER_LIST: Type = { kind: 'list', elements: 'number' };

/** The first type of `HANDLER_TYPES` that the static type `t` of an argument
 *  proves. */
function handlerType(t: Type): HandlerType | undefined {
  return isUntyped(t) ? undefined : HANDLER_TYPES.find((u) => isSubtype(t, u));
}

/** A stated union needs a proof from the argument of each call. An
 *  untyped argument proves no arm, even where subtyping accepts it. */
export function checkUnionArgument(
  op: Expression,
  head: string,
  name: string,
  actual: Type,
  union: Type
): void {
  if (isUntyped(actual) || !isSubtype(actual, union))
    decline(
      op,
      `an argument of \`${head}\` of type \`${engineTypeToString(actual)}\` for the parameter \`${name}\` of type \`${engineTypeToString(union)}\`, which does not prove an arm of the union`
    );
}

/**
 * Does the parameter need a separate specialization for each argument
 * type? For a declared union with no single IR type, `held()` must
 * prove the argument belongs to the union. For an inferred union, allow
 * only the combinations below so that an ambiguous numeric shape still
 * declines.
 */
export function isUnionParam(t: Type, stated = false): boolean {
  const u = present(t);
  if (typeof u !== 'object' || u.kind !== 'union' || inputType(u)) return false;
  if (stated) return true;
  // Each member a scalar or a flat list of numbers, and one of them `nothing`,
  // a string, a colour or a boolean: not a union of shapes of numbers (a
  // number or a list of points, as the engine infers for a parameter of no
  // stated type), which declines (R1).
  const scalar = (m: Type) =>
    m === 'nothing' ||
    m === 'string' ||
    m === 'color' ||
    m === 'boolean' ||
    inputType(m)?.shape.length === 0;
  const flat = (m: Type) => {
    const ir = inputType(m);
    return (
      ir?.shape.length === 1 &&
      (ir.lane === 'real' || ir.lane === 'integer') &&
      tupleAxis(m) === undefined
    );
  };
  return (
    u.types.every((m) => scalar(m) || flat(m)) &&
    u.types.some(
      (m) =>
        m === 'nothing' || m === 'string' || m === 'color' || m === 'boolean'
    )
  );
}

/** The parameters of the constructor function `literal` of a declared
 *  record type that its body only copies into its dictionary: the body is
 *  a dictionary literal (in a `Block`, under the `Typed` of a declared
 *  result), and each read of such a parameter is a value of it. A `mixed`
 *  opaque field compiles there as the argument (`held()`; CE-1949): the
 *  body reads nothing of it, so no lane of it decides anything. */
function copyOnlyParameters(
  literal: Fn,
  names: readonly string[]
): Set<number> {
  const out = new Set<number>();
  let body = literal.ops[0];
  if (isFunction(body, 'Block') && body.nops === 1) body = body.ops[0];
  if (isFunction(body, 'Typed')) body = body.ops[0];
  if (!isDictionary(body)) return out;
  const count = (x: Expression, n: string): number =>
    isSymbol(x, n)
      ? 1
      : isFunction(x)
        ? x.ops.reduce((k, y) => k + count(y, n), 0)
        : isDictionary(x)
          ? x.values.reduce((k, y) => k + count(y, n), 0)
          : 0;
  const values = body.values;
  names.forEach((n, i) => {
    const direct = values.filter((x) => isSymbol(x, n)).length;
    if (direct > 0 && values.reduce((k, x) => k + count(x, n), 0) === direct)
      out.add(i);
  });
  return out;
}

/** `t`, without its absent arm, is a dictionary type (`dictionary`,
 *  `dictionary<boolean>`): a parameter of that type holds the record of a
 *  dictionary literal (`held()`; CE-1911). */
function isDictionaryParameter(t: Type): boolean {
  return isDictionaryType(present(t));
}

/** The call `e` of the function literal of `binding` with the default of
 *  each parameter that it leaves out, or `undefined` when it leaves out
 *  none, a parameter it leaves out has no default, or a default reads a
 *  name of the program (`readsNoProgramName()`): the interpreter would
 *  evaluate such a default when it applies the function, which a value
 *  inlined here would not follow. The canonical form already supplies the
 *  defaults of a call of a declared function (`call()`; CE-1911). */
function withDefaults(
  e: Fn,
  binding: { key: object; literal: Fn }
): Fn | undefined {
  const params = binding.literal.ops.slice(1);
  if (e.nops >= params.length) return undefined;
  const ce = e.engine as unknown as IComputeEngine;
  const defaults: Expression[] = [];
  for (const p of params.slice(e.nops)) {
    if (!isFunction(p, 'Optional') || p.nops !== 2) return undefined;
    const d = p.ops[1];
    if (!readsNoProgramName(ce, d)) return undefined;
    defaults.push(d);
  }
  // The call with its defaults must name the same function.
  const filled = ce._fn(e.operator, [...e.ops, ...defaults]) as Fn;
  return userBinding(filled)?.key === binding.key ? filled : undefined;
}

/** `t` is a union whose every member is a real type, `nan` or an infinity
 *  (`nan | real | signed_infinity`): a double holds each of its values, so
 *  it is on the real lane, also when the finite members are integers. */
function extendedReal(t: Type): boolean {
  const member = (u: Type): boolean =>
    typeof u === 'object' && u.kind === 'union'
      ? u.types.every(member)
      : u === 'nan' || isSubtype(u, 'real') || isSubtype(u, 'infinity');
  return typeof t === 'object' && t.kind === 'union' && member(t);
}

/** The scalar IR type of `t`, or a decline that names `what`. */
export function scalarOf(node: Expression, t: Type, what: string): IRType {
  const ir = inputType(t, 'real', true);
  if (ir === undefined || ir.shape.length > 0)
    decline(
      node,
      `${what} is not a scalar (\`${engineTypeToString(t)}\`)`,
      hasUnsettledShape(t) ? UNSETTLED_SHAPE : undefined
    );
  return { lane: ir.lane, shape: [] };
}

/** `t` settles no IR type: `unknown`, a `broadcastable` type, or a union
 *  that is none (an inferred `collection<any> | number | tuple`); the body
 *  or the argument decides. */
const loose = (t: Type) =>
  t === 'unknown' ||
  (typeof t === 'object' &&
    (t.kind === 'broadcastable' || (t.kind === 'union' && !inputType(t))));

/** The expressions whose value is the value of `x`, through the last
 *  statement of a `Block`, a `Typed` and the branches of an `If` or a
 *  `Which`. */
function resultsOf(x: Expression): Expression[] {
  if (!isFunction(x)) return [x];
  if (x.operator === 'Block' && x.nops > 0) return resultsOf(x.ops[x.nops - 1]);
  if (x.operator === 'Typed') return resultsOf(x.ops[0]);
  if (x.operator === 'If') return x.ops.slice(1).flatMap(resultsOf);
  if (x.operator === 'Which')
    return x.ops.filter((_, i) => i % 2 === 1).flatMap(resultsOf);
  return [x];
}

// Only the case body contributes a result. Neither the subject nor a
// pattern or guard can be discarded with the result of the match.
function hasLoopResult(body: Expression): boolean {
  return resultsOf(body).some(
    (x) =>
      isFunction(x, 'Loop') ||
      (isFunction(x, 'Match') &&
        x.ops
          .slice(1)
          .some(
            (c) =>
              isFunction(c, 'MatchCase') &&
              c.nops >= 2 &&
              hasLoopResult(c.ops[c.nops - 1])
          ))
  );
}

/** The number of elements of the tuple type `t` when each is loose or a
 *  real or integer scalar (a point), or `undefined`. */
function pointLength(t: Type): number | undefined {
  t = present(t);
  if (typeof t !== 'object' || t.kind !== 'tuple' || !t.elements.length)
    return undefined;
  const scalar = (x: Type) => {
    const ir = inputType(x);
    return (
      ir?.shape.length === 0 && (ir.lane === 'real' || ir.lane === 'integer')
    );
  };
  return t.elements.every(
    (x) => loose(x.type) || x.type === 'any' || scalar(x.type)
  )
    ? t.elements.length
    : undefined;
}

/** The tuple type of the values of the record of no names `t` whose fields
 *  are numbers and points of numbers (CE-2044): `tuple<tuple<number,
 *  number>, tuple<number, number>>` of `((0, 0), (t, 1))`. The record of a
 *  `Tuple` literal has the head `Tuple` in a lowering that tracks the
 *  values given to a function of the host (`literal()` of
 *  `lower-records.ts`; CE-2098). Otherwise `undefined`. */
export function pointsOf(t: IRType): TupleType | undefined {
  if (
    !isRecord(t) ||
    t.nominal !== undefined ||
    (t.head !== undefined && t.head !== 'Tuple')
  )
    return undefined;
  const fields = t.fields ?? [];
  if (fields.length === 0) return undefined;
  const elements: { type: Type }[] = [];
  for (const [k, f] of fields.entries()) {
    if (f.opaque !== undefined || (f.lane !== 'real' && f.lane !== 'integer'))
      return undefined;
    if (f.shape.length === 0 && t.marks?.[k] === undefined)
      elements.push({ type: 'number' });
    else if (
      f.shape.length === 1 &&
      typeof f.shape[0] === 'number' &&
      t.marks?.[k] === 0
    )
      elements.push({
        type: {
          kind: 'tuple',
          elements: Array.from({ length: f.shape[0] }, () => ({
            type: 'number' as Type,
          })),
        },
      });
    else return undefined;
  }
  return { kind: 'tuple', elements };
}

/** The shape that a list type `t` of elements of no stated type states
 *  (`list<unknown>`, `list<unknown^3>`, `list<tuple<unknown, unknown>^9>`,
 *  as the engine infers a result for parameters of no stated type): its
 *  length when stated, and the length of a tuple element (a list of
 *  points). Otherwise `undefined`. */
function openList(
  t: Type
): { length?: number; point?: number; numeric?: boolean } | undefined {
  if (typeof t !== 'object' || t.kind !== 'list') return undefined;
  const x = present(t.elements);
  const point = pointLength(x);
  const d = t.dimensions ?? [-1];
  // A union (`number | list<number^2>`) declines: a declaration settles it.
  // A union with an `any` arm states no more than `any`: the broadcast
  // typing keeps the other arms beside it to record the structure of a
  // ragged cell (`list<any | list<any> | tuple>`, the sum of a
  // `collection<any>` and a list; CE-3032).
  const open =
    x === 'any' ||
    x === 'unknown' ||
    (typeof x === 'object' && x.kind === 'union' && x.types.includes('any'));
  if ((point === undefined && !open) || d.length !== 1) return undefined;
  return { length: d[0] > 0 ? d[0] : undefined, point };
}

/**
 * Prefer the declared result when it specifies a lane or a nominal type.
 * For an open result such as `tuple`, use a narrower body type when
 * available. In bigint mode a numeric body can also determine the lane
 * under a bare `real` or `complex` declaration, so an integer result
 * reaches the host as a bigint.
 */
function bodyResult(
  literal: Fn,
  r: Type | undefined,
  can: Capabilities
): Type | undefined {
  if (r === undefined) return r;
  const lane = can.numbers === 'bigint' && (r === 'real' || r === 'complex');
  if (!lane && !settlesNoResultType(r, can.complex ? 'complex' : 'real'))
    return r;
  const body = literal.ops[0];
  const last = isFunction(body, 'Block') ? body.ops.at(-1) : body;
  if (!isFunction(last, 'Typed')) return r;
  const s = last.ops[0].type.type;
  // Only the whole lane type opens: a constraint (`-> real<0..5>`) or a
  // body that is not a number keeps the declaration, and declines.
  if (lane) return !isUntyped(s) && isSubtype(s, 'number') ? 'number' : r;
  return !isUntyped(s) && isSubtype(s, r) && !isSubtype(r, s) ? s : r;
}

/** The static type of the expression that the host's `compile` handler
 *  gives (`answer`, `Lowering.handled`) for the node of the value of the
 *  body of `literal`, the last statement of a `Block`: the code computes
 *  that expression, not the node, so its type is the result that the body
 *  gives (CE-3046). `parameters`: the types of `Lowering.handlerTypes`.
 *  `undefined` when no handler answers for that node with an expression of
 *  a stated type. */
function answeredResult(
  literal: Fn,
  answer: ((x: Fn) => Expression | string | undefined) | undefined,
  parameters: ReadonlyMap<object, Type>
): Type | undefined {
  if (answer === undefined) return undefined;
  let x = literal.ops[0];
  while (isFunction(x, 'Block') && x.nops > 0) x = x.ops[x.nops - 1];
  if (!isFunction(x)) return undefined;
  const a = answer(x);
  if (typeof a !== 'object') return undefined;
  const t = typeGivenParameters(a, parameters);
  return isUntyped(t) ? undefined : t;
}

/** The declared result `r` settles no IR type, and the body does not decide
 *  it either (the `record` case of `signatureTypes()`): not a scalar, not a
 *  list or a tuple of numbers, not an open type, and not a nominal type. */
function settlesNoResultType(r: Type, wide: 'real' | 'complex'): boolean {
  if (typeof r === 'object' && r.kind === 'reference' && !r.alias) return false;
  if (
    r === 'nothing' ||
    r === 'color' ||
    r === 'number' ||
    r === 'any' ||
    r === 'value' ||
    loose(r) ||
    isScalarSum(r)
  )
    return false;
  return (
    tupleOrInputType(r) === undefined &&
    inputType(r, 'real', true) === undefined &&
    tupleAxis(r) === undefined &&
    pointLength(r) === undefined &&
    openList(r) === undefined &&
    rowsElementLane(r, wide) === undefined &&
    rowsElement(r) === undefined
  );
}

/** `t` is a list of numbers, or of tuples of numbers, of the type `number`,
 *  which admits a complex value. */
function listsNumbers(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r !== 'object' || r.kind !== 'list') return false;
  const x = resolveTypeAlias(r.elements);
  return (
    x === 'number' ||
    (typeof x === 'object' &&
      x.kind === 'tuple' &&
      x.elements.every((y) => resolveTypeAlias(y.type) === 'number'))
  );
}

/** `t` is a list whose elements have no stated type (`list`, `list<any>`):
 *  the bigint mode reads its numbers as integers, as it reads an input of
 *  no declared type (`integerRead()` of `lower.ts`). */
function untypedElements(t: Type): boolean {
  const r = resolveTypeAlias(t);
  return (
    r === 'list' ||
    (typeof r === 'object' &&
      r.kind === 'list' &&
      r.dimensions === undefined &&
      isUntyped(r.elements))
  );
}

/** The signature that the binding of the call `e` declares: of the
 *  operator definition of a lambda, or of the value definition of its
 *  name. */
function bindingSignature(
  e: Fn
): Extract<Type, { kind: 'signature' }> | undefined {
  const od = e.operatorDefinition as
    { _isLambda?: boolean; signature?: { type: Type } } | undefined;
  const declared = od?._isLambda
    ? od.signature?.type
    : e.valueDefinition?.type.type;
  return typeof declared === 'object' && declared.kind === 'signature'
    ? declared
    : undefined;
}

/** A recursive call can drop rows or swap two tables. Keep the general
 *  rows parameter on a cycle, including through a helper whose call head
 *  was free when it was defined. Visit shared expressions only once. */
function callsBack(body: Expression, name: string): boolean {
  const seen = new Set<Expression>();
  const visit = (x: Expression): boolean => {
    if (seen.has(x)) return false;
    seen.add(x);
    if (isDictionary(x)) return x.values.some(visit);
    // A named callback such as the second operand of Map is a symbol.
    if (!isFunction(x) && !isSymbol(x)) return false;
    if ((isSymbol(x) ? x.symbol : x.operator) === name) return true;
    const d = readBinding(x);
    const f =
      d &&
      ('operator' in d
        ? (d.operator as { _lambdaLiteral?: Expression })._lambdaLiteral
        : d.value.value);
    return (
      (isFunction(f, 'Function') && visit(f.ops[0])) ||
      (isFunction(x) && x.ops.some(visit))
    );
  };
  return visit(body);
}

/** The definition of the head of a call through a parameter, for
 *  `signatureTypes()`: it states no type. */
const CALLBACK_DEFINITION = { inferredType: true } as BoxedValueDefinition;

/** The parameter names of a function literal, and its signature's types.
 *  Unless `can.complex`, a result written `unknown` that the engine refined
 *  to a complex scalar is open.
 *  `implementation`: `literal` is the implementation of a protocol member
 *  (`lower-protocols.ts`), whose head `e` is the dispatcher: its result is
 *  the one that its body declares (`Typed(body, "boolean")`), in its own
 *  signature. `answer`: the answer of the host's `compile` handler for a node (`Lowering.handled`),
 *  which can give an inferred result (`answeredResult()`), and
 *  `parameters`, the types of `Lowering.handlerTypes`. `callback`: the head
 *  of `e` is a parameter that holds `literal`, and these are the types that
 *  the interpreter checks its arguments against (`resolveCallback()` of
 *  `lower.ts`). */
function signatureTypes(
  e: Fn,
  literal: Fn,
  can: Capabilities,
  implementation = false,
  answer?: (x: Fn) => Expression | string | undefined,
  parameters: ReadonlyMap<object, Type> = new Map(),
  callback?: readonly (Type | undefined)[]
) {
  const wide = can.complex ? 'complex' : 'real';
  // Read the outer layout of a transparent alias at a call boundary.
  // Leave nominal types and recursive tree identities intact.
  const layout = (t: Type): Type => {
    if (!can.fullRuntime) return t;
    const resolved = resolveTypeAlias(t);
    return typeof resolved === 'object' &&
      (resolved.kind === 'list' ||
        resolved.kind === 'tuple' ||
        resolved.kind === 'record')
      ? resolved
      : t;
  };
  // A tree crosses a call as a single immutable value. Its declared
  // alias fixes the representation even on a recursive call.
  const treeType = (t: Type | undefined): IRType | undefined => {
    if (
      !can.fullRuntime ||
      typeof t !== 'object' ||
      t.kind !== 'reference' ||
      !t.alias
    )
      return undefined;
    const type: IRType = { lane: 'held', shape: [], proven: t };
    return treeCell(type) ? type : undefined;
  };
  const od = e.operatorDefinition as
    | {
        _isLambda?: boolean;
        inferredSignature?: boolean;
        _derivedSignature?: boolean;
        _signatureSkeleton?: Type;
        signature?: { type: Type };
      }
    | undefined;
  const vd = callback
    ? CALLBACK_DEFINITION
    : od?._isLambda
      ? undefined
      : e.valueDefinition;
  // A protocol-bound key shared with a declared sum (avl<T>, T).
  // Solve the whole signature together, including the recursive result.
  // signatureOf caches one signature per binding. The ordinary checks of
  // every call against its parameters reject a different specialization.
  const declared = callback ? undefined : bindingSignature(e);
  let signature = declared;
  if (
    can.fullRuntime &&
    !implementation &&
    declared?.typeParams?.length === 1 &&
    declared.typeParams[0].protocols?.length &&
    declared.args?.some(
      ({ type }) => typeof type === 'object' && type.kind === 'variable'
    )
  ) {
    const solved = solveArm(declared, e.ops, {
      resolver: e.engine._typeResolver,
    });
    const key = solved.bindings[declared.typeParams[0].name];
    if (
      solved.matched &&
      !solved.failures.length &&
      !solved.undecidedConformance &&
      !solved.absorbed.size &&
      !solved.unbound.size &&
      !solved.resultBindings &&
      (key === 'integer' ||
        key === 'real' ||
        key === 'string' ||
        key === 'boolean')
    ) {
      const ground = instantiateSolvedArm(declared, solved);
      if (
        ground.args?.some(({ type }) =>
          variantType(e.engine, type)?.variant?.args.includes(key)
        )
      )
        signature = ground;
    }
  }
  // The signature as written, when its `unknown` slots are refined from the
  // body (`(real) -> unknown` reports `(real) -> complex`), on the value
  // definition or on the operator definition of a lambda.
  const written = od?._isLambda
    ? od.inferredSignature
      ? undefined
      : od._signatureSkeleton
    : vd !== undefined && !vd.inferredType
      ? vd._signatureSkeleton
      : undefined;
  // A rest parameter (`...args`, `Spread(args)`), the only parameter: it
  // holds the record of the arguments of each call (`call()`; CE-1652,
  // step 5).
  const spread = literal.ops.slice(1).findIndex((p) => isFunction(p, 'Spread'));
  const rest =
    spread === 0 && literal.nops === 2
      ? parameterName((literal.ops[1] as Fn).ops[0])
      : undefined;
  if (spread >= 0 && rest === undefined)
    decline(
      literal,
      `a rest parameter of \`${e.operator}\` beside other parameters (only a function whose one parameter is the rest parameter compiles)`
    );
  const names =
    rest !== undefined
      ? [rest]
      : literal.ops.slice(1).map((p) => {
          const n = parameterName(p);
          if (n === undefined)
            decline(
              literal,
              `a parameter of \`${e.operator}\` that is not a name`
            );
          return n;
        });
  // A list of reals or integers, of a stated or a run-time length (`'run-time'`,
  // a hidden length parameter before it), a tuple of them, or a list of such
  // tuples (`tuple`, the axis of the mark). A
  // parameter of no stated type, or of a type that is not a scalar, is a
  // point when the argument of the first call is one (`point`, `define()`).
  // With no signature (a name declared `function`), a parameter annotated
  // in the literal (`Typed(p, 'real')`) has the type of its annotation, as
  // for the interpreter.
  // A parameter with a default (`Optional(k, 2)`) is the next one after
  // the required ones in the signature (`optArgs`); a call has its
  // argument, which the canonical form supplies.
  const slot = (s: Type, i: number) => {
    if (typeof s !== 'object' || s.kind !== 'signature') return undefined;
    const n = s.args?.length ?? 0;
    return (i < n ? s.args?.[i] : s.optArgs?.[i - n])?.type;
  };
  const own = literal.type.type;
  const annotated = (i: number) => {
    const p = literal.ops[i + 1];
    return (isFunction(p, 'Optional') ? p.ops[0] : p)?.operator === 'Typed'
      ? slot(own, i)
      : undefined;
  };
  // The parameters of no stated type: no declared type (or `unknown`), and,
  // in a signature that the engine inferred, no annotation in the literal.
  // An inferred parameter type types the body only (P1).
  const inferredParams =
    callback === undefined &&
    (od?._isLambda
      ? od.inferredSignature === true
      : (vd as { inferredType?: boolean } | undefined)?.inferredType === true);
  const declaredTypes: Type[] = names.map((_, i) => {
    if (rest !== undefined) return 'unknown';
    if (callback !== undefined) return callback[i] ?? 'unknown';
    const t = (signature && slot(signature, i)) ?? annotated(i) ?? 'unknown';
    // In a partially annotated lambda the signature is derived. A union
    // inferred for a bare parameter (poly | value in scale(p: poly, c))
    // types the body only. Use the ordinary specialization key and binding
    // for an undeclared parameter, including whole lists (CE-3266). The
    // bigint mode reads such a parameter as an integer (`params`).
    if (
      can.hostProgram &&
      !implementation &&
      (inferredParams || od?._derivedSignature === true) &&
      annotated(i) === undefined &&
      typeof t === 'object' &&
      t.kind === 'union' &&
      loose(t)
    )
      return 'unknown';
    return t;
  });
  const untypedAt = names.map(
    (_, i) =>
      rest === undefined &&
      annotated(i) === undefined &&
      (inferredParams || isUnknownParameterType(present(declaredTypes[i])))
  );
  // The parameters whose type the program states: an annotation in the
  // literal (the engine writes the types of a declared signature there).
  // A type that the engine refined from the body (`L` of
  // `(L, n: integer) |-> Mean(L) + n`) is not stated: it types the body
  // only (P1).
  const statedAt = names.map((_, i) => annotated(i) !== undefined);
  let recursiveBody: boolean | undefined;
  const acyclic = () =>
    !(recursiveBody ??= callsBack(literal.ops[0], e.operator));
  const params = names
    .map((p, i) => {
      const d = declaredTypes[i];
      if (can.fullRuntime && objectReference(d))
        return { lane: 'object' as const, shape: [], objectKey: recordKey(d) };
      if (
        can.fullRuntime &&
        typeof d === 'object' &&
        d.kind === 'list' &&
        !d.dimensions
      ) {
        if (objectReference(d.elements))
          return {
            lane: 'boxedList' as const,
            shape: [],
            objectKey: recordKey(d.elements),
          };
        const item = variantType(e.engine, d.elements);
        if (item)
          return { lane: item.lane, shape: ['run-time' as const], type: item };
      }
      const tree =
        (can.fullRuntime ? variantType(e.engine, d) : undefined) ?? treeType(d);
      if (tree) return { lane: tree.lane, shape: [], type: tree };
      // A parameter `broadcastable<T>` takes a `T`: a list there is mapped
      // (`listMapsAt()`).
      const t =
        typeof d === 'object' && d.kind === 'broadcastable' ? d.elements : d;
      // A union that the program states (CE-2544); `broadcastable<A | B>` has
      // its own rule (`define()`; CE-2239).
      const union = isUnionParam(t, statedAt[i] && t === d);
      // Resolve tuple aliases for both their element lane and tuple mark.
      // Vector aliases still specialize on the length of the argument.
      const structural = layout(t);
      const rows = rowsParameter(t, wide);
      if (rows) {
        const specializeRows = can.fullRuntime && !rows.width && acyclic();
        return { ...rows, specializeRows };
      }
      // An array type: the parameter takes an array of those cells
      // (`held()`; `lower-arrays.ts`).
      if (arrayCells(t) !== undefined)
        return { lane: 'real' as const, shape: [], array: t };
      const shapeType = tupleAxis(structural) === 0 ? structural : t;
      const axis = tupleAxis(shapeType);
      const list = tupleOrInputType(shapeType);
      const s = inputType(t, 'real', true);
      const scalar = s?.shape.length === 0;
      const callable =
        can.fullRuntime && !isUntyped(t) && isSubtype(t, 'function');
      return list !== undefined &&
        (list.shape.length === 1 || axis === 1) &&
        (list.lane === 'real' || list.lane === 'integer')
        ? {
            ...list,
            tuple: axis,
            // A list of integers (not of tuples): the lane of a list of
            // reals that it binds whole (`laneKey()`, CE-1483).
            whole: list.lane === 'integer' && axis === undefined,
          }
        : {
            lane: scalar ? s!.lane : 'real',
            shape: [],
            point: t === 'unknown' || !scalar ? t : undefined,
            // No stated type, or `number`: the lane of a scalar argument,
            // a real or a complex (`laneKey()`).
            open: present(t) === 'unknown' || present(t) === 'number',
            // No stated type, `any`, a nominal tuple type or a declared record
            // type: the type of a record argument (`held()`); `true` for any
            // record, else the nominal type that the record must have. A
            // dictionary type: the record of a dictionary literal only
            // (`dictionary`).
            record:
              isUntyped(t) || isDictionaryParameter(t) || union || callable
                ? (true as const)
                : tupleBody(t) !== undefined || isDeclaredRecordType(t)
                  ? (t as TypeReference)
                  : undefined,
            // Of type `any`: also the lane of a number (`held()`).
            any: (isUntyped(t) && present(t) !== 'unknown') || union,
            // A union (`string | nothing`, CE-1949; `real | dictionary`,
            // CE-2544): the type of an argument whose static type proves the
            // union (`held()`).
            union: union ? t : undefined,
            // A union that only a stated type makes one (CE-2544): the body
            // is lowered with the parameter declared `any` (`asAny()`). A
            // union of scalar types (CE-1949) keeps its static type in the
            // body, which proves the type of a field that the body copies it
            // to (the payload of a declared record type).
            asAny: union && !isUnionParam(t),
            // A list type that settles no IR type (`list`,
            // `list<real | string>`): a record of no names or a list of
            // records whose lanes it admits (`held()`; CE-1921).
            listType: isSubtype(t, 'list') && !isUntyped(t) ? t : undefined,
            dictionary: isDictionaryParameter(t),
            // A function type: the parameter holds a function value only.
            callable,
            // A stated structural parameter can keep the layout of a
            // matching record argument. Broadcastable parameters have
            // their own whole-value and mapping rules.
            structural:
              statedAt[i] &&
              t === d &&
              typeof structural === 'object' &&
              (structural.kind === 'tuple' || structural.kind === 'record')
                ? structural
                : undefined,
            // Declared `color`: the colour of its argument, of its space
            // (`held()`; CE-1952).
            color: present(t) === 'color',
          };
    })
    .map((x, i) =>
      // The bigint mode computes integers: a parameter of no stated type
      // whose lane is a number (a real, or a complex in `mode: 'complex'`)
      // is an integer, and a list of numbers a list of integers; so is a
      // parameter declared a list of elements of no stated type (`list`).
      can.numbers === 'bigint' &&
      (untypedAt[i] || untypedElements(declaredTypes[i])) &&
      (x.lane === 'real' || x.lane === 'complex')
        ? { ...x, lane: 'integer' as const }
        : x
    );
  // A user function declares its result as the type of its body
  // (`Typed(body, "boolean")`, also as the last statement of a `Block`).
  const typedBody =
    isFunction(literal.ops[0], 'Typed') ||
    (isFunction(literal.ops[0], 'Block') &&
      isFunction(literal.ops[0].ops.at(-1), 'Typed'));
  const rawResult = implementation
    ? typedBody && typeof own === 'object' && own.kind === 'signature'
      ? own.result
      : undefined
    : signature?.result;
  const declaredResult = rawResult && present(rawResult);
  const optional = can.fullRuntime ? optionalRecord(rawResult) : undefined;
  // Keep the declared tree even when the body is a more specific list.
  // A recursive call must see the same alias as the outer call.
  const tree =
    (can.fullRuntime && declaredResult
      ? variantType(e.engine, declaredResult)
      : undefined) ?? treeType(declaredResult);
  // A recursive call needs the whole declared element family before
  // the body can prove a narrower set of tags or a constant length.
  const outer = can.fullRuntime && rawResult ? layout(rawResult) : undefined;
  const variantItem =
    typeof outer === 'object' &&
    outer.kind === 'list' &&
    outer.dimensions === undefined
      ? variantType(e.engine, outer.elements)
      : undefined;
  const typed =
    tree || variantItem
      ? declaredResult
      : bodyResult(
          literal,
          declaredResult === undefined ? undefined : layout(declaredResult),
          can
        );
  // The result is the type that the engine inferred from the body, not a
  // stated one: the signature of a literal that declares none, or a result
  // written `unknown`. The engine types the body with each parameter of no
  // stated type read as a scalar; at a call that binds a list there whole
  // (P1), the body decides the result (`define()`).
  const bodyDecidesResult =
    !implementation &&
    !typedBody &&
    (od?._isLambda
      ? od.inferredSignature === true
      : vd !== undefined &&
        ((vd as { inferredType?: boolean }).inferredType === true ||
          (typeof written === 'object' &&
            written.kind === 'signature' &&
            loose(present(written.result)))));
  // A literal that annotates a parameter has a derived signature, not an
  // inferred one, and its result is still inferred when the body states none.
  // So is the result of a function row of a Document that states none: its
  // value definition holds the closed type of the row
  // (`isPreparedInferredRow()`). These two also let the lowered scalar
  // body settle the numeric lane. The body does not decide the
  // rest of their result: a recursive call needs a result type, and there is
  // none while the body decides it.
  const inferredResult =
    bodyDecidesResult ||
    (!implementation &&
      !typedBody &&
      (od?._isLambda
        ? od._derivedSignature === true
        : vd !== undefined && isPreparedInferredRow({ value: vd })));
  // An inferred result is the type of the body before a host's `compile`
  // handler rewrites it: the type of the expression that the handler gives
  // for the node of the value of the body replaces it (CE-3046).
  const answered =
    inferredResult && !tree
      ? answeredResult(literal, answer, parameters)
      : undefined;
  const resultType = answered ?? typed;
  // Narrowing an open result to the body, or the answer of a handler, can
  // introduce another alias.
  const r =
    resultType === undefined
      ? undefined
      : can.fullRuntime
        ? tupleListLayout(layout(resultType))
        : resultType;
  // A flat list (including strings on JS) can have a length computed
  // by the body. A point or list of points keeps its tuple axis.
  const ir =
    r === undefined
      ? undefined
      : can.records &&
          typeof r === 'object' &&
          r.kind === 'list' &&
          r.elements === 'string'
        ? inputType(r, wide, true)
        : tupleOrInputType(r);
  const tuple = r === undefined ? undefined : tupleAxis(r);
  // inputType permits a run-time length only on the outer axis. The
  // existing list result check can therefore verify every row's width.
  const matrix =
    ir?.shape.length === 2 &&
    tuple === undefined &&
    (ir.lane === 'integer' || ir.lane === 'real');
  const list =
    variantItem && !answered
      ? { ...variantItem, shape: ['run-time' as const] }
      : ir?.shape.length === 1 || tuple === 1 || matrix
        ? ir
        : undefined;
  // Let the body supply missing shape information, including the
  // elements of `tuple<unknown, unknown>`. In strict mode an inferred
  // complex type need not force a real body into the complex lane.
  const refined = r === undefined ? undefined : inputType(r);
  const refinedComplex =
    wide === 'real' &&
    (inferredResult ||
      (typeof written === 'object' &&
        written.kind === 'signature' &&
        loose(present(written.result)))) &&
    refined?.lane === 'complex' &&
    refined.shape.length === 0;
  // A declared result `nothing` (`draw(...args) -> nothing`): the value is
  // the `Nothing` of the target, NaN on the real lane, which the code reads
  // only as the value of a call of the function in the places where a call
  // of a function of the host of result `nothing` is (`nothingPlace()` of
  // `lower.ts`; `define()`; CE-1652, step 5).
  const nothing = r === 'nothing';
  // A union of scalar kinds (`integer | boolean`; CE-2563): the body
  // decides too, a value of one of them or, on JavaScript, a sum.
  const open =
    r === undefined ||
    r === 'number' ||
    r === 'any' ||
    r === 'value' ||
    // The instantiated sum supplies the result of a recursive call
    // before the body is available, even when expressed as a union.
    (loose(r) && !(tree && signature !== declared)) ||
    isScalarSum(r) ||
    refinedComplex;
  const points = list === undefined && r ? pointLength(r) : undefined;
  // A numeric tensor result has no stated rank. As for an open list,
  // require the lowered body to settle it (no recursive assumption).
  const shaped =
    typeof r === 'object' &&
    r.kind === 'list' &&
    r.dimensions === null &&
    r.elements === 'number'
      ? { numeric: true }
      : list === undefined && r
        ? openList(r)
        : undefined;
  // A list of lists of two lengths not stated (`list<list<integer>>`): the
  // body settles both lengths (a list of rank 2, not of the lane `rows`).
  // Of elements of type `any` (`list<list<any>>`, the type that the engine
  // gives a body whose elements read a parameter `g: list`), the body
  // settles their lane too: a real or an integer (CE-1721). An element of
  // no stated type (`unknown`, a body over an untyped parameter) is not
  // such a list: its shape is not settled.
  // Division in a comprehension can infer real | infinity | nan. All
  // three share a machine lane. The lowered body must still prove the
  // numeric layout, and a declared type keeps its own requirements.
  const cell = r === undefined ? undefined : rowsElement(r);
  const machineReal =
    can.fullRuntime &&
    inferredResult &&
    typeof cell === 'object' &&
    cell.kind === 'union' &&
    isSubtype('real', cell) &&
    isSubtype(cell, 'real | infinity | nan');
  const grid =
    r === undefined
      ? undefined
      : (rowsElementLane(r, wide) ??
        (cell === 'any' || machineReal ? 'real' : undefined));
  // Where the interpreter maps a call over a list argument: the signature
  // of the binding, or of the literal for a name declared `function`.
  const sig = signature ?? literal.type.type;
  const broadcast = broadcastableParamSlots(sig);
  const mapsAt = listMapsAt(
    sig,
    literal,
    broadcast && ((i) => broadcast.at(i).declared === true)
  );
  const pointsAt = pointsMapAt(sig);
  // A colour result is on the colour lane, of the space of the body; a
  // colour parameter holds the colour of its argument (`held()`).
  // Another result that is not a scalar (a named tuple type, a list of
  // several lanes) is the type of the body when the body is a record
  // (`record`), and declines otherwise (`define()`).
  const scalarResult = r === undefined ? undefined : inputType(r, 'real', true);
  const record =
    !tree &&
    !nothing &&
    !open &&
    list === undefined &&
    points === undefined &&
    !shaped &&
    grid === undefined &&
    r !== 'color' &&
    (scalarResult === undefined || scalarResult.shape.length > 0);
  const result: IRType | undefined =
    open ||
    list !== undefined ||
    points !== undefined ||
    shaped ||
    grid !== undefined ||
    record
      ? undefined
      : (tree ??
        (r === 'color'
          ? { lane: 'color', shape: [] }
          : nothing
            ? { lane: 'real', shape: [] }
            : scalarOf(literal, r!, `the result of \`${e.operator}\``)));
  return {
    names,
    rest: rest !== undefined,
    nothing,
    effectsOnly: false,
    optionalOutput: false,
    // A direct return can keep the missing branch as a separate sum arm.
    optionalCollection:
      can.fullRuntime &&
      inferredResult &&
      !answered &&
      typeof rawResult === 'object' &&
      rawResult.kind === 'union' &&
      rawResult.types.length === 2 &&
      rawResult.types.includes('missing') &&
      (r === 'string' || (typeof r === 'object' && r.kind === 'list')) &&
      resultsOf(literal.ops[0]).some((x) => isSymbol(x, 'Missing')),
    params,
    declaredTypes,
    result: optional ?? result,
    record,
    list,
    tuple,
    r,
    /** `r` is the type of the answer of a host's `compile` handler
     *  (`answeredResult()`). */
    answered: answered !== undefined,
    open,
    points,
    shaped,
    grid,
    mapsAt,
    acyclic,
    pointsAt,
    bodyDecidesResult,
    inferredResult,
    untypedAt,
    statedAt,
  };
}

/** Whether a call of the user function `literal` of the signature `sig`
 *  over a flat list argument (not a tuple) at the parameter `i` is lowered
 *  as a map, one call per element. A parameter declared `broadcastable<T>`
 *  maps, as the interpreter does (section 2b of
 *  `docs/plans/2026-11-28-parameter-binding-model.md`). The interpreter
 *  binds a list whole at every other parameter; at a parameter of no stated
 *  type whose every use in the body is pointwise
 *  (`pointwiseUntypedParameters()`) the map gives the same value, and the
 *  call is lowered as a map; a list of points (`points`) binds whole
 *  there. Every other list binds whole. `lists`: the positions of the
 *  call that receive a list, read from the static types of its arguments
 *  (`listPositions()`); a parameter at another position receives a scalar
 *  at this call (`pointwiseUntypedParameters()`). */
export function listMapsAt(
  sig: Type,
  literal: Expression,
  broadcast: ((i: number) => boolean) | undefined
): (i: number, points: boolean, lists?: ReadonlySet<number>) => boolean {
  if (broadcast !== undefined) return broadcast;
  const pointwise = pointwiseUntypedParameters(literal, sig);
  // A list of points binds whole there: the map is over a flat list only.
  return (i, points, lists) =>
    !points &&
    (pointwise[i] === true ||
      (lists !== undefined &&
        pointwiseUntypedParameters(literal, sig, lists)[i] === true));
}

/** Whether the parameter `i` of the user function `literal` that the call
 *  `e` names is declared `broadcastable<T>` (in the signature that
 *  `signatureTypes()` reads). The interpreter maps the call over a list
 *  there, one call per element, after it checks that the lists of all
 *  such parameters have one length: the element `k` of the value of the
 *  call is the call with the element `k` of each list (`elementPlan()` of
 *  `lower-calculus.ts`; CE-3038). A parameter of no stated type whose uses
 *  are pointwise (`listMapsAt()`) is not one: its list can be read only in
 *  a branch, where the interpreter compares no length. */
export function callMapsAt(e: Fn, literal: Fn): (i: number) => boolean {
  const slots = broadcastableParamSlots(
    bindingSignature(e) ?? literal.type.type
  );
  return (i) => slots?.at(i).declared === true;
}

/** The positions of the arguments `ops` of a call whose static type is a
 *  list type (`listMapsAt()`), when the static type of every other one
 *  cannot hold a list; otherwise `undefined`. */
function listPositions(
  ops: readonly Expression[]
): ReadonlySet<number> | undefined {
  const lists = new Set<number>();
  for (const [j, op] of ops.entries()) {
    const t = op.type.type;
    if (isSubtype(t, 'list')) lists.add(j);
    else if (!cannotHoldAList(t)) return undefined;
  }
  return lists;
}

/** Whether a value of the static type `s` holds, at some position, a value of
 *  a nominal type where the type `r` declares a type that is not nominal and
 *  does not admit every value (`value`): the interpreter's check of a result
 *  refuses such a value (`taggedValueConforms()`). With
 *  `type XS = tuple<x: real, s: string>`: `XS` at `tuple<x: real, s: string>`
 *  or at `tuple<x: real, s: string> | nothing`, and `tuple<XS, real>` at
 *  `tuple<tuple<x: real, s: string>, real>`. A position whose two types are
 *  not of one kind (a tuple and a list) is left to the other checks of the
 *  result, and so is a nominal type at a nominal type. An alias is read
 *  through its definition, to a fixed depth (an alias can name itself). */
function nominalMisfit(s: Type, r: Type, depth = 0): boolean {
  if (depth > 16) return false;
  const next = (a: Type, b: Type) => nominalMisfit(a, b, depth + 1);
  s = resolveTypeAlias(s);
  r = resolveTypeAlias(r);
  if (typeof s === 'object' && s.kind === 'union')
    return s.types.some((m) => next(m, r));
  if (
    typeof s === 'object' &&
    s.kind === 'reference' &&
    !s.alias &&
    s.def !== undefined
  ) {
    if (typeof r === 'object' && r.kind === 'union')
      return r.types.every((m) => next(s, m));
    return (
      !(typeof r === 'object' && r.kind === 'reference') &&
      !isSubtype(s, r) &&
      !isSubtype('value', r)
    );
  }
  if (typeof s !== 'object') return false;
  // The members of `r` of the kind of `s`: a value that another member
  // admits is not a misfit.
  const members = typeof r === 'object' && r.kind === 'union' ? r.types : [r];
  if (members.some((m) => isSubtype(s, m))) return false;
  const sameKind = members.filter(
    (m) =>
      typeof m === 'object' &&
      m.kind === s.kind &&
      (s.kind !== 'tuple' ||
        (m.kind === 'tuple' && m.elements.length === s.elements.length))
  );
  return (
    sameKind.length > 0 &&
    sameKind.every((m) => {
      if (s.kind === 'tuple' && typeof m === 'object' && m.kind === 'tuple')
        return s.elements.some((x, i) => next(x.type, m.elements[i].type));
      if (
        (s.kind === 'list' || s.kind === 'set') &&
        typeof m === 'object' &&
        (m.kind === 'list' || m.kind === 'set')
      )
        return next(s.elements, m.elements);
      return false;
    })
  );
}

/** Whether a call of a user function of the signature `sig` over a list of
 *  points at the parameter `i` is lowered as a map, one point per call: a
 *  parameter declared `broadcastable<T>` where `T` holds a point (a point
 *  type, `unknown`, `any`, or a union with a tuple arm, `number | tuple`),
 *  which the interpreter maps over a list of points, one rank, and binds
 *  each point whole (section 2b of
 *  `docs/plans/2026-11-28-parameter-binding-model.md`; CE-2239). */
function pointsMapAt(sig: Type): (i: number) => boolean {
  const declared = broadcastableParamSlots(sig);
  if (declared === undefined) return () => false;
  const holdsPoint = (t: Type): boolean =>
    isPointParameterType(t) ||
    t === 'unknown' ||
    t === 'any' ||
    isSubtype('tuple', t) ||
    (typeof t === 'object' && t.kind === 'union' && t.types.some(holdsPoint));
  return (i) => {
    const slot = declared.at(i);
    return (
      slot.declared === true &&
      slot.elements !== undefined &&
      holdsPoint(slot.elements)
    );
  };
}

/** A capture passed with a call (`Lowering.closures`), after the arguments:
 *  `owner` is the position of the function value that reads it, or `-1`
 *  for a capture of the function that is called. */
type Passed = Capture & { readonly owner: number };

/** The captures that a call of the arguments `args` passes: those of the
 *  function called (`captures`), then those of each function value among
 *  the arguments, and of each function value among these captures. */
function passedCaptures(
  closures: ReadonlyMap<V, readonly Capture[]>,
  captures: readonly Capture[] | undefined,
  args: readonly V[]
): Passed[] {
  const out: Passed[] = (captures ?? []).map((c) => ({ ...c, owner: -1 }));
  const add = (v: V, owner: number) =>
    closures.get(v)?.forEach((c) => out.push({ ...c, owner }));
  args.forEach(add);
  // `out` grows while it is read.
  for (let j = 0; j < out.length; j++) add(out[j].v, args.length + j);
  return out;
}

/** The signature `sig` with one more parameter for each capture of
 *  `passed`: a parameter of no stated type, which takes the type of its
 *  argument, and over which no call maps. */
function withCaptures(
  sig: ReturnType<typeof signatureTypes>,
  passed: readonly Passed[]
): ReturnType<typeof signatureTypes> {
  if (passed.length === 0) return sig;
  const n = sig.names.length;
  const all = <T>(x: T) => passed.map(() => x);
  return {
    ...sig,
    names: [...sig.names, ...passed.map((c) => c.name)],
    declaredTypes: [...sig.declaredTypes, ...all<Type>('unknown')],
    untypedAt: [...sig.untypedAt, ...all(true)],
    statedAt: [...sig.statedAt, ...all(false)],
    mapsAt: (i, points, lists) => i < n && sig.mapsAt(i, points, lists),
    pointsAt: (i) => i < n && sig.pointsAt(i),
    params: [
      ...sig.params,
      ...passed.map(() => ({
        lane: 'real' as const,
        shape: [],
        point: 'unknown' as const,
        open: true,
        record: true as const,
        any: false,
        union: undefined,
        asAny: false,
        listType: undefined,
        dictionary: false,
        callable: false,
        structural: undefined,
        color: false,
        capture: true,
      })),
    ],
  };
}

type ParameterShape = Pick<
  UserFunction['params'][number],
  'lane' | 'shape' | 'tuple' | 'type'
>;

/** A run-time length belongs to the argument. Keep the field types of
 *  a record parameter when giving it that length. */
export function parameterType(p: ParameterShape, actual: IRType): IRType {
  const shape = p.shape.map((m) => (m === 'run-time' ? actual.shape[0] : m));
  if (p.type === undefined) return { lane: p.lane, shape } as IRType;
  return p.shape.length > 0 ? withShape(p.type, shape) : p.type;
}

/** A user function: the IR function, its parameter types and its result
 *  type (absent while its body is lowered, when it is not declared). The
 *  inputs of the compilation that its body reads are parameters after
 *  `params` (`capture()`), in the order of their first read; `called` when
 *  a call of it was made in another body while its body is lowered;
 *  `self`, the arguments of each call of it in its own body, which take the
 *  inputs when the body is lowered. */
type UserFunction = {
  key: object;
  params: {
    lane: Lane;
    shape: readonly (number | 'run-time')[];
    /** The axis of the tuple mark: a point (0) or a list of points (1). */
    tuple?: 0 | 1;
    /** The name of a list parameter of a run-time length that took the
     *  stated length of its first argument, or of a parameter that took
     *  the point of its first argument. */
    taken?: string;
    /** Of the lane `rows`: the lane of the elements. */
    element?: 'integer' | 'real';
    /** Uniform width from a matrix declaration (true) or from an argument
     *  with ('proved') or without ('uniform') a proof of a first row. */
    width?: boolean | 'proved' | 'uniform';
    /** The type held by the parameter, including the fields of a
     *  record or the alias of a recursive tree. */
    type?: IRType;
  }[];
  /** The `Listed` of the argument of the first call at each parameter
   *  (CE-1652, step 5). */
  paramsListed: Listed[];
  precision: Binding['precision'][];
  numericLiterals: Binding['numericLiteral'][];
  /** At each parameter that holds a proven real (`realAt()`), its value
   *  in `Lowering.realParams` (CE-2104). */
  real: (V | undefined)[];
  /** An unsettled record result prevents a
   *  recursive call (`checkCycle()`). */
  record: boolean;
  /** The declared result is `nothing` (CE-1652, step 5): a recursive call
   *  is read only where a call of such a function is (`nothingPlace()`). */
  nothing: boolean;
  /** The caller discards a result that can be a loop or a value. */
  effectsOnly: boolean;
  /** The number of parameters of `ir` for `params` (with the lengths). */
  own: number;
  result?: IRType;
  /** The result is a list or a tuple (declared, or a list of elements of no
   *  stated type, `openList()`): its type is the body's. */
  list: boolean;
  /** The interpreter maps a call over a list at a parameter
   *  (`listMapsAt()`). */
  mapsAt: (i: number, points: boolean, lists?: ReadonlySet<number>) => boolean;
  ir: IRFunction;
  inputs: Type[];
  /** The index in the parameters of `ir` of each of `inputs`: an input of
   *  a run-time length has the parameter of its length before it
   *  (`capture()`). */
  inputAt: number[];
  /** The binding that the body reads for each of `inputs`: the
   *  definition of the occurrence, or none for a `vars` name. */
  defs: (BoxedValueDefinition | undefined)[];
  /** Each input of `inputs` that a parameter of the same name hides, by
   *  its name: a call in the body of a function that reads the input
   *  passes it (`free()` of `lower.ts`, CE-1502). */
  hidden: Map<string, V>;
  called: boolean;
  self: V[][];
  /** The first call of the function made while its body is lowered, when
   *  it has no declared result: the call assumed a real scalar. */
  guess?: Fn;
  /** The declared list or tuple result (`signatureTypes()`, `list`), of a
   *  stated or a run-time length, and the axis of its tuple mark: a call
   *  made while the body is lowered (a recursive call) has that type. */
  declared?: {
    lane: Lane;
    shape: readonly (number | 'run-time')[];
    tuple?: 0 | 1;
    variant?: IRType['variant'];
  };
  /** The first call that took `declared` while the body is lowered. */
  assumed?: Fn;
  /** The `Listed` of the value of the body, once it is lowered. */
  listed?: Listed;
  /** The calls made while the body is lowered (recursive calls), and
   *  whether every reader of each reads a list of NaN as an absent list
   *  (`call()`). */
  recursive: [call: Fn, nanForAbsent: () => boolean][];
  /** The variables of the engine that the root function literal assigns
   *  and that the body writes, itself or through its calls
   *  (`Lowering.stateOf()`, CE-1776): the IR function returns the record
   *  of the value of the body and of the value of each after the body,
   *  which a call reads (`call()`). */
  writes: readonly string[];
  /** The value of the body, before it is put in that record. */
  value?: V;
};

/** The effect of a call of a function being lowered, shared by the
 *  lowerings of one `lowerWide()`: `may-fail` when `optimistic`, else
 *  `effectful`. `assumed`: a lowering gave a call `may-fail` this way;
 *  `refuted`: the final effect of such a function is `effectful`
 *  (`checkAssumed()`). */
export type EffectAssumption = {
  optimistic: boolean;
  assumed: boolean;
  refuted: boolean;
};

export function functionLowering(
  cx: Lowering,
  lists: ReturnType<typeof listLowering>,
  records: {
    declared(e: Expression, payload: Expression, v: V, d: DeclaredRecord): V;
    listRecord(e: Expression, values: V[]): V;
    forwardWidths(from: V, to: V): void;
    copying<T>(op: Expression, f: () => T): T;
  },
  objectList: (x: Expression, d: Type) => V,
  /** The effect of a call of a function being lowered (`effect()`). */
  assumption: EffectAssumption = {
    optimistic: false,
    assumed: false,
    refuted: false,
  },
  /** What an earlier lowering found about list results (`SettleResult`). */
  settledResults: SettledResults = new Map()
) {
  const { b, type } = cx;
  /** The IR functions of each binding, one per lane key (`laneKey()`). */
  const functions = new Map<object, Map<string, UserFunction>>();
  const signatures = new Map<object, ReturnType<typeof signatureTypes>>();
  /** The bindings whose signature `answeredCallType` computes. */
  const answering = new Set<object>();
  // A call still produces its own length value. Only result checking
  // follows these equalities, keyed by fresh values of this lowering.
  const forwardedLengths = new Map<V, V>();
  // A local can have a wider inferred type than the call that supplied it.
  const recordResults = new Map<V, Type>();
  const lengthSource = (v: V) => forwardedLengths.get(v) ?? v;
  let count = 0;
  /** A parameter of no stated type, or of type `number`, that takes the
   *  complex lane of the scalar argument `v`; with any other argument the
   *  parameter is a real (an integer is widened). */
  const complexAt = (
    p: ReturnType<typeof signatureTypes>['params'][number],
    v: V | undefined
  ) =>
    // Only in `mode: 'complex'`: the strict mode declines a complex value
    // at a parameter of no stated type (a `LaneMismatch`).
    cx.can.complex &&
    'open' in p &&
    p.open &&
    v !== undefined &&
    type(v).shape.length === 0 &&
    type(v).lane === 'complex';
  /** A list parameter of integers (not of tuples) that takes the real lane
   *  of the list of reals `v`, which the interpreter binds whole with no
   *  check of its elements (CE-1483). */
  const realListAt = (
    p: ReturnType<typeof signatureTypes>['params'][number],
    v: V | undefined
  ) =>
    'whole' in p &&
    p.whole &&
    v !== undefined &&
    !cx.tuples.has(v) &&
    type(v).shape.length === 1 &&
    type(v).lane === 'real';
  /** A matrix parameter proves both uniform width and a positive row
   *  count. A list of lists can supply these facts at a particular call.
   *  The empty list has rank one, even if a build fixes the row width. */
  const provesMatrix = (v: V): boolean => {
    const t = type(v);
    if (t.lane === 'rows') {
      const count = cx.rowCounts.get(v);
      return (
        cx.rowWidths.has(v) &&
        (cx.matrixValues.has(v) || (count !== undefined && cx.positive(count)))
      );
    }
    if (t.shape.length !== 2 || cx.tuples.has(v)) return false;
    const n = t.shape[0];
    return typeof n === 'number' ? n > 0 : cx.positive(n.v);
  };
  const openMatrixAt = (sig: ReturnType<typeof signatureTypes>, v: V) => {
    if (!sig.acyclic()) return undefined;
    if (provesMatrix(v)) return 'proved' as const;
    return cx.rowWidths.has(v) ? ('uniform' as const) : undefined;
  };
  const matrixAt = (
    p: ReturnType<typeof signatureTypes>['params'][number],
    v: V | undefined
  ) =>
    'specializeRows' in p &&
    p.specializeRows &&
    v !== undefined &&
    provesMatrix(v);
  /** A scalar number `v` (of the expression `op`) whose static type proves
   *  `real` (`cx.staticType()`; CE-2104), the argument of the parameter
   *  `param`, which holds a real by this proof. */
  const provesReal = (v: V | undefined, op: Expression | undefined, param: V) =>
    v !== undefined &&
    op !== undefined &&
    type(v).shape.length === 0 &&
    (type(v).lane === 'real' || type(v).lane === 'integer') &&
    !cx.tuples.has(v) &&
    isSubtype(cx.staticType(op, param), 'real');
  /** On JavaScript, a parameter of no stated type whose argument `v` (of
   *  the expression `op`) proves `real` (`provesReal()`): the parameter
   *  holds a real (`Lowering.realParams`) in the function lowered for this
   *  call, until a later call proves less (`call()`; CE-2104). `param` is
   *  the value of the parameter. */
  const realAt = (
    p: ReturnType<typeof signatureTypes>['params'][number],
    v: V | undefined,
    op: Expression | undefined,
    param: V
  ) =>
    cx.can.fullRuntime &&
    'open' in p &&
    p.open &&
    !('any' in p && p.any) &&
    provesReal(v, op, param);
  /** The proven static types of `t` and of its fields, at any depth
   *  (`IRType.proven`): a part of the lane key, so that a function lowered
   *  where a type was proven is not called where it is not (CE-1923). */
  const provenKey = (t: FieldType): string => {
    const own =
      t.proven === undefined ? '' : `:${engineTypeToString(t.proven)}`;
    const fields = (t.fields ?? []).map(provenKey);
    return fields.some((f) => f !== '') ? `${own}<${fields.join(',')}>` : own;
  };
  // Both the specialization key and the parameter binding must see the
  // same proof. A mapped call has scalar arguments but still has the
  // source expressions of the outer call. Consult the original list only
  // for the positions that mapOver() actually replaced.
  const heldArgument = (
    sig: ReturnType<typeof signatureTypes>,
    i: number,
    args: V[] | undefined,
    ops: readonly Expression[],
    name: string
  ): IRType | undefined => {
    const p = sig.params[i];
    const v = args?.[i];
    const op = ops[i];
    // P1: a read such as v[2] can infer tuple<unknown, integer>.
    // The argument supplies the complete layout, including unused fields.
    if (cx.can.fullRuntime && v !== undefined) {
      const t = type(v);
      if (sig.untypedAt[i] && isRecord(t) && t.head !== 'List') return t;
      // A fixed matrix binds whole. Its lane and both dimensions enter
      // the function key, so a later call can have a different size.
      if (
        (sig.untypedAt[i] ||
          sig.declaredTypes[i] === 'any' ||
          sig.declaredTypes[i] === 'collection') &&
        t.shape.length === 2 &&
        (t.lane === 'integer' || t.lane === 'real') &&
        t.shape.every((n) => typeof n === 'number') &&
        !cx.tuples.has(v) &&
        !sig.mapsAt(i, false, listPositions(ops))
      )
        return t;
    }
    const h = held(p, v, op, name && `${name}#${i}`);
    if (
      h !== undefined ||
      !cx.can.fullRuntime ||
      (!sig.untypedAt[i] && !untypedElements(sig.declaredTypes[i])) ||
      !('point' in p) ||
      p.point === undefined ||
      v === undefined ||
      (type(v).lane !== 'integer' && type(v).lane !== 'real')
    )
      return h;
    const source = mapping && mapping.given === args ? mapping.args[i] : v;
    const t = type(source);
    if (t.shape.length !== 1) return undefined;
    const proof = cx.heldParams.has(source) ? t.proven : op?.type.type;
    // A gather or a returned list local proves only the container.
    // Do not infer the type of a cell from its machine representation.
    if (
      (isUntyped(proof ?? 'unknown') ||
        (typeof proof === 'object' &&
          proof.kind === 'list' &&
          !isSubtype(proof, 'list<number>'))) &&
      source === v &&
      sig.untypedAt[i] &&
      cx.listValues.has(v) &&
      sig.acyclic() &&
      !cx.tuples.has(v) &&
      !sig.mapsAt(i, false, listPositions(ops))
    )
      return { ...t, proven: { kind: 'list', elements: 'unknown' } };
    if (typeof proof !== 'object') return undefined;
    // A whole numeric list keeps its lane and its actual static proof.
    // For example, a remainder modulo 2 on the integer lane can have
    // type list<nan | real>. That type does not prove a mapped integer.
    if (
      source === v &&
      !cx.tuples.has(v) &&
      proof.kind === 'list' &&
      // At a bare list parameter keep a proven integer lane for SetFrom
      // and searches such as Count(xs, s).
      (sig.untypedAt[i]
        ? isSubtype(proof, 'list<number>')
        : t.lane === 'integer' && isSubtype(proof, 'list<integer>')) &&
      !sig.mapsAt(i, false, listPositions(ops))
    )
      return { ...t, proven: proof };
    if (!sig.untypedAt[i] || t.lane !== 'integer') return undefined;
    if (cx.tuples.has(source))
      return cx.tuples.get(source) === 0 &&
        proof.kind === 'tuple' &&
        proof.elements.length === t.shape[0] &&
        proof.elements.every((x) => isSubtype(x.type, 'integer'))
        ? { ...t, proven: proof }
        : undefined;
    if (!isSubtype(proof, 'list<integer>')) return undefined;
    // Use the same scalar specialization before and inside the map,
    // independent of the source length.
    return source !== v || sig.mapsAt(i, false, listPositions(ops))
      ? { lane: 'integer', shape: [] }
      : { ...t, proven: proof };
  };
  /** The lanes of the open parameters at a call of the arguments `args`:
   *  one IR function per key, so that a call with a real and a call with a
   *  complex argument each call a function of the lane of its argument,
   *  and so do a call with a list of reals and a call with a list of
   *  integers at a list parameter of integers. `listedAt`: the `Listed` of
   *  an argument, as `define()` reads it (`call()`). `realCells`: a list
   *  of lists of integers of fixed lengths has the key of rows of reals. */
  const laneKey = (
    sig: ReturnType<typeof signatureTypes>,
    args: V[] | undefined,
    ops: readonly Expression[],
    name: string,
    listedAt: (v: V) => Listed,
    realCells = false
  ) =>
    (sig.effectsOnly ? '!' : sig.optionalOutput ? '?' : '') +
    sig.params
      .map((p, i) => {
        // A parameter that holds the type of its argument: one function
        // per type, a record by its nominal type and each field.
        const h = heldArgument(sig, i, args, ops, name);
        // A list of records or sums by element type and stated length.
        // A possibly absent selection cannot reuse a narrowing of a present one.
        if (h !== undefined) {
          const key =
            (h.variant || h.lane === 'record' || h.lane === 'sum') &&
            h.shape.length > 0
              ? `${typeToString(withShape(h, []))}[${typeof h.shape[0] === 'number' ? h.shape[0] : ''}]`
              : typeToString(h);
          return `{${key}${provenKey(h)}${h.mayMiss ? '?' : ''}}`;
        }
        // A point, or a flat list that binds whole, at a parameter that
        // takes the shape of its argument (`define()`): one function per
        // shape, beside the one of a scalar (CE-1652, step 4b).
        const v = args?.[i];
        const s = v === undefined ? undefined : type(v);
        if (matrixAt(p, v)) return 'm';
        // The rows lane alone does not distinguish integer and real cells:
        // the lane of the cells follows the key of the other rules. At a
        // parameter declared `list` or `collection` (`heldArgument()` keys a
        // fixed matrix at an untyped one), a list of lists of fixed lengths
        // has the same key as rows of its lane, so a call with the value of
        // an earlier call calls the same function.
        const cells =
          v === undefined || !openRows(sig, i)
            ? ''
            : s?.lane === 'rows'
              ? `:${cx.rowsElements.get(v)}${openMatrixAt(sig, v) ?? ''}`
              : s?.shape.length === 2 &&
                  (s.lane === 'integer' || s.lane === 'real') &&
                  !cx.tuples.has(v)
                ? `:${realCells ? 'real' : s.lane}`
                : '';
        const whole =
          v !== undefined &&
          !cx.tuples.has(v) &&
          !sig.mapsAt(
            i,
            false,
            ops === undefined ? undefined : listPositions(ops)
          );
        const point =
          'point' in p &&
          p.point !== undefined &&
          s?.shape.length === 1 &&
          (cx.tuples.get(v!) === 0 || whole)
            ? `${cx.tuples.get(v!) === 0 ? 'p' : 'w'}${String(s.shape[0])}${s.lane === 'string' ? 's' : ''}`
            : '';
        // A declared list binds points whole. Their width and numeric lane
        // determine the types of the components in the function body.
        const points =
          cx.can.fullRuntime &&
          'listType' in p &&
          p.listType !== undefined &&
          'point' in p &&
          p.point !== undefined &&
          s?.shape.length === 2 &&
          cx.tuples.get(v!) === 1
            ? `[${s.lane}:${s.shape[1]}]`
            : '';
        // A list or a tuple, in a lowering that tracks the `Listed` of its
        // values: one function per `Listed` of the argument, so that a call
        // with a `List` literal and a call with a lazy collection each call
        // a function of their own (`define()`, `call()`; CE-1967). A
        // recursive call with a list that the code does not know as a
        // literal (`rest(xs)`) lowers a second function, of that `Listed`.
        const listed =
          cx.trackListed && p.shape.length > 0 && v !== undefined
            ? `:${JSON.stringify(listedAt(v))}`
            : '';
        return (
          (complexAt(p, args?.[i])
            ? 'c'
            : realListAt(p, args?.[i])
              ? 'l'
              : 'r') +
          point +
          points +
          listed +
          cells
        );
      })
      .join('');
  /**
   * Choose the argument type to retain when specializing a parameter.
   * Preserve details the body can observe, such as record fields, colour
   * space, a proven numeric lane or a known string. A constant string
   * specializes the function per value. For a union parameter also verify
   * that the argument belongs to the declared union.
   */
  const held = (
    p: ReturnType<typeof signatureTypes>['params'][number],
    v: V | undefined,
    op?: Expression,
    place?: string
  ): IRType | undefined => {
    // A copy of a `mixed` opaque field at a parameter that the constructor
    // function of a declared record only copies (`copyOnlyParameters()`):
    // the parameter holds it as it is (CE-1949).
    // Its static type, the declared union of the field, must prove the
    // parameter's: a `real | nothing` field at `string | nothing` is an
    // error in the interpreter.
    if (
      v !== undefined &&
      type(v).opaque === 'mixed' &&
      'union' in p &&
      p.union !== undefined
    )
      return op !== undefined &&
        !isUntyped(op.type.type) &&
        isSubtype(op.type.type, p.union)
        ? type(v)
        : undefined;
    const h = heldOf(p, v, op, place);
    // A parameter of a union type (CE-1949) holds a scalar whose static
    // type proves the union, as the interpreter checks the argument: the
    // value of `sqrt(t - 5)` at `real | nothing` is not a real there.
    if (h === undefined || !('union' in p) || p.union === undefined) return h;
    // Or whose lane proves it: a string, `Nothing`, a colour or a boolean
    // is of its lane, and `heldOf()` holds a number only where its static
    // type proves the lane (a field of a dictionary literal, `opts[k]`).
    // A flat list of numbers (`list<real> | nothing`): its proven static
    // type (`IRType.proven`) proves the union.
    // Computed only where it is read: `argType()` can rely on a real
    // parameter (`Lowering.revokeReal()`).
    const union = p.union;
    const proves = () => op !== undefined && staticProves(op, union);
    // A record, a list of records or an array (`real | dictionary`,
    // CE-2544): the static type of the argument proves the union.
    if (h.lane === 'record' || h.lane === 'array')
      return proves() ? h : undefined;
    if (h.shape.length === 1)
      return h.proven !== undefined && isSubtype(h.proven, p.union)
        ? h
        : undefined;
    return h.shape.length === 0 &&
      ((op !== undefined &&
        SCALAR_LANE_TYPES[h.lane] !== undefined &&
        isSubtype(SCALAR_LANE_TYPES[h.lane]!, p.union)) ||
        proves())
      ? h
      : undefined;
  };
  const heldOf = (
    p: ReturnType<typeof signatureTypes>['params'][number],
    v: V | undefined,
    op?: Expression,
    place?: string
  ): IRType | undefined => {
    if (v === undefined) return undefined;
    const t = type(v);
    if ('objectKey' in p && p.objectKey !== undefined) {
      if (p.lane === 'boxedList') {
        if (
          t.lane !== 'boxedList' ||
          !objectReference(t.proven) ||
          recordKey(t.proven) !== p.objectKey
        )
          decline(op ?? cx.root, 'an object list of a different type');
        return t;
      }
      if (t.object?.key !== p.objectKey)
        decline(op ?? cx.root, 'a local object of a different type');
      return t;
    }
    if (
      cx.can.fullRuntime &&
      'structural' in p &&
      p.structural &&
      isRecord(t)
    ) {
      // Keep the actual field order in the specialization key. A matching
      // declaration alone cannot establish the type of the argument.
      const target = p.structural;
      const layout =
        target.kind === 'tuple'
          ? t.names === undefined && t.head !== 'List'
          : t.head === 'Dictionary';
      const result = recordResults.get(v);
      return layout &&
        t.nominal === undefined &&
        ((op && staticProves(op, target)) ||
          (result !== undefined && isSubtype(result, target)))
        ? t
        : undefined;
    }
    // A colour, at a parameter declared `color` or of no stated type or
    // `any`: the type of the argument, its space included, so one function
    // per space (and one for a `mixed` colour; CE-1952). Another argument
    // at a parameter declared `color` declines.
    const color =
      t.lane === 'color' && t.shape.length === 0 && !cx.tuples.has(v);
    if ('color' in p && p.color) {
      if (!color)
        decline(
          op ?? cx.root,
          `an argument of type \`${typeToString(t)}\` for a parameter of type \`color\``,
          typeMismatch('color', typeToString(t, cx.tuples.get(v) ?? -1))
        );
      return colorType(t);
    }
    if (color && 'record' in p && p.record === true) return colorType(t);
    // A parameter of an array type takes an array of its cells only; one of
    // no stated type or of type `any` takes any array (`lower-arrays.ts`).
    if ('array' in p && p.array !== undefined) {
      const cells = arrayCells(p.array);
      if (typeof cells === 'string') decline(op ?? cx.root, cells);
      if (t.lane !== 'array' || !sameArrayCells(t.array, cells))
        decline(
          op ?? cx.root,
          `an argument of type \`${typeToString(t)}\` for a parameter of type \`${engineTypeToString(p.array)}\``,
          typeMismatch(
            engineTypeToString(p.array),
            typeToString(t, cx.tuples.get(v) ?? -1)
          )
        );
      return t;
    }
    // A parameter of a dictionary type takes the record of a dictionary
    // literal (CE-1911), which the code reads by its keys; another record
    // declines.
    if ('dictionary' in p && p.dictionary) {
      if (!isRecord(t) || t.head !== 'Dictionary')
        decline(
          op ?? cx.root,
          `an argument of type \`${typeToString(t)}\` for a parameter of a dictionary type (only a dictionary literal compiles there)`
        );
      return t;
    }
    if ('callable' in p && p.callable && t.engine === undefined)
      decline(
        op ?? cx.root,
        'an argument that is not a known function, for a parameter of a function type'
      );
    if (t.lane === 'array' || t.engine !== undefined)
      return 'record' in p && p.record === true ? t : undefined;
    // A sum (`IRType.arms`; CE-2563), at a parameter of no stated type, of
    // type `any` or of a union type: the parameter holds the value, which
    // the body moves or tests (`x is T`). One function per sum.
    // A type test in the body reads the evidence in `IRType.proven`,
    // so the function key includes it (`provenKey()`).
    if (t.variant && 'record' in p && p.record === true && !p.union) return t;
    if (t.lane === 'sum') {
      if (!cx.can.fullRuntime || !('record' in p) || p.record !== true)
        return undefined;
      // The static type of the argument is a type of its value at this
      // call, also when the argument is a name whose type the engine
      // narrowed on this path: the function lowered for it is called with
      // such a value only (the type is a part of the lane key).
      const { proven: _, ...sum } = t;
      const s = t.proven ?? op?.type.type;
      return s === undefined || isUntyped(s) ? sum : { ...sum, proven: s };
    }
    // A parameter of a list type that settles no IR type (`list`): a
    // record of no names or a list of records, whose lanes the type admits
    // and, where the argument has a static type, that type too (CE-1921).
    if ('listType' in p && p.listType !== undefined) {
      const s = op?.type.type;
      const list = p.listType;
      const item =
        typeof list === 'object' &&
        list.kind === 'list' &&
        list.dimensions === undefined
          ? list.elements
          : undefined;
      // The element must come from the same declaration. Equal field
      // names alone cannot prove a nominal type.
      const nominal =
        cx.can.fullRuntime &&
        t.shape.length === 1 &&
        !cx.tuples.has(v) &&
        typeof item === 'object' &&
        item.kind === 'reference' &&
        (tupleBody(item) !== undefined || isDeclaredRecordType(item)) &&
        t.nominal === recordKey(item);
      return t.lane === 'record' &&
        (nominal || listProves(t, cx.tuples.has(v), list)) &&
        (s === undefined || isUntyped(s) || isSubtype(s, list))
        ? t
        : undefined;
    }
    const text =
      cx.can.records &&
      t.lane === 'string' &&
      t.shape.length === 0 &&
      !cx.tuples.has(v);
    if (!('record' in p) || p.record === undefined) {
      // A parameter of type `string`.
      const known =
        text && p.lane === 'string' && p.shape.length === 0 && place
          ? cx.keepKnown(v, place)
          : undefined;
      return known === undefined
        ? undefined
        : { lane: 'string', shape: [], constant: known };
    }
    if (t.lane === 'record') {
      // A `Tuple` literal of numbers and points of numbers at a parameter
      // of type `any` (`((0, 0), (t, 1))`; CE-2044): the static type of the
      // argument, where it proves a tuple of that structure, decides `x is
      // T` (`IRType.proven`). The IR type alone does not say whether a
      // `Tuple` or a `List` literal made the record, nor that its numbers
      // are real. At a parameter of a union type, the type that proves the
      // union (`argType()`).
      const shape =
        cx.can.fullRuntime && 'any' in p && p.any ? pointsOf(t) : undefined;
      const s =
        op === undefined || shape === undefined
          ? undefined
          : argType(op, unionOf(p) ?? shape);
      return t.proven === undefined &&
        shape !== undefined &&
        s !== undefined &&
        !isUntyped(s) &&
        isSubtype(s, shape)
        ? { ...t, proven: s }
        : t;
    }
    // At an `any` parameter, preserve a proven list or point type so
    // `x is T` can distinguish values with the same numeric lane.
    const point =
      cx.tuples.get(v) === 0 && typeof t.shape[0] === 'number'
        ? t.shape[0]
        : undefined;
    if (
      cx.can.fullRuntime &&
      'any' in p &&
      p.any &&
      t.shape.length === 1 &&
      (t.lane === 'real' || t.lane === 'integer') &&
      (!cx.tuples.has(v) || point !== undefined)
    ) {
      const def = b.defs.get(v);
      const index =
        def?.op === 'field' ? b.constants.get(def.args[1]) : undefined;
      const record = def?.op === 'field' ? type(def.args[0]) : undefined;
      const numbers: TupleType | 'list<number>' =
        point === undefined
          ? 'list<number>'
          : {
              kind: 'tuple',
              elements: Array.from({ length: point }, () => ({
                type: 'number' as Type,
              })),
            };
      // At a parameter of a union type, the type that proves the union
      // (`argType()`).
      const s =
        op === undefined ? undefined : argType(op, unionOf(p) ?? numbers);
      // M - [0, 0, Y] in a wrapper can have type list<any^3> (CE-2756).
      // The static type proves a list and the flat numeric IR proves its
      // elements are numbers. Neither proves a narrower numeric subtype.
      const proven = cx.heldParams.has(v)
        ? t.proven
        : record?.head === 'Dictionary' && typeof index === 'number'
          ? record.fields?.[index]?.proven
          : s !== undefined && !isUntyped(s) && isSubtype(s, numbers)
            ? s
            : point === undefined &&
                unionOf(p) !== undefined &&
                typeof s === 'object' &&
                s.kind === 'list' &&
                isUntyped(s.elements)
              ? { kind: 'list' as const, elements: 'number' as const }
              : undefined;
      const { proven: _, ...plain } = t;
      return proven === undefined ? undefined : { ...plain, proven };
    }
    if (
      (!cx.can.fullRuntime && !text) ||
      p.record !== true ||
      t.shape.length > 0 ||
      cx.tuples.has(v)
    )
      return undefined;
    if (text) {
      const known = place ? cx.keepKnown(v, place) : undefined;
      return known === undefined
        ? { lane: 'string', shape: [] }
        : { lane: 'string', shape: [], constant: known };
    }
    if (t.lane === 'nothing') return { lane: t.lane, shape: [] };
    // A boolean at `any`: its lane, which proves its type, as a string's
    // does (CE-1969). So at a capture, whose body is typed with it.
    if (
      t.lane === 'boolean' &&
      (('any' in p && p.any) || ('capture' in p && p.capture))
    )
      return { lane: t.lane, shape: [] };
    // Preserve the proven numeric lane for type tests and for calls
    // requiring an integer. A dictionary read typed `any` can still get
    // its lane from the field's value in the literal.
    const read = b.defs.get(v);
    const dictionaryField =
      read?.op === 'field' && type(read.args[0]).head === 'Dictionary';
    // A field of a dictionary literal: its static type there must prove the
    // lane (`IRType.proven`), as the interpreter's value of `sqrt(t - 5)`
    // is not a real (CE-1924).
    const fieldIndex = dictionaryField
      ? b.constants.get(read!.args[1])
      : undefined;
    const fieldProven =
      typeof fieldIndex === 'number'
        ? type(read!.args[0]).fields?.[fieldIndex]?.proven
        : undefined;
    // At a parameter of no stated type, a proven integer (CE-2050): its
    // static type proves it, or `provenInteger()` does. The real
    // lane is the one that such a parameter has without it.
    if ('open' in p && p.open && !('any' in p && p.any))
      return t.lane === 'integer' &&
        ((op !== undefined && isSubtype(op.type.type, 'integer')) ||
          provenInteger(cx, v))
        ? { lane: t.lane, shape: [] }
        : undefined;
    return 'any' in p &&
      p.any &&
      (t.lane === 'real' || t.lane === 'integer') &&
      (cx.heldParams.has(v) ||
        (fieldProven !== undefined && isSubtype(fieldProven, t.lane)) ||
        (op !== undefined && staticProves(op, t.lane)))
      ? { lane: t.lane, shape: [] }
      : undefined;
  };
  /**
   * Try the argument's own static type first. Only rely on an
   * unannotated parameter holding a real when the proof needs it,
   * since `revokeReal()` can invalidate that assumption.
   */
  const argType = (op: Expression, target: Type | TypeString): Type => {
    const s = op.type.type;
    return !isUntyped(s) && isSubtype(s, target) ? s : cx.staticType(op);
  };
  /** The stated union type of the parameter `p`, if any. */
  const unionOf = (
    p: ReturnType<typeof signatureTypes>['params'][number]
  ): Type | undefined => ('union' in p ? p.union : undefined);
  /** Whether `argType()` of `op` proves `target`. */
  const staticProves = (op: Expression, target: Type | TypeString): boolean => {
    const s = argType(op, target);
    return !isUntyped(s) && isSubtype(s, target);
  };
  /** A call `e` of a function of the binding `key` (or of the function
   *  `fn` when it has none) while a function of it is being lowered: a
   *  recursive call. It declines when a function on the cycle of calls
   *  has a changing record parameter or an unsettled record result, or `args` hold
   *  a record: the type of a record on a cycle is a fixed point that the
   *  lowering does not compute (and a record that grows at each call
   *  would lower a new function at each). */
  const checkCycle = (
    e: Fn,
    on: UserFunction[],
    sig?: ReturnType<typeof signatureTypes>,
    args?: V[],
    operands: readonly Expression[] = e.ops
  ) => {
    if (on.length === 0) return;
    const stack = [...lowering];
    const from = Math.min(...on.map((f) => stack.indexOf(f)));
    const cycle = stack.slice(from);
    const incoming = sig?.params.map((_, i) =>
      heldArgument(sig, i, args, operands, '')
    );
    // A direct self-call can pass the very same dictionary parameter.
    // Check before specializing and again for calls via the pending name.
    // With scalar parameters there are no intervening length parameters.
    const unchanged = (i: number) =>
      cx.can.fullRuntime &&
      cycle.length === 1 &&
      cycle[0].params.every((p) => !p.shape.length) &&
      cycle[0].params[i]?.type?.head === 'Dictionary' &&
      args?.[i] !== undefined &&
      args[i] === cycle[0].ir.body.params[i];
    if (
      cycle.some((f) => f.record) ||
      cycle.some((f) =>
        f.params.some((p, i) => p.lane === 'record' && !unchanged(i))
      ) ||
      incoming?.some((t, i) => t?.lane === 'record' && !unchanged(i))
    )
      decline(
        e,
        `a recursive call of \`${e.operator}\`, on a cycle of calls with a record parameter or result (the type of a record on a cycle of calls is not computed)`
      );
    // A matrix that grows at each call would keep creating new functions.
    incoming?.forEach((t, i) => {
      if (
        t?.shape.length === 2 &&
        !on.some(
          (f) =>
            f.params[i]?.shape.length === 2 &&
            f.params[i].shape[0] === t.shape[0] &&
            f.params[i].shape[1] === t.shape[1]
        )
      )
        decline(
          e,
          `a recursive call of \`${e.operator}\` with a different matrix shape`
        );
    });
  };
  /** The functions being lowered, by the name of their head: a call of
   *  that name in the body is the recursive call (its node can be bound
   *  before the definition is). */
  const pending = new Map<string, UserFunction>();
  /** Every function being lowered, also a lane of a binding that another
   *  lane of it hides in `pending` (`laneKey()`). */
  const lowering = new Set<UserFunction>();
  let settled = new Map<string, Effect>();
  // The functions whose call took `may-fail` while they were lowered
  // (`effect()`).
  const assumed = new Set<string>();
  // The lowerings of a function begun (`cx.attempt()`).
  let begun = 0;
  // The innermost call of mapOver() (CE-1776).
  let mapping: { args: V[]; given: V[] } | undefined;
  const noResult = (call: Fn, declared?: Type): never =>
    decline(
      call,
      declared !== undefined && isScalarSum(declared)
        ? `a recursive call of \`${call.operator}\`, whose declared result type \`${engineTypeToString(declared)}\` does not settle the type of its value (declare one type, as (real) -> real or (real) -> boolean)`
        : `a recursive call of \`${call.operator}\`, which has no declared result type (declare it, as (real) -> real or (real) -> complex)`
    );

  /** A parameter `name` of the type `t` of the IR function `ir`. */
  const param = (ir: IRFunction, name: string, t: IRType, length = false) => {
    const v = b.newValue(t);
    ir.body.params.push(v);
    ir.paramNames.push(name);
    ir.lengthOf.push(length);
    return v;
  };

  /** One copy per set of parameters holding lists. */
  const retyped = new Map<Fn, Map<string, Fn | null>>();
  /** Whether a node of `body` has an operator whose definition has a host
   *  `compile` handler (`hasOwnLowering()`) that the lowering asks (not a
   *  control-flow head other than `Which`: `handled()` of `lower.ts`), by
   *  body. */
  const hostHandled = new WeakMap<Expression, boolean>();
  const hasHostHandler = (body: Expression): boolean => {
    const known = hostHandled.get(body);
    if (known !== undefined) return known;
    const seen = new Set<Expression>();
    const visit = (x: Expression): boolean => {
      if (seen.has(x)) return false;
      seen.add(x);
      if (isFunction(x)) {
        if (
          (!CONTROL_FLOW_HEADS.has(x.operator) ||
            OVERRIDABLE_CONTROL_FLOW_HEADS.has(x.operator)) &&
          hasOwnLowering(x.operator, x.operatorDefinition)
        )
          return true;
        return x.ops.some(visit);
      }
      return isDictionary(x) && x.values.some(visit);
    };
    const r = visit(body);
    hostHandled.set(body, r);
    return r;
  };
  /**
   * Rebox a declared union parameter as `any` so the body can use the
   * argument's specific type. For example, a scalar use of `k` in
   * `k * s.x` needs more information than `real | tuple<real, real>`.
   * `held()` checks the argument against the original union.
   *
   * Host compile handlers read the proven argument types through
   * `cx.handlerTypes`. An unannotated list parameter can need a copy
   * for that lookup alone and stays unannotated.
   *
   * Keep the original literal if no copy is needed or if reboxing
   * changes the canonical structure or the binding of a free name.
   */
  const asAny = (
    e: Fn,
    key: object,
    literal: Fn,
    sig: ReturnType<typeof signatureTypes>,
    params: UserFunction['params']
  ): Fn | undefined => {
    const at = sig.params.map((p) => 'asAny' in p && p.asAny === true);
    // Host handlers cache types by node. Calls that specialize different
    // parameters as lists need separate copies of the body.
    const handled = hasHostHandler(literal.ops[0]);
    if (!handled && !at.some((x) => x)) return undefined;
    const types = params.map((p, i): HandlerType | undefined => {
      if (!handled || !(at[i] || sig.untypedAt[i])) return undefined;
      // A scalar at a union: `held()` gave the lane that the argument
      // proves, and the function is lowered once per lane (`laneKey()`).
      if (p.shape.length === 0)
        return at[i] && p.type !== undefined && p.type.mayMiss !== true
          ? SCALAR_LANE_TYPES[p.type.lane]
          : undefined;
      if (p.shape.length !== 1 || p.tuple !== undefined) return undefined;
      if (p.type?.proven !== undefined)
        return isSubtype(p.type.proven, 'list<number>')
          ? 'list<number>'
          : undefined;
      // A parameter whose own static type proves the list (an inferred
      // `list<real>`) needs no copy: the handler sees that type.
      const own = literal.ops[i + 1];
      if (isSymbol(own) && isSubtype(own.type.type, 'list<number>'))
        return undefined;
      return !at[i] &&
        p.type === undefined &&
        (p.lane === 'real' || p.lane === 'integer' || p.lane === 'complex')
        ? 'list<number>'
        : undefined;
    });
    if (!at.some((x) => x) && types.every((t) => t === undefined))
      return undefined;
    return retype(
      e,
      key,
      literal,
      at.map((x) => (x ? 'any' : undefined)),
      types
    );
  };

  /** The function literal `literal`, boxed again with each parameter `i`
   *  where `at[i]` is a type declared of that type (`any` for `asAny()`).
   *  `types[i]`: the type that the argument proves for the parameter, which a
   *  host handler reads (`cx.handlerTypes`). `key`: the binding of the function
   *  that `e` calls, whose scope holds it; with none, the literal is written
   *  at `e` (`Apply`), and it is boxed in the scope that holds the literal.
   *  `undefined` when the copy is not the same program. */
  const retype = (
    e: Fn,
    key: object | undefined,
    literal: Fn,
    at: readonly (string | undefined)[],
    types: readonly (HandlerType | undefined)[]
  ): Fn | undefined => {
    // A copy for a call of a named function and one for `Apply` are boxed
    // in different scopes.
    const mask = JSON.stringify([key === undefined, at, types]);
    let copies = retyped.get(literal);
    if (!copies) retyped.set(literal, (copies = new Map()));
    const known = copies.get(mask);
    if (known !== undefined) return known ?? undefined;
    const ce = e.engine as unknown as IComputeEngine;
    // The scope that holds the function, from the scope of the walk; of a
    // literal written at `e`, the scope where it was boxed.
    const from =
      (key === undefined ? literal.localScope?.parent : undefined) ??
      cx.scopes.at(-1) ??
      ce.context?.lexicalScope;
    let scope = from;
    let found = key === undefined;
    for (
      let s: Scope | undefined = key === undefined ? undefined : from;
      s;
      s = s.parent ?? undefined
    ) {
      const binding = s.bindings.get(e.operator);
      if (binding === undefined) continue;
      if (
        ('value' in binding ? binding.value : binding.operator) ===
        (key as unknown)
      ) {
        scope = s;
        found = true;
      }
      break;
    }
    const outer = (name: string): object | undefined => {
      for (let s: Scope | undefined = scope; s; s = s.parent ?? undefined) {
        const binding = s.bindings.get(name);
        if (binding !== undefined)
          return 'value' in binding
            ? binding.value
            : (binding as { operator?: object }).operator;
      }
      return undefined;
    };
    // The definitions of the names that the literal binds: one of the
    // literal for one of its copy.
    const local = new Map<object, object>();
    const sameDefinition = (
      name: string,
      x: object | undefined,
      y: object | undefined
    ): boolean => {
      if (x === y) return true;
      if (x === undefined || y === undefined) return false;
      const free = outer(name);
      if (free === x || free === y) return false;
      const paired = local.get(x);
      if (paired === undefined) local.set(x, y);
      return paired === undefined || paired === y;
    };
    // What a free name or a free call head resolves to from its home scope
    // (`freeBinding()`): it has no definition of its own, and the copy is
    // boxed in another scope than the literal.
    const resolved = (x: Expression): object | undefined => {
      const d = freeBinding(x) as
        { value?: object; operator?: object } | undefined;
      return d?.value ?? d?.operator;
    };
    const own = (x: Expression): object | undefined =>
      x.valueDefinition ?? x.operatorDefinition;
    // Whether the name `name` of the node `x` of the literal and of the
    // node `y` of its copy read one definition. A name that was free when
    // the literal was boxed and has a definition since then is free in the
    // literal and bound in its copy: the two are compared by the definition
    // that each one reads.
    const sameName = (name: string, x: Expression, y: Expression): boolean =>
      (own(x) === undefined) !== (own(y) === undefined)
        ? (own(x) ?? resolved(x)) === (own(y) ?? resolved(y))
        : sameDefinition(name, x.valueDefinition, y.valueDefinition) &&
          sameDefinition(name, x.operatorDefinition, y.operatorDefinition) &&
          resolved(x) === resolved(y);
    const same = (x: Expression, y: Expression): boolean => {
      if (isSymbol(x))
        return isSymbol(y) && x.symbol === y.symbol && sameName(x.symbol, x, y);
      if (isFunction(x))
        return (
          isFunction(y) &&
          x.operator === y.operator &&
          x.nops === y.nops &&
          sameName(x.operator, x, y) &&
          x.ops.every((op, i) => same(op, y.ops[i]))
        );
      if (isDictionary(x))
        return (
          isDictionary(y) &&
          x.keys.length === y.keys.length &&
          x.keys.every((k, i) => k === y.keys[i]) &&
          x.values.every((v, i) => same(v, y.values[i]))
        );
      return x.isSame(y);
    };
    // The size of the literal as a tree, up to the limit plus one: a value
    // that shares its nodes has a text of exponential length (`size()` of
    // `lower.ts`), and such a literal is lowered as it is.
    const sizes = new Map<Expression, number>();
    const size = (x: Expression): number => {
      const parts = isFunction(x)
        ? x.ops
        : isDictionary(x)
          ? x.values
          : undefined;
      if (parts === undefined) return 1;
      let n = sizes.get(x);
      if (n !== undefined) return n;
      n = 1;
      for (const op of parts)
        n = Math.min(n + size(op), MAX_FOLD_EXPANDED_NODES + 1);
      sizes.set(x, n);
      return n;
    };
    let out: Fn | undefined;
    try {
      if (size(literal) > MAX_FOLD_EXPANDED_NODES) {
        copies.set(mask, null);
        return undefined;
      }
      const json = literal.json as unknown;
      if (!Array.isArray(json)) return undefined;
      const parts: unknown[] = json;
      const typed = (p: unknown, t: string): unknown =>
        Array.isArray(p) && p[0] === 'Optional'
          ? ['Optional', typed(p[1], t), ...p.slice(2)]
          : Array.isArray(p) && p[0] === 'Typed'
            ? ['Typed', p[1], `'${t}'`]
            : p;
      const again = ce.expr(
        [
          parts[0],
          parts[1],
          ...parts.slice(2).map((p, i) => {
            const t = at[i];
            return t === undefined ? p : typed(p, t);
          }),
        ] as Parameters<IComputeEngine['expr']>[0],
        { scope }
      );
      if (
        isFunction(again, 'Function') &&
        again.nops === literal.nops &&
        again.ops.slice(1).every((p, i) => {
          const q = literal.ops[i + 1];
          return at[i] !== undefined
            ? parameterName(p) === parameterName(q)
            : same(q, p);
        }) &&
        same(literal.ops[0], again.ops[0])
      ) {
        out = again as Fn;
        types.forEach((t, i) => {
          if (t === undefined) return;
          const p = again.ops[i + 1];
          const a = isFunction(p, 'Optional') ? p.ops[0] : p;
          // A parameter of no stated type is a name.
          const name = isFunction(a, 'Typed') ? a.ops[0] : a;
          if (!isSymbol(name)) return;
          const d = name.valueDefinition;
          if (d) cx.handlerTypes.set(d, t === 'list<number>' ? NUMBER_LIST : t);
        });
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'CancellationError')
        throw error;
      out = undefined;
    }
    // A handler can ask about a call before the walk enters the scope that
    // holds its function (`answeredCallType`): a later call tries again.
    if (out !== undefined || found) copies.set(mask, out ?? null);
    return out;
  };

  /** The signature of the copy `copy` (`asAny()`) of the function of `key`
   *  that `e` calls, whose result is the type of the answer of a host's
   *  handler for the copy, when it gives one (`answeredResult()`). */
  const signatureOfCopy = (
    e: Fn,
    key: object,
    copy: Fn
  ): ReturnType<typeof signatureTypes> => {
    let sig = signatures.get(copy);
    if (sig !== undefined) return sig;
    // A handler of the body that asks about a call of this function gets the
    // engine's type (`answeredCallType`).
    const outermost = !answering.has(key);
    answering.add(key);
    try {
      sig = signatureTypes(e, copy, cx.can, false, cx.handled, cx.handlerTypes);
    } finally {
      if (outermost) answering.delete(key);
    }
    signatures.set(copy, sig);
    return sig;
  };

  /** The IR function of the user function of `key`, lowered once. `args`:
   *  the arguments of the first call, whose stated lengths a list parameter
   *  of a run-time length takes (a target without run-time lengths). */
  const define = (
    e: Fn,
    key: object,
    written: Fn,
    sig: ReturnType<typeof signatureTypes>,
    args: V[] | undefined,
    nanForAbsent: () => boolean,
    declared?: DeclaredRecord,
    listedAt: (v: V) => Listed = (v) => listedOf(cx, v),
    // The captures passed after the arguments (`withCaptures()`), and the
    // expression of each argument and of each capture.
    passed: readonly Passed[] = [],
    operands: readonly Expression[] = e.ops
  ): UserFunction => {
    begun += 1;
    const { names } = sig;
    const declaredCount = names.length - passed.length;
    const params = sig.params.map((declared, i) => {
      // A record (or, at a parameter of no stated type or `any`, a string
      // or a colour): the parameter has the type of the argument, and the
      // function is lowered once per such type (`laneKey()`).
      const h = heldArgument(sig, i, args, operands, e.operator);
      if (
        h?.shape.length === 2 &&
        typeof h.shape[0] === 'number' &&
        typeof h.shape[1] === 'number'
      )
        return {
          lane: h.lane,
          shape: [h.shape[0], h.shape[1]],
          taken: names[i],
        };
      if (h === undefined && 'objectKey' in declared && declared.objectKey)
        decline(e, 'an object parameter without a local object argument');
      if (h === undefined && 'array' in declared && declared.array)
        decline(
          e,
          `the parameter \`${names[i]}\` of an array type, with no array`
        );
      // A flat list of numbers of a proven static type (CE-1923), bound
      // whole: a list parameter of its length, which holds that type. A
      // point of a proven static type (CE-1968): a point parameter.
      if (
        h?.proven !== undefined &&
        h.lane !== 'boxedList' &&
        h.lane !== 'record' &&
        // A sum holds its static type too (`heldOf()`): a scalar.
        h.lane !== 'sum'
      ) {
        const point = cx.tuples.get(args![i]) === 0;
        if (!point && sig.mapsAt(i, false, listPositions(operands)))
          return declared;
        const n = h.shape[0];
        return {
          lane: h.lane,
          shape: [typeof n === 'number' ? n : 'run-time'],
          type: h,
          taken: names[i],
          ...(point ? { tuple: 0 as const } : {}),
        } as UserFunction['params'][number];
      }
      if (h !== undefined) {
        // A parameter of a nominal tuple type takes a record of that type
        // only, or of a type that the static type of the argument proves
        // a subtype of it (R5).
        const nominal = (declared as { record?: true | TypeReference }).record;
        const s = operands[i]?.type.type;
        if (
          typeof nominal === 'object' &&
          h.nominal !== recordKey(nominal) &&
          !(
            typeof s === 'object' &&
            s.kind === 'reference' &&
            recordKey(s) === h.nominal &&
            isSubtype(s, nominal)
          )
        )
          decline(
            e.ops[i] ?? e,
            `an argument of \`${e.operator}\` for the parameter \`${names[i]}\` of type \`${nominal.name}\` that is ${h.nominal === undefined ? 'a record of no named type' : `a record of the type \`${keyName(h.nominal)}\``}`
          );
        // A list of records (README, "Records") at a parameter of no
        // stated type or of type `any`, which binds it whole: of its stated
        // length, or of a run-time length; `type` is the type of its
        // records.
        if (
          (h.variant || h.lane === 'record' || h.lane === 'sum') &&
          h.shape.length > 0
        ) {
          if (typeof nominal === 'object')
            decline(
              e.ops[i] ?? e,
              `a list of records given to the parameter \`${names[i]}\` of \`${e.operator}\`, of type \`${nominal.name}\``
            );
          const n = h.shape[0];
          return {
            lane: h.lane,
            shape: [typeof n === 'number' ? n : 'run-time'],
            type: withShape(h, []),
          } as UserFunction['params'][number];
        }
        return { lane: h.lane, shape: [], type: h };
      }
      if (matrixAt(declared, args?.[i]))
        return { ...declared, width: 'proved' as const };
      if (complexAt(declared, args?.[i]))
        return { ...declared, lane: 'complex' as const };
      // A list of reals at a list parameter of integers: on the real lane.
      const p = realListAt(declared, args?.[i])
        ? { ...declared, lane: 'real' as const }
        : declared;
      const n = args?.[i] === undefined ? undefined : type(args[i]).shape[0];
      if (
        !cx.can.runtimeLengths &&
        p.shape[0] === 'run-time' &&
        typeof n === 'number'
      )
        return { ...p, shape: [n, ...p.shape.slice(1)], taken: names[i] };
      if (!('point' in p) || p.point === undefined) return p;
      // The argument of the first call: a point of real or integer numbers,
      // or a scalar for a parameter of no stated type.
      const v = args?.[i];
      const t = v === undefined ? undefined : type(v);
      // A parameter of a union type whose argument proves no arm of it
      // (`sqrt(t - 5)`, of type `complex`, at `real | string`; a list in a
      // parameter of no stated type at `real | tuple<real, real>`, whose
      // static type proves nothing and whose held type `held()` refused):
      // the interpreter checks the value of the argument (CE-2544).
      const d = sig.declaredTypes[i];
      const broadcastable = typeof d === 'object' && d.kind === 'broadcastable';
      const unproven = () => {
        const u = 'union' in p ? p.union : undefined;
        const s = operands[i]?.type.type;
        // A union that the engine inferred types the body only (P1): the
        // interpreter does not check the argument.
        if (
          cx.can.fullRuntime &&
          u !== undefined &&
          sig.statedAt[i] &&
          v !== undefined &&
          s !== undefined
        )
          checkUnionArgument(operands[i], e.operator, names[i], s, u);
      };
      // `broadcastable<A | B>` has its own rule, below.
      if (!broadcastable) unproven();
      // A list of lists of two lengths not stated, bound whole (`rowsAt()`):
      // the parameter is of the lane `rows`, of the lane of the elements of
      // the argument of the first call.
      if (
        t?.lane === 'rows' &&
        (openRows(sig, i) || rowsAt(sig, i, operands[i]))
      ) {
        const element = cx.rowsElements.get(v!) ?? cx.rowsLaneOf(operands[i]);
        if (element !== undefined)
          return {
            lane: 'rows' as const,
            shape: [],
            element,
            // Match laneKey. Cycles keep general rows, and checkRows
            // checks the proof on each call to a specialized function.
            width: openRows(sig, i) ? openMatrixAt(sig, v!) : undefined,
          };
      }
      if (
        cx.tuples.get(v!) === 0 &&
        t?.shape.length === 1 &&
        typeof n === 'number' &&
        (t.lane === 'real' || t.lane === 'integer')
      )
        return { lane: p.lane, shape: [n], tuple: 0 as const, taken: names[i] };
      // A list of points, of a run-time length where the target has them.
      if (
        cx.tuples.get(v!) === 1 &&
        t?.shape.length === 2 &&
        (t.lane === 'real' || t.lane === 'integer')
      )
        return {
          lane:
            cx.can.fullRuntime && 'listType' in p && p.listType !== undefined
              ? t.lane
              : p.lane,
          shape: [
            cx.can.runtimeLengths || typeof t.shape[0] !== 'number'
              ? 'run-time'
              : t.shape[0],
            t.shape[1],
          ],
          tuple: 1 as const,
          taken: names[i],
        } as UserFunction['params'][number];
      // A flat list, bound whole when the interpreter does not map the call
      // over it (`listMapsAt()`): of its stated length, or, for numbers, of
      // a run-time length on a target that has them, as a parameter
      // declared `list<real>` (CE-1908).
      if (
        !sig.mapsAt(i, false, listPositions(operands)) &&
        !cx.tuples.has(v!) &&
        t?.shape.length === 1 &&
        (typeof n === 'number' ||
          (n !== undefined &&
            cx.can.runtimeLengths &&
            (t.lane !== 'string' || cx.can.records))) &&
        (t.lane === 'real' ||
          t.lane === 'integer' ||
          // A list of strings (JavaScript only; CE-1652, step 4b).
          (cx.can.records && t.lane === 'string'))
      )
        return {
          lane: t.lane === 'string' ? t.lane : p.lane,
          shape: [typeof n === 'number' ? n : 'run-time'] as (
            number | 'run-time'
          )[],
          taken: names[i],
        };
      // A parameter declared `broadcastable<A | B>` (`number | tuple`): a
      // real or integer scalar, or a flat list of them that the call maps
      // over, is of an arm of the union when the union holds the lane of
      // its numbers; the function is lowered for a scalar there, one
      // function per shape of argument (`laneKey()`; CE-2239).
      if (
        broadcastable &&
        typeof p.point === 'object' &&
        p.point.kind === 'union' &&
        t !== undefined &&
        !cx.tuples.has(v!) &&
        (t.shape.length === 0 ||
          (t.shape.length === 1 &&
            sig.mapsAt(i, false, listPositions(operands)))) &&
        (t.lane === 'real' || t.lane === 'integer') &&
        isSubtype(t.lane, p.point)
      )
        return p;
      if (broadcastable) unproven();
      if (p.point !== 'unknown')
        scalarOf(
          written,
          p.point,
          `the parameter \`${names[i]}\` of \`${e.operator}\``
        );
      return p;
    });
    const literal =
      asAny(
        e,
        key,
        written,
        passed.length === 0
          ? sig
          : { ...sig, params: sig.params.slice(0, declaredCount) },
        params.slice(0, declaredCount)
      ) ?? written;
    // The walk reached the nodes of the body as written; those of the copy
    // are nodes of the program too (CE-2734): a `List` literal of the copy
    // is held as written, as the literal of the same place in the body.
    if (literal !== written) cx.reachBody(literal.ops[0]);
    // A parameter of no stated type that binds a list or a point whole
    // (P1): the engine inferred the result with that parameter read as a
    // scalar, so the body decides the result, as with no stated result.
    // With `f := t ↦ (t, t^2)` and `L: list<real>`, `f(L)` is the list of
    // points of the body, not the point of the inferred signature.
    // Map over a collection parameter can infer only a collection
    // result. When a list binds whole, its lowered body settles the
    // representation for this specialization (CE-3026).
    const inferFromBody =
      sig.optionalOutput ||
      (sig.bodyDecidesResult &&
        params.slice(0, declaredCount).some((p, i) => {
          if (p.lane === 'rows' && sig.untypedAt[i]) return true;
          if (p.shape.length === 0) return false;
          if (sig.untypedAt[i]) return true;
          const d = sig.declaredTypes[i];
          return (
            cx.can.fullRuntime &&
            typeof d === 'object' &&
            d.kind === 'collection' &&
            typeof sig.r === 'object' &&
            sig.r.kind === 'collection' &&
            p.shape.length === 1 &&
            !('tuple' in p && p.tuple !== undefined)
          );
        }));
    // A handler that knows the type of the argument can answer otherwise for
    // the value of the body of the copy than for the body as written: the
    // copy gives the result of this function (CE-3238).
    const copied =
      literal !== written && sig.inferredResult && !inferFromBody
        ? signatureOfCopy(e, key, literal)
        : undefined;
    const {
      result,
      record,
      list: stated,
      tuple,
      r,
      open,
      points,
      shaped,
      grid,
    } = inferFromBody
      ? {
          result: undefined,
          record: false,
          list: undefined,
          tuple: undefined,
          r: undefined,
          open: true,
          points: undefined,
          shaped: undefined,
          grid: undefined,
        }
      : copied !== undefined && (copied.answered || sig.answered)
        ? copied
        : sig;
    const lane = laneKey(sig, args, operands, e.operator, listedAt);
    // The constant length that an earlier lowering found for the body of a
    // recursive function of a result of no stated length: the result has
    // it, as a stated one, and the body is checked against it below. So the
    // length is proved by induction on the calls (CE-3054).
    const found = settledResults.get(key)?.get(lane);
    const settledLength =
      stated?.shape[0] === 'run-time' ? found?.length : undefined;
    // In the mode `complex`, a list of elements declared `number` is first
    // taken as a list of reals. When that lowering declines, the elements are
    // taken as complex, and the body is checked against that.
    const mayBeComplex =
      cx.can.complex &&
      found?.complex === undefined &&
      stated?.lane === 'real' &&
      r !== undefined &&
      listsNumbers(r);
    // The bigint mode computes integers: an inferred result that is a list
    // of numbers is a list of integers, which a recursive call takes, and
    // which the body must give (below), as for a scalar (`fn.result`).
    const ofIntegers =
      cx.can.numbers === 'bigint' &&
      sig.inferredResult &&
      (stated?.lane === 'real' || stated?.lane === 'complex');
    const list =
      stated !== undefined && (found !== undefined || ofIntegers)
        ? {
            ...stated,
            lane: ofIntegers
              ? ('integer' as const)
              : found?.complex
                ? ('complex' as const)
                : stated.lane,
            shape:
              settledLength === undefined
                ? stated.shape
                : [settledLength, ...stated.shape.slice(1)],
          }
        : stated;
    // The variables of the engine that the body reads or writes (CE-1776).
    const state = cx.stateOf(key);
    const ir: IRFunction = {
      name: `u${count++}_${e.operator.replace(/[^A-Za-z0-9]/g, '')}`,
      // A callback is keyed by its literal. The head is only the formal
      // parameter. callbackBinding records the actual named dependency.
      source: key === written || 'callback' in key ? undefined : e.operator,
      paramNames: [],
      lengthOf: [],
      body: { params: [], body: [], yields: [] },
      results: [],
    };
    const paramsListed: Listed[] = params.map(() => true);
    const real: (V | undefined)[] = params.map(() => undefined);
    const values = params.map((t, i) => {
      const shape = t.shape.map((n) =>
        n === 'run-time'
          ? { v: param(ir, names[i], { lane: 'integer', shape: [] }, true) }
          : n
      );
      // A string of a known value: the parameter is that value
      // (`cx.holdKnown()`); its type does not hold it.
      // A list of records: of the record type `type` and of that shape.
      const { constant, ...paramType } =
        'type' in t && t.type !== undefined
          ? t.shape.length > 0
            ? withShape(t.type, shape)
            : t.type
          : { lane: t.lane, shape };
      const v = param(ir, names[i], paramType);
      if (sig.untypedAt[i]) cx.realLane.untypedParams.add(v);
      if (constant !== undefined)
        cx.holdKnown(v, constant, `${e.operator}#${i}`);
      if (paramType.lane === 'string' && paramType.shape.length === 0)
        cx.mayHoldKnown(v);
      if ('tuple' in t && t.tuple !== undefined) cx.tuples.set(v, t.tuple);
      if (paramType.lane === 'integer' && paramType.shape.length === 0) {
        const range = sig.declaredTypes[i];
        const least = range && asNumericRange(range)?.lower;
        if (least !== undefined) cx.leastValues.set(v, least);
      }
      if (t.lane === 'rows') cx.rowsParams.add(v);
      // A list, a tuple or a record: the `Listed` of the argument of the
      // first call, which a later call must cover (`call()`).
      if (paramType.shape.length > 0 || paramType.lane === 'record') {
        const listed = args?.[i] === undefined ? false : listedAt(args[i]);
        cx.listed.set(v, listed);
        paramsListed[i] = listed;
      }
      // Of the type of its argument: `x is T` reads its IR type. So does a
      // point, a list of points or a flat list at a parameter that takes
      // the shape of its argument: each call gives that shape (`laneKey()`,
      // `call()`).
      const declared = sig.params[i];
      if (
        ('type' in t && t.type !== undefined) ||
        ('taken' in t &&
          t.taken !== undefined &&
          'point' in declared &&
          declared.point !== undefined)
      )
        cx.heldParams.add(v);
      // Of no stated type, given a proven real (CE-2104): its uses have
      // the static types of a parameter `real`.
      if (
        paramType.lane === 'real' &&
        paramType.shape.length === 0 &&
        !('tuple' in t && t.tuple !== undefined) &&
        realAt(declared, args?.[i], operands[i], v)
      ) {
        cx.realParams.add(v);
        real[i] = v;
      }
      if ('element' in t && t.element !== undefined)
        cx.rowsElements.set(v, t.element);
      return v;
    });
    // The function values among the parameters, with the parameters that
    // hold their captures.
    passed.forEach(({ name, definition, op, owner }, j) => {
      if (owner < 0) return;
      const v = values[owner];
      cx.closures.set(v, [
        ...(cx.closures.get(v) ?? []),
        { name, definition, op, v: values[declaredCount + j] },
      ]);
    });
    const declaredNames = names.slice(0, declaredCount);
    const own = declaredNames.map((name, i): [string, Binding] => {
      const v = values[i];
      const binding: Binding = { v, role: 'index' };
      if (cx.can.fullRuntime) {
        const p = literal.ops[i + 1];
        const definition = (isFunction(p, 'Typed') ? p.ops[0] : p)
          .valueDefinition;
        binding.parameter = definition;
        const arg = e.ops[i];
        if (
          definition &&
          arg &&
          (type(v).lane === 'real' || type(v).lane === 'integer') &&
          (type(v).shape.length === 0
            ? isNumber(arg)
            : type(v).shape.length === 1 &&
              !cx.tuples.has(v) &&
              isFunction(arg, 'List') &&
              cx.isLibrary(arg))
        )
          binding.numericLiteral = {
            parameter: v,
            argument: arg,
            search: false,
          };
        if (
          definition &&
          type(v).lane === 'integer' &&
          type(v).shape.length === 0 &&
          e.ops[i] &&
          machinePrecision(e.ops[i])
        )
          binding.precision = { definition, valid: true, used: false };
      }
      return [name, binding];
    });
    const fn: UserFunction = {
      key,
      params,
      own: (ir.lifted = ir.body.params.length),
      paramsListed,
      precision: own.map(([, binding]) => binding.precision),
      numericLiterals: own.map(([, binding]) => binding.numericLiteral),
      real,
      // A discarded result is the real constant that stands for it
      // (`define()`). The bigint mode computes integers: an inferred scalar
      // result of a number lane is an integer, which a recursive call takes,
      // and which the body must give (`define()`).
      result: sig.effectsOnly
        ? scalarType('real')
        : cx.can.numbers === 'bigint' &&
            sig.inferredResult &&
            result?.shape.length === 0 &&
            (result.lane === 'real' || result.lane === 'complex')
          ? scalarType('integer')
          : result,
      // A declared optional tuple has a fixed layout before the first
      // recursive call. The body must still prove that layout below.
      record: record && result?.lane !== 'record',
      nothing: sig.nothing,
      effectsOnly: sig.effectsOnly,
      list:
        list !== undefined ||
        points !== undefined ||
        shaped !== undefined ||
        grid !== undefined,
      mapsAt: sig.mapsAt,
      ir,
      inputs: [],
      inputAt: [],
      defs: [],
      hidden: new Map(),
      called: false,
      self: [],
      declared: list && { ...list, tuple },
      recursive: [],
      writes: state.writes,
    };
    let variants = functions.get(key);
    if (variants === undefined) functions.set(key, (variants = new Map()));
    // While the body is lowered, the function is the one of the lane
    // (`call()`); after, the one of its kind of call, or of both kinds.
    variants.set(lane + '?', fn);
    // The function of this name being lowered, if any (another lane of
    // the same binding, `laneKey()`): restored after this one.
    const before = pending.get(e.operator);
    pending.set(e.operator, fn);
    lowering.add(fn);
    const outer = cx.frames.splice(0, cx.frames.length, {
      names: new Map(own),
      loop: false,
    });
    // The captures of the function itself are names of its body.
    passed.forEach(({ name, definition, owner }, j) => {
      if (owner < 0)
        cx.frames[0].names.set(name, {
          v: values[declaredCount + j],
          role: 'index',
          parameter: definition as BoxedValueDefinition,
        });
    });
    const caller = cx.inFunction;
    cx.inFunction = e.operator;
    const callerWrites = cx.stateWrites;
    cx.stateWrites = fn.writes;
    // The kind of the call is found only where the body relies on it. A
    // kind that depends on itself (a call of another lane in the body, whose
    // readers lead back to the body) is `false`.
    const prior = cx.bodies.get(literal.ops[0]);
    let nan: boolean | undefined;
    const reads = {
      nan: () => {
        if (nan === undefined) {
          nan = false;
          nan = nanForAbsent();
        }
        return nan;
      },
      read: false,
    };
    cx.bodies.set(literal.ops[0], reads);
    const scope = literal.localScope;
    if (scope !== undefined) cx.scopes.push(scope);
    try {
      b.define(ir, () => {
        // A parameter of a matrix type: the length of its rows, made at the
        // start of the body so that every region of it reads one value.
        params.forEach((t, i) => {
          if ('width' in t && t.width) {
            if (t.width !== 'uniform') cx.matrixValues.add(values[i]);
            cx.rowWidths.set(
              values[i],
              b.op('rows.width', [values[i]], scalarType('integer'))
            );
          }
        });
        // Each variable of the engine that the body reads or writes is an
        // input from the start of the body, so that a write in an arm
        // rebinds a binding of the frame (`arm()` of `lower.ts`).
        for (const s of state.uses) {
          cx.free(e, s.name, s.definition.type.type, s.definition);
          cx.frames[0].names.get(s.name)!.lane = s.lane;
        }
        // The value of the body, and of each variable that it writes.
        const out = (v: V): V[] => {
          fn.value = v;
          if (fn.writes.length === 0) return [v];
          if (fn.self.length > 0 || fn.called || fn.recursive.length > 0)
            decline(
              literal,
              state.host === undefined
                ? `a recursive function \`${e.operator}\` that assigns the variable \`${fn.writes[0]}\` of the engine`
                : `a recursive function \`${e.operator}\`, or one on a cycle of calls, that calls the function \`${state.host}\` of the host, in a function that assigns the variable \`${fn.writes[0]}\` of the engine`
            );
          return [
            cx.pack(literal, [
              v,
              ...fn.writes.map((n) => cx.frames[0].names.get(n)!.v),
            ]),
          ];
        };
        // A declared result `nothing`: the body is lowered for its effects
        // and the value is the `Nothing` of the target, NaN, whatever the
        // body computes. The interpreter gives `Nothing` only where the
        // last statement is an `Assign` or a `Declare`, or of the static
        // type `nothing` (a call of a function of result `nothing`, a loop,
        // an `If` of such branches); for another value it gives an
        // `incompatible-type` error, and the function declines.
        if (sig.nothing) {
          const x = literal.ops[0];
          const last =
            isFunction(x, 'Block') && x.nops > 0 ? x.ops[x.nops - 1] : x;
          const v = isFunction(last, 'Typed') ? last.ops[0] : last;
          if (
            !isFunction(v, 'Assign') &&
            !isFunction(v, 'Declare') &&
            !isSubtype(v.type.type, 'nothing')
          )
            decline(
              literal,
              `a body of \`${e.operator}\` whose value is not Nothing, its declared result`
            );
        }
        // A discarded result can also be a value in some arms. Lower the
        // body as statements, keeping the usual single result for the IR.
        if (sig.nothing || sig.effectsOnly) {
          cx.value(literal.ops[0], false);
          return out(b.constant(NaN, 'real'));
        }
        // A list of lists of two lengths not stated is read whole: a body of
        // run-time inner lengths is of the lane `rows` (CE-1736).
        const sumList =
          typeof r === 'object' && r.kind === 'list'
            ? declaredSum(r.elements, 'result')
            : undefined;
        // The same context as a child in a fold admits a folded value
        // through Typed, Block and If. The result check below requires
        // a single present value of the declared alias.
        const cell = result?.lane === 'held' ? treeCell(result) : undefined;
        if (
          cx.can.fullRuntime &&
          !sig.inferredResult &&
          typeof r === 'object' &&
          r.kind === 'tuple'
        )
          for (const x of resultsOf(literal.ops[0]))
            if (isFunction(x, 'Sum')) cx.pointResults.add(x);
        // Joining comprehensions of local calls can infer list<unknown>.
        // Admit the result whole, but require rowsJoin to prove numeric
        // rows before relaxing the flat list check below.
        const last = isFunction(literal.op1, 'Block')
          ? literal.op1.ops.at(-1)
          : undefined;
        const possibleRows =
          cx.can.fullRuntime &&
          sig.inferredResult &&
          typeof r === 'object' &&
          r.kind === 'list' &&
          r.elements === 'unknown' &&
          r.dimensions === undefined &&
          isFunction(last, 'ListJoin') &&
          last.ops.some(localCallSource);
        // With no result constraint the body may itself supply rows.
        // A complete conditional can select matrices whose dimensions
        // are computed separately in each arm. Keep sum admission too.
        const inferred =
          cx.can.fullRuntime &&
          sig.inferredResult &&
          (r === undefined || r === 'unknown') &&
          last !== undefined &&
          (isSymbol(last) ||
            isFunction(last, 'Transpose') ||
            isFunction(last, 'Comprehension') ||
            (isFunction(last, 'If') &&
              last.nops === 3 &&
              last.ops.slice(1).some((arm) => isFreeMatrix(arm.type.type))));
        const made =
          grid !== undefined || possibleRows || inferred
            ? cx.wholeRows(inferred ? cx.moved(literal.ops[0]) : literal.ops[0])
            : cell || list || open || points !== undefined || shaped || record
              ? // The value of the body can be a sum (`IRType.arms`) where
                // no result type settles it.
                cx.value(
                  open || sumList ? cx.moved(literal.ops[0]) : literal.ops[0],
                  true,
                  cell
                    ? { kind: 'held-list', elements: cell, single: true }
                    : undefined
                )!
              : cx.scalar(literal.ops[0]);
        // The constructor function of a declared record type: the
        // dictionary of its body, of that type (README, "Records").
        const body =
          declared === undefined
            ? made
            : records.declared(literal, literal.ops[0], made, declared);
        const t = type(body);
        // A result declared with a union of kinds (CE-2563): the
        // static type of the body, without the ascription of the result
        // type (`Typed`, which asserts the type and proves nothing), proves
        // the union, and its value is of the kinds of the union. The
        // interpreter gives an `incompatible-type` error for another value
        // (`"bad"` or `0.5` at `-> integer | boolean`).
        const unascribed = (x: Expression): Expression =>
          isFunction(x, 'Block') && x.nops > 0
            ? unascribed(x.ops[x.nops - 1])
            : isFunction(x, 'Typed')
              ? unascribed(x.ops[0])
              : x;
        // A numeric point has one lane for all its coordinates. That lane
        // proves a number result, but a narrower coordinate (for example,
        // the integer in a pair of an integer and a real) needs its own
        // proof. A result ascription is the promise being checked.
        if (
          !sig.inferredResult &&
          t.shape.length === 1 &&
          typeof r === 'object' &&
          r.kind === 'tuple' &&
          (t.lane === 'real' || t.lane === 'integer')
        ) {
          const lane = t.lane;
          const fields = r.elements;
          const proof = cx.tupleProofs.get(body);
          const laneAt = (i: number) =>
            (proof === 'record' ? undefined : proof?.[i]) ?? lane;
          const narrower = fields.some(
            ({ type }, i) => !isSubtype(laneAt(i), type)
          );
          const value = literal.ops[0];
          // An early return can bypass the final tuple of a Block.
          if (
            narrower &&
            (value.has('Return') ||
              !resultsOf(value).every(
                (arm) =>
                  isFunction(arm, 'Tuple') &&
                  fields.every(
                    ({ type: field }, i) =>
                      isSubtype(laneAt(i), field) ||
                      (arm.ops[i] !== undefined &&
                        !isFunction(arm.ops[i], 'Typed') &&
                        isSubtype(arm.ops[i].type.type, field))
                  )
              ))
          )
            decline(
              literal,
              `the coordinates of \`${e.operator}\` do not prove its declared result \`${engineTypeToString(r)}\``
            );
        }
        // A value of a nominal type, at any depth of the body, is not a
        // value of a structural type that does not admit every value: the
        // interpreter gives an `incompatible-type` error for `XS(t, "a")`
        // at `-> tuple<x: real, s: string>`, for `(P(t, t), t)` at
        // `-> tuple<tuple<x: real, y: real>, real>` and for `XS(t, "a")` at
        // `-> tuple<x: real, s: string> | nothing` (`taggedValueConforms()`).
        // The static type of the body settles it (`nominalMisfit()`). The
        // interpreter checks a stated result only. An inferred result can be
        // the type of the answer of a host's `compile` handler
        // (`answeredResult()`), a record where the body is of a nominal type
        // (CE-3696).
        if (r !== undefined && !sig.inferredResult) {
          const s = unascribed(literal.ops[0]).type.type;
          if (!isUntyped(s) && nominalMisfit(s, r))
            decline(
              literal,
              `a body of \`${e.operator}\` that is not \`${engineTypeToString(r)}\``,
              typeMismatch(engineTypeToString(r), engineTypeToString(s))
            );
        }
        const union = r === undefined ? undefined : declaredSum(r, 'result');
        // A list arm must also have the declared width and element lane.
        // A declared union that gives no such proof cannot admit it.
        const listArm =
          typeof r === 'object' &&
          r.kind === 'union' &&
          !sig.bodyDecidesResult &&
          t.lane === 'sum' &&
          t.arms!.some((a) => sumArm(a) === 'list');
        // Specializing a call can settle a scalar-or-list result to one
        // lane even when the generic body has type any (CE-2876). Only
        // a result that still holds a sum needs a carried list arm.
        const checkUnion =
          union !== undefined &&
          (t.lane === 'sum' ||
            !union.arms!.some((a) => a.shape[0] === 'carried'));
        // Structured arms retain the layout of the actual constructor.
        // The engine checks the field types, names and nominal identity
        // against the result without using the result ascription as proof.
        const structured =
          typeof r === 'object' &&
          r.kind === 'union' &&
          t.lane === 'sum' &&
          t.arms!.some(isRecord);
        if (checkUnion || listArm || structured) {
          const s = unascribed(literal.ops[0]).type.type;
          const kinds = union?.arms?.map(sumArm) ?? [];
          const arms = t.lane === 'sum' ? t.arms! : [t];
          const proven = !isUntyped(s) && isSubtype(s, r!);
          // A union that gives no sum (`integer | list<real | list<real>>`)
          // can still hold each arm of the body, by the static type of the
          // body or by its IR type (CE-3046).
          const holds = structured
            ? proven
            : union === undefined
              ? !t.mayMiss &&
                arms.every((a) => sumArm(a) !== undefined) &&
                (proven || declaredHolds(r!, t))
              : proven &&
                (kinds.includes('list')
                  ? isSubType(t, union)
                  : t.shape.length === 0 &&
                    arms.every((a) => kinds.includes(sumArm(a))));
          if (!holds)
            decline(
              literal,
              `a body of \`${e.operator}\` that is not \`${engineTypeToString(r!)}\``,
              typeMismatch(engineTypeToString(r!), typeToString(t, -1))
            );
        }
        // A result that is not a scalar: a record, of the nominal type of
        // the result type when it is one.
        if (
          t.variant &&
          t.shape.length === 1 &&
          typeof r === 'object' &&
          r.kind === 'list' &&
          !r.dimensions
        ) {
          const item = variantType(e.engine, r.elements);
          if (
            !isUntyped(r.elements) &&
            (!item || !isSubType(withShape(t, []), item))
          )
            decline(literal, 'a list outside its declared sum type');
        } else if (sumList && t.lane === 'sum') {
          const s = unascribed(literal.ops[0]).type.type;
          if (
            t.shape.length !== 1 ||
            !isSubType(withShape(t, []), sumList) ||
            isUntyped(s) ||
            !isSubtype(s, r!)
          )
            decline(
              literal,
              'a body outside its declared list of alternatives'
            );
        } else if (t.lane === 'callable') {
          if (
            !sig.inferredResult ||
            typeof r !== 'object' ||
            r.kind !== 'signature'
          )
            decline(literal, 'a returned function with a stated result type');
        } else if (cx.can.fullRuntime && record && r && objectReference(r)) {
          if (t.object?.key !== recordKey(r))
            decline(literal, 'an object result of a different type');
        } else if (
          record &&
          !(sig.inferredResult && t.variant && !t.shape.length)
        ) {
          // An inferred generic constructor such as node<unknown> takes
          // its concrete type from the operands in this specialization.
          // A list of records where a list type is declared only. A list
          // type that settles no IR type (`list`) also takes a flat list
          // whose lanes it admits, and a record of no names (a list of
          // several lanes) whose elements it admits (CE-1921).
          if (
            t.lane !== 'record' ||
            (t.shape.length === 0 && isSubtype(r!, 'list'))
              ? !isSubtype(r!, 'list') ||
                !listProves(t, cx.tuples.has(body), r!)
              : t.shape.length > 0 && !isSubtype(r!, 'list')
          )
            scalarOf(literal, r!, `the result of \`${e.operator}\``);
          const nominal = tupleBody(r!) && recordKey(r as TypeReference);
          if (nominal !== undefined && t.nominal !== nominal)
            decline(
              literal,
              `a body of \`${e.operator}\` that is not \`${engineTypeToString(r!)}\``
            );
          // A structural result type with field names: a record of those
          // names, in that order.
          const elements =
            typeof r === 'object' && r.kind === 'tuple' ? r.elements : [];
          if (
            elements.some((x) => x.name !== undefined) &&
            (t.names?.length !== elements.length ||
              elements.some((x, k) => x.name !== t.names![k]))
          )
            decline(
              literal,
              `a body of \`${e.operator}\` that is not a record of the field names of \`${engineTypeToString(r!)}\``
            );
        }
        // A list of lists of two lengths not stated: a list of rank 2 of
        // the lengths that the body settles, or of the lane `rows` whose
        // elements are of the lane of the result (CE-1736). A matrix result
        // also requires the body to prove that the rows have one width.
        const rows = t.lane === 'rows' ? cx.rowsElements.get(body) : undefined;
        if (inferred && t.lane === 'rows' && rows === undefined)
          decline(literal, 'a rows result without a numeric element lane');
        if (
          grid !== undefined &&
          (rows !== undefined
            ? !isSubLane(rows, grid) ||
              (isFreeMatrix(r!) && !cx.rowWidths.has(body))
            : t.shape.length !== 2 ||
              cx.tuples.has(body) ||
              !isSubLane(t.lane, grid))
        )
          decline(
            literal,
            `a body of \`${e.operator}\` that is not \`${engineTypeToString(r!)}\` of lengths that the body settles`
          );
        // A recursive call assumed a real scalar (`call()`): the body must
        // be one, an integer widened.
        if (fn.guess && (t.shape.length > 0 || !isSubLane(t.lane, 'real')))
          noResult(fn.guess, r);
        // A list of elements of no stated type: a flat list of numbers or
        // booleans, or a list of points, of the lengths that it states.
        const axis = cx.tuples.get(body);
        // A declared number leaves its numeric lane open, never its
        // shape. A point also has a numeric lane (CE-3457).
        if (r === 'number' && !sig.inferredResult && axis === 0)
          decline(
            literal,
            `a point returned by \`${e.operator}\` for a number`
          );
        // An unconstrained result lets the lowered body settle a list,
        // just as it settles a point. For example, p / norm(p)^2 with
        // p: any has the shape of the list bound to p. A number result
        // still excludes lists. Records keep the body's own type.
        const recordList =
          (t.lane === 'record' || !!t.variant) && t.shape.length === 1;
        // A union of shapes that admits a list of the elements of the body
        // (`list<number> | number | tuple`, of a function of a point or a
        // list of points; CE-3032) leaves that list to the body as well. So
        // does `broadcastable<T>`, which is `T` or a list of `T` (CE-3414).
        const element =
          axis === 1
            ? 'tuple'
            : t.lane === 'boolean'
              ? 'boolean'
              : t.lane === 'real' || t.lane === 'integer'
                ? 'number'
                : undefined;
        const unconstrained =
          r === undefined ||
          r === 'unknown' ||
          r === 'any' ||
          r === 'value' ||
          (typeof r === 'object' &&
            (r.kind === 'union' || r.kind === 'broadcastable') &&
            loose(r) &&
            element !== undefined &&
            t.shape.length === (axis === 1 ? 2 : 1) &&
            isSubtype(`list<${element}>`, r));
        // An open result can keep a matrix's fixed width. Only the
        // outer length can cross a call as a run-time value.
        const openMatrix =
          cx.can.fullRuntime &&
          unconstrained &&
          axis === undefined &&
          t.shape.length === 2 &&
          typeof t.shape[1] === 'number' &&
          (t.lane === 'integer' || t.lane === 'real');
        // An inferred list<tuple<unknown, ...>> fixes the tuple arity
        // and leaves its components to the body. Each component can
        // be a vector if all have the same fixed width.
        const vectors =
          cx.can.fullRuntime &&
          axis === 1 &&
          t.shape.length === 3 &&
          typeof t.shape[2] === 'number' &&
          typeof r === 'object' &&
          r.kind === 'list' &&
          typeof r.elements === 'object' &&
          r.elements.kind === 'tuple' &&
          r.elements.elements.every(
            (x) => x.type === 'unknown' || x.type === 'any'
          );
        const listed: typeof shaped =
          shaped ??
          (unconstrained && t.shape.length > 0 && axis !== 0 && !recordList
            ? {}
            : undefined);
        if (
          listed &&
          !(possibleRows && rows !== undefined) &&
          (axis === 0 ||
            (listed.numeric && (axis !== undefined || t.lane === 'boolean')) ||
            t.shape.length !==
              (vectors ? 3 : axis === 1 || openMatrix ? 2 : 1) ||
            t.shape[1] !== (listed.point ?? t.shape[1]) ||
            (!(
              t.variant &&
              !listed.numeric &&
              listed.point === undefined &&
              axis === undefined
            ) &&
              !(unconstrained && t.lane === 'sum') &&
              !(
                cx.can.records &&
                unconstrained &&
                axis === undefined &&
                t.lane === 'string'
              ) &&
              !['real', 'integer', axis ? '' : 'boolean'].includes(t.lane)) ||
            (listed.length !== undefined &&
              !sameShape([t.shape[0]], [listed.length], cx.constant)))
        )
          decline(
            literal,
            `a body of \`${e.operator}\` that is not ${r ? `\`${engineTypeToString(r)}\`` : 'a scalar, a point, or a list of numbers, booleans or points (a result of no stated type)'}`
          );
        // pointLength() treats a union field as loose. A positional
        // record with that field can instead prove the tuple result from
        // the body before any result ascription.
        const sumTuple =
          points !== undefined &&
          isRecord(t) &&
          t.nominal === undefined &&
          t.names === undefined &&
          t.head !== 'List' &&
          t.fields?.length === points &&
          t.fields.some((f) => f.lane === 'sum') &&
          isSubtype(unascribed(literal.ops[0]).type.type, r!);
        if (
          !sumTuple &&
          (points !== undefined ||
            (open && !listed && !recordList && t.shape.length > 0)) &&
          (cx.tuples.get(body) !== 0 ||
            t.shape.length !== 1 ||
            // A point of an open result has the lane of its body, which can
            // be complex (`(1, arccos(x))` in the complex mode).
            (t.lane !== 'real' &&
              t.lane !== 'integer' &&
              !(points === undefined && t.lane === 'complex')) ||
            (points !== undefined && t.shape[0] !== points))
        )
          decline(
            literal,
            points === undefined
              ? `a body of \`${e.operator}\` that is not a scalar or a point of numbers (a result of no stated type)`
              : `a body of \`${e.operator}\` that is not \`${engineTypeToString(r!)}\``
          );
        // An inferred integer result of a real body (CE-3032) takes the
        // real lane of the body, unless a recursive call took the integer
        // one. The usual source is the absent value of an `If` with no
        // else, of a `Which` with no `True` clause or of a `Max` of a list,
        // an implicit marker of the engine type and NaN in compiled code;
        // a real argument at a parameter of integers is another.
        // A stated integer result can also take the real lane of an
        // integer extremum. Callers must still see its possible NaN.
        const realBody =
          (sig.inferredResult ||
            (cx.can.fullRuntime &&
              r === 'integer' &&
              cx.integerExtrema.has(body))) &&
          t.lane === 'real' &&
          fn.recursive.length === 0 &&
          !fn.guess &&
          !fn.assumed;
        // A complex coordinate widens the representation of the whole
        // point. Keep the body's representation when no recursive call
        // has assumed one. A written result still needs proof for each
        // coordinate whose type excludes complex values.
        let complexBody = false;
        if (
          cx.can.fullRuntime &&
          cx.can.complex &&
          tuple !== undefined &&
          t.lane === 'complex' &&
          !fn.assumed
        ) {
          const proof = cx.tupleProofs.get(body);
          complexBody =
            sig.inferredResult ||
            (tuple === 0 &&
              typeof r === 'object' &&
              r.kind === 'tuple' &&
              r.elements.every(({ name, type }, i) => {
                const coordinate = proof === 'record' ? undefined : proof?.[i];
                return (
                  name === undefined && isSubtype(coordinate ?? 'complex', type)
                );
              }));
        }
        // The shape of the body, past a run-time length.
        const fixed = list?.shape[0] === 'run-time' ? 1 : 0;
        if (
          list !== undefined &&
          (cx.tuples.get(body) !== tuple ||
            t.shape.length !== list.shape.length ||
            !(
              isSubLane(t.lane, list.lane) ||
              (complexBody && isSubLane(list.lane, 'real')) ||
              (realBody && list.lane === 'integer')
            ) ||
            !sameShape(
              t.shape.slice(fixed),
              list.shape.slice(fixed) as number[],
              (v) => cx.constant(lengthSource(v))
            ))
        )
          decline(
            literal,
            `a body of \`${e.operator}\` that is not \`${engineTypeToString(r!)}\``
          );
        // A recursive call took the declared result (`call()`): of a
        // run-time length, it has a length result, so the body's length is
        // a run-time value too. A body of a constant length of at least 1
        // is lowered again with that length as the one of the result.
        const m = t.shape[0];
        const length =
          m === undefined || typeof m === 'number' ? m : cx.constant(m.v);
        if (
          fn.assumed &&
          list?.shape[0] === 'run-time' &&
          length !== undefined
        ) {
          const d = new Decline(
            text(literal),
            `a body of \`${e.operator}\` of a constant length, where its recursive call takes a list of a run-time length (declare the length in the result type)`,
            literal.operator,
            undefined,
            literal
          );
          throw length > 0 ? new SettleResult(d, key, lane, { length }) : d;
        }
        if (
          realBody &&
          t.shape.length === 0 &&
          fn.result?.lane === 'integer' &&
          fn.result.shape.length === 0
        )
          fn.result = scalarType('real');
        // A real body of a complex result is converted.
        const v = fn.guess
          ? cx.widen(body, cx.can.numbers === 'bigint' ? 'integer' : 'real')
          : fn.result?.lane === 'complex' && type(body).lane !== 'boolean'
            ? cx.widen(body, 'complex')
            : body;
        if (fn.result !== undefined && !isSubType(type(v), fn.result))
          decline(
            literal,
            `a body of \`${e.operator}\` that is not \`${typeToString(fn.result)}\``
          );
        // Both lanes use a JS number. Once the body satisfies the
        // declaration, keep its integer lane for callers. A recursive
        // call already relies on the result it took from the signature.
        // The bigint mode has no real lane: an inferred result `rational`
        // (`n(n + 1)/2`, `2^(k − 1)`) over an integer body is an integer.
        if (
          cx.can.hostProgram &&
          (r === 'real' || sig.inferredResult) &&
          fn.result?.lane === 'real' &&
          type(v).lane === 'integer' &&
          type(v).shape.length === 0 &&
          fn.recursive.length === 0 &&
          !fn.guess &&
          !fn.assumed
        )
          fn.result = scalarType('integer');
        // A colour result: of the space of the body (`IRType.space`).
        if (fn.result?.lane === 'color' && type(v).lane === 'color')
          fn.result = type(v);
        // A row at an index known at run time (`cx.rowLengths`): out of
        // range, a list of no element where the interpreter gives
        // `Missing`, which a call would not tell apart.
        const n = type(v).shape[0];
        if (n !== undefined && typeof n !== 'number' && cx.rowLengths.has(n.v))
          decline(
            literal,
            `a row at an index known at run time as the result of \`${e.operator}\``
          );
        return out(v);
      });
      // A body that relies on a list of NaN for its absent value cannot
      // serve its recursive call whose reader tells the two apart.
      if (reads.read && reads.nan())
        for (const [c, alike] of fn.recursive)
          if (!alike())
            decline(
              c,
              `a recursive call of \`${e.operator}\` whose value can be an absent list, read by other than \`At\`, \`First\`, \`Last\`, a point coordinate, an arithmetic operator or a reduction`
            );
    } catch (error) {
      if (
        mayBeComplex &&
        error instanceof Decline &&
        !(error instanceof LowerAgain)
      )
        throw new SettleResult(error, key, lane, { complex: true });
      throw error;
    } finally {
      if (scope !== undefined) cx.scopes.pop();
      cx.frames.splice(0, cx.frames.length, ...outer);
      cx.inFunction = caller;
      cx.stateWrites = callerWrites;
      if (prior === undefined) cx.bodies.delete(literal.ops[0]);
      else cx.bodies.set(literal.ops[0], prior);
    }
    // A body whose lowering did not rely on the kind of its call serves
    // both kinds.
    variants.delete(lane + '?');
    for (const k of reads.read
      ? [lane + (reads.nan() ? 'n' : '')]
      : [lane, lane + 'n'])
      if (!variants.has(k)) variants.set(k, fn);
    // A length value of the body that is a constant is its number: a call
    // then has one result of that length. The constant 0 (the empty list
    // of an outer variable) stays a length value: a stated length is at
    // least 1.
    if (fn.result === undefined) {
      const t = type(fn.value!);
      fn.result = {
        ...t,
        // On the declared lane where a recursive call took it.
        lane: fn.assumed ? fn.declared!.lane : t.lane,
        shape: t.shape.map((n) => {
          if (typeof n === 'number') return n;
          const c = cx.constant(n.v);
          return c !== undefined && c > 0 ? c : n;
        }),
      };
    }
    ir.results.push(fn.writes.length > 0 ? type(ir.body.yields[0]) : fn.result);
    if (!fn.guess && !fn.assumed) fn.listed = listedOf(cx, fn.value!);
    // A call in the body passes the inputs, parameters of the body.
    for (const a of fn.self) a.push(...ir.body.params.slice(fn.own));
    if (before === undefined) pending.delete(e.operator);
    else pending.set(e.operator, before);
    lowering.delete(fn);
    // A `Comprehension` in the body of a function being lowered reads the
    // effect of a function it calls (`flips` in `moves`).
    settled = functionEffects(cx.rows, b.functions);
    return fn;
  };

  const rowsArgument = (op: Expression, declared?: Type): V => {
    // A `List` literal at a parameter declared a list of lists of two
    // lengths not stated (`list<list<integer>>`; not a matrix type, whose
    // rows must have one length): `[]` and rows of different lengths are
    // of the lane `rows` (`rowsArgument()`, CE-2571, CE-2610).
    const element =
      declared === undefined || isFreeMatrix(declared)
        ? undefined
        : rowsElementLane(declared, cx.wide);
    return element === undefined
      ? cx.wholeRows(op)
      : lists.rowsArgument(op, element);
  };

  /** A rank-two list supplies rows of known width. Check the element
   *  lane separately because the rows lane does not encode it. */
  const checkRows = (
    e: Fn,
    op: Expression,
    raw: V,
    p: Pick<UserFunction['params'][number], 'lane' | 'width' | 'element'>,
    parameter: number | string
  ): V => {
    if (!p.width && p.lane !== 'rows') return raw;
    const v =
      type(raw).lane === 'rows' ? raw : (lists.matrixRows(e, raw) ?? raw);
    const label = () =>
      `an argument of \`${e.operator}\` for the parameter ${parameter}`;
    if (p.lane === 'rows' && type(v).lane !== 'rows')
      decline(
        op,
        `${label()}, a list of lists of two lengths not stated, that is not a list of lists of run-time length`
      );
    // A recursive call can reuse its caller's specialization directly.
    if (p.width === 'proved' && !provesMatrix(raw))
      decline(op, `${label()} without a proved nonempty rectangular layout`);
    if (p.width && !cx.rowWidths.has(v))
      decline(
        op,
        `${label()}, a matrix, whose rows can have different lengths`
      );
    if (
      p.lane === 'rows' &&
      p.element === 'integer' &&
      (cx.rowsElements.get(v) ?? cx.rowsLaneOf(op)) !== 'integer'
    )
      decline(
        op,
        `an argument of \`${e.operator}\` of type \`${engineTypeToString(op.type.type)}\` for the parameter ${parameter} of lists of integers`
      );
    return v;
  };

  const flatNumericList = (v: V): boolean => {
    const t = type(v);
    return (
      t.shape.length === 1 &&
      !cx.tuples.has(v) &&
      (t.lane === 'real' || t.lane === 'integer')
    );
  };

  const matchesParameter = (v: V, p: ParameterShape, declared: IRType) =>
    cx.tuples.get(v) === p.tuple && isSubType(type(v), declared, cx.constant);

  const characterLists = new Set<V>();

  /** The argument `op` of a call, for a parameter of the lane `lane`: at a
   *  parameter of the lane `rows`, a read that may take a value of that
   *  lane whole (`Lowering.wholeRows()`). */
  const argument = (
    op: Expression,
    lane: Lane | undefined,
    declared?: Type,
    listed?: ListedArguments,
    // The parameter holds the type of its argument (`held()`), a sum too.
    holds = false
  ): V => {
    if (
      lane === 'held' &&
      typeof declared === 'object' &&
      declared.kind === 'reference'
    )
      return cx.value(op, true, {
        kind: 'held-list',
        elements: declared,
        single: true,
      })!;
    if (lane === 'rows') return rowsArgument(op, declared);
    // `[]` at a parameter declared a flat list of one lane (`list<string>`,
    // `list<real>`): the empty list of that lane (CE-1949), as at the field
    // of a nominal tuple type.
    const empty = declared === undefined ? undefined : emptyAt(op, declared);
    if (empty !== undefined) return empty;
    const effects = b.changes();
    // Keep each character in its own position. The check on the complete
    // program below proves that no host can observe a list of strings.
    const characters =
      cx.can.fullRuntime &&
      typeof declared === 'object' &&
      declared.kind === 'list' &&
      declared.elements === 'character' &&
      literalList(cx, op) &&
      op.nops > 0 &&
      op.ops.every(isCharacter);
    let v = characters
      ? cx.searchText(op)
      : cx.value(holds ? cx.moved(op) : op)!;
    if (characters) characterLists.add(v);
    // At a bare list parameter keep the rows of integer pairs together,
    // even when equal widths let the literal form a rank-three list.
    if (
      cx.can.fullRuntime &&
      declared === 'list' &&
      isFunction(op, 'List') &&
      cx.isLibrary(op)
    ) {
      const list = b.producers.get(v);
      const t = type(v);
      if (
        list?.k === 'list' &&
        (lists.pairLayout(t) ||
          (cx.wide === 'real' &&
            cx.tuples.get(v) === 2 &&
            t.lane === 'integer' &&
            t.shape.length === 3 &&
            t.shape[2] === 2))
      )
        v = records.listRecord(op, list.args);
    }
    // An argument that the interpreter lists (`listedArguments()`).
    if (
      listed !== undefined &&
      cx.listedByConstructor(listed.call, op, v, effects)
    )
      listed.taken.add(v);
    return v;
  };

  /** The values of the arguments of the call `call` that the interpreter
   *  lists (`taken`), to which `argument()` adds each one. */
  type ListedArguments = { call: Fn; taken: Set<V> };

  /** The arguments of the call `e` of the user function of `binding` that
   *  the interpreter lists: a set for the constructor function of a
   *  declared type, whose definition the interpreter calls as a function of
   *  the host (`isHostFunctionDefinition()`), so that it replaces each
   *  argument that is a finite lazy indexed collection by the `List` of its
   *  elements (`E(kind, filter(e.bad, f))`); `undefined` for another
   *  function, which receives a lazy collection as it is. Only in a
   *  lowering that tracks the `Listed` of its values: no other one reads
   *  it. */
  const listedArguments = (
    e: Fn,
    binding: { declared?: DeclaredRecord } | undefined
  ): ListedArguments | undefined =>
    cx.trackListed &&
    binding?.declared !== undefined &&
    isHostFunctionDefinition(e.operatorDefinition)
      ? { call: e, taken: new Set<V>() }
      : undefined;
  const emptyAt = (op: Expression, declared: Type): V | undefined => {
    if (!isFunction(op, 'List') || op.nops !== 0 || !cx.isLibrary(op))
      return undefined;
    const d = resolveTypeAlias(present(declared));
    if (
      typeof d !== 'object' ||
      d.kind !== 'list' ||
      (d.dimensions != null &&
        (d.dimensions.length !== 1 || d.dimensions[0] > 0))
    )
      return undefined;
    const x = present(d.elements);
    const lane: Lane | undefined =
      (x === 'string' || x === 'character') && cx.can.records
        ? 'string'
        : x === 'boolean'
          ? 'boolean'
          : x === 'integer'
            ? 'integer'
            : x === 'real'
              ? 'real'
              : undefined;
    return lane === undefined ? undefined : cx.emptyList(op, lane);
  };

  // Rows of different constant lengths also have a positional layout.
  // Keep it for copies and constant projections, which can return a row
  // of known length. Iteration and dynamic indexing need a common lane.
  const readsRows = (body: Expression, name: string): boolean => {
    const seen = new Set<Expression>();
    const visit = (x: Expression): boolean => {
      if (seen.has(x)) return false;
      seen.add(x);
      if (isDictionary(x)) return x.values.some(visit);
      if (!isFunction(x)) return false;
      if (
        (x.operator === 'At' &&
          isSymbol(x.ops[0], name) &&
          x.nops >= 2 &&
          !isNumber(x.ops[1])) ||
        (x.operator === 'Map' && x.ops.some((v) => isSymbol(v, name)))
      )
        return true;
      return x.ops.some(visit);
    };
    return visit(body);
  };

  // The argument supplies the element type at a whole binding. An
  // unannotated parameter can have an inferred collection type from Map.
  const openRows = (sig: ReturnType<typeof signatureTypes>, i: number) => {
    const d = sig.declaredTypes[i];
    return (
      cx.can.fullRuntime &&
      (sig.untypedAt[i] ||
        d === 'list' ||
        (d === 'collection' && !sig.statedAt[i]) ||
        (typeof d === 'object' &&
          d.kind === 'collection' &&
          d.elements === 'unknown')) &&
      !sig.mapsAt(i, false)
    );
  };

  /** Whether the parameter `i` of `sig`, of a type that states no lane
   *  (`list`, no stated type: `point`), takes the argument `op` of a list
   *  of lists of two lengths not stated whole, as a parameter of the lane
   *  `rows` does (CE-1721): the type of `op` is within the declared type
   *  and the interpreter binds it whole (`listMapsAt()`). */
  const rowsAt = (
    sig: ReturnType<typeof signatureTypes>,
    i: number,
    op: Expression
  ): boolean => {
    const p = sig.params[i];
    if (p === undefined || !('point' in p) || p.point === undefined)
      return false;
    const t = op.type.type;
    return (
      !sig.mapsAt(i, false) &&
      (cx.rowsLaneOf(op) !== undefined ||
        (openRows(sig, i) &&
          isFunction(op, 'At') &&
          op.nops === 3 &&
          isFunction(op.op2, 'Range') &&
          isFunction(op.ops[2], 'Range'))) &&
      (p.point === 'unknown' || isSubtype(t, p.point))
    );
  };

  // A host call or a return can distinguish a character from a string.
  // Interpolation, text equality and boxed dictionary keys use just its text.
  const readsCharacterAsText = (body: Expression, name: string): boolean => {
    let read = false;
    const seen = new Set<Expression>();
    const visit = (x: Expression): boolean => {
      if (seen.has(x)) return true;
      seen.add(x);
      if (isDictionary(x)) return x.values.every(visit);
      if (!isFunction(x)) return !isSymbol(x, name);
      if (x.operator === 'Function' || x.operator === name) return false;
      return x.ops.every((op, i) => {
        if (!isSymbol(op, name)) return visit(op);
        read = true;
        if (!cx.isLibrary(x)) return false;
        if (x.operator === 'String') return true;
        if (
          (x.operator === 'Equal' || x.operator === 'NotEqual') &&
          x.nops === 2 &&
          isText(x.ops[1 - i])
        )
          return true;
        return (
          x.operator === 'At' &&
          i === 1 &&
          x.nops === 2 &&
          isBoxedDictionaryField(cx, x.op1)
        );
      });
    };
    return visit(body) && read;
  };

  /** `copyOnlyParameters()` of the literal of `binding`, once per binding. */
  const copyOnlySets = new Map<object, Set<number>>();
  const copyOnly = (binding: { key: object; literal: Fn }): Set<number> => {
    let x = copyOnlySets.get(binding.key);
    if (x === undefined) {
      x = copyOnlyParameters(
        binding.literal,
        binding.literal.ops.slice(1).map((p) => parameterName(p) ?? '')
      );
      copyOnlySets.set(binding.key, x);
    }
    return x;
  };

  /** The signature of the user function of `binding` (`signatureTypes()`),
   *  computed once per binding. */
  const signatureOf = (
    e: Fn,
    binding: {
      key: object;
      literal: Fn;
      implementation?: boolean;
      callback?: readonly (Type | undefined)[];
    }
  ) => {
    let sig = signatures.get(binding.key);
    if (sig === undefined) {
      // A handler of the body that asks about a call of this function
      // gets the engine's type (`answeredCallType`).
      answering.add(binding.key);
      try {
        sig = signatureTypes(
          e,
          binding.literal,
          cx.can,
          binding.implementation,
          cx.handled,
          undefined,
          binding.callback
        );
      } finally {
        answering.delete(binding.key);
      }
      signatures.set(binding.key, sig);
    }
    return sig;
  };

  /** The record of the values `values` of the arguments of the call `e` of
   *  a function with a rest parameter, the `List` to which the interpreter
   *  binds the parameter (`IRType.head`; CE-1652, step 5; decision D7 of
   *  `docs/plans/2026-11-29-tuple-as-value.md`). A field of a
   *  run-time length or of the lane `rows` declines (a record that a
   *  constructor makes carries a run-time length, `make()` of
   *  `lower-records.ts`; the arguments of a rest parameter do not). */
  const restRecord = (e: Fn, values: V[]): V => {
    const fields = values.map((v): IRType => {
      const t = type(v);
      const shape = t.shape.map((n) =>
        typeof n === 'number' ? n : (cx.constant(n.v) ?? n)
      );
      if (t.lane === 'rows' || shape.some((n) => typeof n !== 'number'))
        decline(
          e,
          `an argument of \`${e.operator}\` for its rest parameter that is a list of a run-time length`
        );
      return { ...t, shape };
    });
    const v = b.list(values, {
      lane: 'record',
      shape: [],
      fields,
      marks: values.map((v) => cx.tuples.get(v)),
      head: 'List',
    });
    cx.listed.set(
      v,
      values.map((x) => listedOf(cx, x))
    );
    return v;
  };

  // A call zips lists at mapped positions and binds scalars whole (R3).
  // In P(x,y) = f([x,y]), a nonempty literal and its numeric IR elements
  // settle the list even when its static type is list<unknown>.
  const checkMappedArguments = (
    e: Fn,
    values: readonly V[],
    maps: (i: number) => boolean,
    kind: 'points' | 'list'
  ): void => {
    e.ops.forEach((op, i) => {
      if (!maps(i) || !hasUnsettledShape(op.type.type)) return;
      const v = values[i];
      if (
        isFunction(op, 'List') &&
        op.nops > 0 &&
        cx.isLibrary(op) &&
        flatNumericList(v)
      )
        return;
      const beside =
        kind === 'points'
          ? 'a list of points'
          : 'a list that the call maps over';
      decline(
        op,
        `an argument of \`${e.operator}\` of type \`${engineTypeToString(op.type.type)}\` beside ${beside} (the interpreter zips it with the ${kind} when it is a list)`,
        UNSETTLED_SHAPE
      );
    });
  };

  /** A call of the user function that the head of `e` resolves to, or of
   *  the function of that name being lowered; with `given`, of the values
   *  of its arguments, already lowered. `nanForAbsent`: every reader of
   *  the value of `e` reads a list of NaN as an absent list. A body that
   *  holds an `If` with no else has one IR function for such calls and one
   *  for the others, where the `If` declines (`conditional()` of
   *  `lower.ts`). */
  const call = (
    e: Fn,
    binding?: {
      key: object;
      literal: Fn;
      implementation?: boolean;
      declared?: DeclaredRecord;
      captures?: () => readonly Capture[];
      callback?: readonly (Type | undefined)[];
    },
    given?: V[],
    nanForAbsent: () => boolean = () => false,
    discard = false,
    entryResult = false
  ): number => {
    // A call of a function literal bound to a name (`let k = (n, m = 2) =>
    // …`) that leaves out the arguments of its last parameters, each with
    // a default that reads no name of the program: the interpreter binds
    // each such parameter to its default, as the canonical form of a call
    // of a declared function supplies it (CE-1911).
    if (binding !== undefined && given === undefined) {
      const filled = withDefaults(e, binding);
      if (filled !== undefined) e = filled;
    }
    let optionalOutput = false;
    let fn = (binding ? undefined : pending.get(e.operator)) as UserFunction;
    // The arguments that the interpreter lists at this call, among those
    // that are lowered before the function (`early`): `define()` reads
    // them.
    const listed =
      given === undefined ? listedArguments(e, binding) : undefined;
    const listedAt = (v: V): Listed =>
      listed?.taken.has(v) ? true : listedOf(cx, v);
    const before = b.changes();
    // Without run-time lengths, the arguments of the first call are lowered
    // before the function, which takes their stated lengths; so are they
    // for a parameter that can take the point of its argument, and at each
    // call for a parameter that takes the lane of its argument, and, in a
    // lowering that tracks the `Listed` of its values, for a list or a
    // tuple parameter (`laneKey()`).
    let early = given;
    // The arguments, one per parameter: for a rest parameter, the call
    // itself stands for the record of its arguments.
    let ops: readonly Expression[] = e.ops;
    // The expressions of the arguments, and of the captures after them.
    let operands: readonly Expression[] = e.ops;
    if (binding !== undefined) {
      let sig = signatureOf(e, binding);
      if (sig.optionalCollection && entryResult) {
        // The entry can expose absence directly. A nested call still
        // needs the signature checked by every reader of the result.
        optionalOutput = true;
        sig = { ...sig, optionalOutput: true };
      }
      // A statement call can run a mixed loop/value body without joining
      // its results. Keep the cached signature for value readers intact.
      if (
        cx.can.fullRuntime &&
        discard &&
        sig.inferredResult &&
        !sig.nothing &&
        !sig.answered &&
        hasLoopResult(binding.literal.ops[0])
      )
        sig = { ...sig, effectsOnly: true };
      // A rest parameter: the record of the arguments of this call, each
      // lowered in order, its length and the IR type of each element known
      // here; the function is lowered once per such record type
      // (`laneKey()`; CE-1652, step 5).
      if (sig.rest) {
        if (!cx.can.fullRuntime || given !== undefined)
          decline(
            e,
            `a call of \`${e.operator}\`, a function with a rest parameter: records compile on javascript only`
          );
        early = [
          restRecord(
            e,
            e.ops.map((op) =>
              isSymbol(op, 'Nothing')
                ? b.op('nothing', [], { lane: 'nothing', shape: [] })
                : cx.value(op)!
            )
          ),
        ];
        ops = [e];
      }
      if (
        early === undefined &&
        // A constructor function of a declared type, whose arguments
        // the interpreter lists (`listedArguments()`): `define()` reads
        // the `Listed` of each one.
        (listed !== undefined ||
          // The captures are read after these arguments (below).
          binding.captures !== undefined ||
          (cx.can.fullRuntime && sig.untypedAt.some(Boolean)) ||
          // A parameter `broadcastable<T>` of a point type `T`, which maps
          // over a list of points (`pointsMapAt()`).
          sig.params.some((_, i) => sig.pointsAt(i)) ||
          sig.params.some(
            (p) =>
              // A list of lists can carry a matrix proof at this call.
              ('specializeRows' in p && p.specializeRows) ||
              ('open' in p && p.open) ||
              ('whole' in p && p.whole) ||
              // A parameter that can hold a record (`held()`).
              ('record' in p && p.record !== undefined) ||
              // A parameter of an array type, which takes the IR type of
              // its argument, an array of its cells (`held()`).
              ('array' in p && p.array !== undefined) ||
              ('objectKey' in p && p.objectKey !== undefined) ||
              // A parameter that takes the shape of its argument, one
              // function per shape (`laneKey()`; CE-1652, step 4b).
              ('point' in p && p.point !== undefined) ||
              // A parameter of type `string`, one function per known
              // value (`held()`; CE-1652, step 4c), where the lowering
              // keeps the constants.
              (cx.keepsStrings &&
                p.lane === 'string' &&
                p.shape.length === 0) ||
              (!functions.has(binding.key) &&
                !cx.can.runtimeLengths &&
                p.shape[0] === 'run-time') ||
              // A list or a tuple, in a lowering that tracks the `Listed`
              // of its values: `define()` takes the `Listed` of the
              // argument, which a function of the host can receive
              // (CE-1967).
              (cx.trackListed && p.shape.length > 0)
          ))
      ) {
        // The stores of the record of compiled code of the function
        // literals among the arguments, after the last one (CE-1988).
        const stores = cx.recordStores();
        const lowerArgument = (op: Expression, i: number): V => {
          const p = sig.params[i];
          if (p?.lane === 'boxedList')
            return objectList(op, sig.declaredTypes[i]);
          if (
            cx.can.records &&
            isCharacter(op) &&
            sig.untypedAt[i] &&
            readsCharacterAsText(binding.literal.ops[0], sig.names[i])
          )
            return b.constant(op.string, 'string');
          // A literal of unequal widths would otherwise become a record.
          // For nonempty literals rowsArgument reads the actual cell lanes.
          // Keep fixed matrices at untyped parameters specialized by size.
          if (
            isFunction(op, 'List') &&
            op.nops > 0 &&
            openRows(sig, i) &&
            staticProves(op, 'list<list<number>>') &&
            readsRows(binding.literal.ops[0], sig.names[i])
          ) {
            const rows = lists.rowsArgument(op, 'real');
            return sig.untypedAt[i]
              ? rows
              : (lists.matrixRows(e, rows) ?? rows);
          }
          const holds =
            cx.can.fullRuntime &&
            p !== undefined &&
            'record' in p &&
            p.record === true;
          if (!holds) {
            const v = argument(
              op,
              rowsAt(sig, i, op) ||
                (openRows(sig, i) && sig.declaredTypes[i] === 'collection')
                ? 'rows'
                : p?.lane,
              sig.declaredTypes[i],
              listed
            );
            // A computed matrix can have a more precise shape than the
            // expression's static type. At a whole collection parameter,
            // bind its rows as wholeRows() does, keeping the width.
            return p &&
              'point' in p &&
              p.point === 'collection' &&
              openRows(sig, i) &&
              cx.freeMatrix(v)
              ? cx.rowsOfMatrix(v)
              : v;
          }
          // A function value at such a parameter: the value of the engine
          // that the function passes on to a function of the host, one
          // function per value (`held()`; CE-1911).
          // A parameter of no stated type or of type `any` can hold Nothing.
          if (isSymbol(op, 'Nothing'))
            return b.op('nothing', [], { lane: 'nothing', shape: [] });
          const lowered = () => {
            const given = cx.engineArgument(op);
            if (given !== undefined) return given;
            // An open parameter can hold a record or bind a table
            // whole. Read the latter as rows just as for a list parameter.
            const lane =
              openRows(sig, i) && rowsAt(sig, i, op) ? 'rows' : p.lane;
            const v = argument(op, lane, sig.declaredTypes[i], listed, true);
            // A sum (`IRType.arms`) that the parameter does not hold
            // (`held()`: a union that the static type of the argument does
            // not prove).
            if (type(v).lane === 'sum' && held(p, v, op) === undefined)
              decline(
                op,
                `an argument of \`${e.operator}\` of type \`${typeToString(type(v), -1)}\`, known only when the code runs, for a parameter that does not hold it`
              );
            return openRows(sig, i) && cx.freeMatrix(v)
              ? cx.rowsOfMatrix(v)
              : v;
          };
          return binding.declared !== undefined &&
            'union' in p &&
            p.union !== undefined &&
            copyOnly(binding).has(i)
            ? records.copying(op, lowered)
            : lowered();
        };
        const first = e.ops.map((op, i) =>
          cx.readsLate(op) ? undefined : lowerArgument(op, i)
        );
        early = e.ops.map((op, i) => first[i] ?? lowerArgument(op, i));
        stores();
      }
      // The interpreter lists an argument after it evaluated all of them:
      // with an effect in one of them, no argument is taken as listed
      // (`listedByConstructor()` of `lower.ts`).
      if (b.changes() > before) listed?.taken.clear();
      const lowered = early;
      // A point, or a list of points, at a parameter declared
      // `broadcastable<A | B>`: the static type of the argument must prove
      // that each point is an arm of the union, as the interpreter checks
      // it (`(1, 2)` at `number | tuple<real, real, real>` is an
      // `incompatible-type` error); no test of a shape is emitted (R4;
      // CE-2239).
      if (given === undefined && lowered !== undefined && !sig.rest)
        e.ops.forEach((op, i) => {
          const d = sig.declaredTypes[i];
          const u =
            typeof d === 'object' && d.kind === 'broadcastable'
              ? present(d.elements)
              : undefined;
          const axis = cx.tuples.get(lowered[i]);
          if (
            typeof u !== 'object' ||
            u.kind !== 'union' ||
            axis === undefined ||
            isSubtype(
              op.type.type,
              axis === 0 ? u : { kind: 'list', elements: u }
            )
          )
            return;
          decline(
            op,
            `an argument of \`${e.operator}\` of type \`${engineTypeToString(op.type.type)}\` for the parameter \`${sig.names[i]}\` of type \`${engineTypeToString(d)}\`, whose static type does not prove ${axis === 0 ? 'a point' : 'points'} of an arm of the union`
          );
        });
      // A list of points at a parameter `broadcastable<T>` of a point type
      // `T`: the call maps, one point per call, zipped with the lists at the
      // other `broadcastable<T>` parameters; each other argument is bound
      // whole (`mapOver()`).
      if (
        given === undefined &&
        lowered !== undefined &&
        !sig.rest &&
        lowered.some((v, i) => sig.pointsAt(i) && cx.tuples.get(v) === 1)
      ) {
        checkMappedArguments(
          e,
          lowered,
          (i) => sig.mapsAt(i, false) && !sig.pointsAt(i),
          'points'
        );
        return mapOver(
          e,
          binding,
          [...(functions.get(binding.key)?.values() ?? [])].some((f) =>
            lowering.has(f)
          ),
          lowered,
          (i) => {
            const v = lowered[i];
            if (sig.pointsAt(i) && cx.tuples.get(v) === 1) return 'points';
            return type(v).shape.length > 0 &&
              !cx.tuples.has(v) &&
              sig.mapsAt(i, false)
              ? 'list'
              : undefined;
          }
        );
      }
      // A list of elements of two lanes (a record, `lower.ts`) at a
      // parameter that the interpreter maps over a list: the interpreter
      // maps the function over the elements, the parameter would hold the
      // record whole. A tuple binds whole. A list of records of one record
      // type there: the call maps, one record per call (`mapOver()`).
      const listAt = (i: number): boolean => {
        const s = e.ops[i]?.type.type;
        // (Not the elements that `mapOver()` gives, `given`.)
        return (
          given === undefined &&
          lowered !== undefined &&
          type(lowered[i]).lane === 'record' &&
          sig.mapsAt(i, false) &&
          (s === 'list' || (typeof s === 'object' && s.kind === 'list'))
        );
      };
      if (lowered !== undefined && !sig.rest) {
        e.ops.forEach((op, i) => {
          if (listAt(i) && type(lowered[i]).shape.length === 0)
            decline(
              op,
              `a list of elements of two types given to the parameter \`${sig.names[i]}\` of \`${e.operator}\`, which maps over a list (the interpreter maps the function over the list)`
            );
        });
        if (e.ops.some((_, i) => listAt(i)))
          return mapOver(
            e,
            binding,
            [...(functions.get(binding.key)?.values() ?? [])].some((f) =>
              lowering.has(f)
            ),
            lowered,
            (i) => (listAt(i) ? 'list' : undefined)
          );
      }
      // The captures of the function and of the function values among its
      // arguments are more arguments, read here, after the others. A call
      // that `mapOver()` makes has them in `given`.
      const declaredCount = sig.names.length;
      const passed =
        early === undefined
          ? []
          : passedCaptures(
              cx.closures,
              binding.captures?.(),
              early.slice(0, declaredCount)
            );
      if (passed.length > 0) {
        if (sig.rest)
          decline(
            e,
            `a call of \`${e.operator}\`, a function with a rest parameter, with a function that reads \`${passed[0].name}\`, a name of the compiled code`
          );
        sig = withCaptures(sig, passed);
        ops = [...ops, ...passed.map((c) => c.op)];
        operands = ops;
        if (early!.length === declaredCount)
          early = [...early!, ...passed.map((c) => c.v)];
      }
      // A call in the body being lowered (a recursive call) calls that IR
      // function, whatever its reader (`tells`); another call calls the one
      // for its kind of reader (`define()`). An argument can hold the first
      // call of the same function.
      const variants = functions.get(binding.key);
      // A call while a function of the binding is being lowered, before a
      // function of another record type would be lowered for it.
      checkCycle(
        e,
        [...(variants?.values() ?? [])].filter((f) => lowering.has(f)),
        sig,
        early,
        operands
      );
      let lane = laneKey(sig, early, operands, e.operator, listedAt);
      // A list of lists of integers of fixed lengths calls the function of
      // rows of reals when no function of its own lane exists: that
      // function takes integer cells (`checkRows()`).
      const has = (k: string) =>
        variants !== undefined &&
        [k, k + '?', k + 'n'].some((x) => variants.has(x));
      if (!has(lane)) {
        const real = laneKey(sig, early, operands, e.operator, listedAt, true);
        if (real !== lane && has(real)) lane = real;
      }
      const both = variants?.get(lane);
      fn = variants?.get(lane + '?') as UserFunction;
      if (fn === undefined)
        if (variants?.get(lane + 'n') === both)
          fn =
            both ??
            define(
              e,
              binding.key,
              binding.literal,
              sig,
              early,
              nanForAbsent,
              binding.declared,
              listedAt,
              passed,
              operands
            );
        else {
          const nan = nanForAbsent();
          fn =
            variants?.get(lane + (nan ? 'n' : '')) ??
            define(
              e,
              binding.key,
              binding.literal,
              sig,
              early,
              () => nan,
              binding.declared,
              listedAt,
              passed,
              operands
            );
        }
    }
    // A recursive call without a binding takes the pending function
    // directly, bypassing the specialization key.
    if (fn.effectsOnly && !discard)
      decline(e, 'a recursive call that reads a discarded loop result');
    if (lowering.has(fn)) {
      checkCycle(e, [fn], undefined, early);
      fn.recursive.push([e, nanForAbsent]);
    }
    if (ops.length !== fn.params.length)
      decline(e, `\`${e.operator}\` with ${e.nops} arguments`);
    // A call back to a lane of the function that another lane of it hides
    // (a body of the complex lane that calls the real one, still being
    // lowered): its inputs are not settled yet.
    if (lowering.has(fn) && pending.get(e.operator) !== fn)
      decline(
        e,
        `a recursive call of \`${e.operator}\` between the lanes of its parameters`
      );
    // Each argument is lowered once, in order; `mapped`, a list at a
    // parameter where the call maps (`listMapsAt()`, `mapOver()`).
    const values: V[] = [];
    let mapped = false;
    // The positions that can receive a list at this call, from the static
    // types of the arguments: a parameter at another one receives a scalar
    // (`listMapsAt()`).
    const listArgs = listPositions(operands);
    const args = ops.flatMap((op, i) => {
      const p = fn.params[i];
      // Check all calls, even those mapped over an earlier argument.
      // A recursive call can precede the search that needs the proof.
      const literal = fn.numericLiterals[i];
      if (literal && literal.argument !== op) {
        // The same body serves later calls and recursive back edges.
        if (literal.scales)
          for (const scale of literal.scales)
            if (!exactScale(op, scale))
              decline(op, 'a call without an exact scaled integer');
        if (literal.search && !lists.searchLiteral(op, p.shape.length === 1))
          decline(
            op,
            'a call without literal double arguments for a numeric search'
          );
        if (!literal.search) literal.argument = undefined;
      }
      values.push(
        early?.[i] ??
          argument(
            op,
            p?.lane,
            // A self-call may have no binding at the call site. Its
            // parameter already carries the declared tree reference.
            p?.lane === 'held'
              ? p.type?.proven
              : binding === undefined
                ? undefined
                : signatureOf(e, binding).declaredTypes[i]
          )
      );
      // A list (not a point) that the parameter would take whole, where
      // the interpreter maps the function over it (`listMapsAt()`).
      const axis = cx.tuples.get(values[i]);
      if (
        p.shape.length > 0 &&
        axis !== 0 &&
        type(values[i]).shape.length > 0 &&
        fn.mapsAt(i, axis === 1)
      )
        decline(
          op,
          `a list argument of \`${e.operator}\` that the parameter ${i + 1}, a list or a point, would take whole (the interpreter maps the function over the list)`
        );
      if (mapped) return [];
      values[i] = checkRows(e, op, values[i], p, i + 1);
      const v = cx.widen(values[i], p.lane);
      const t = type(v);
      if (
        p.tuple === 0 &&
        p.taken !== undefined &&
        (cx.tuples.get(v) !== 0 || t.shape[0] !== p.shape[0])
      )
        decline(
          op,
          `an argument of \`${e.operator}\` of another shape than at its first call: the parameter \`${p.taken}\` is a point of ${p.shape[0]} numbers (\`${typeToString(t, cx.tuples.get(v) ?? -1)}\` here)`
        );
      if (
        p.tuple === 1 &&
        p.taken !== undefined &&
        (cx.tuples.get(v) !== 1 ||
          t.shape.length !== 2 ||
          t.shape[1] !== p.shape[1])
      )
        decline(
          op,
          `an argument of \`${e.operator}\` of another shape than at its first call: the parameter \`${p.taken}\` is a list of points of ${p.shape[1]} numbers (\`${typeToString(t, cx.tuples.get(v) ?? -1)}\` here)`
        );
      if (
        p.taken !== undefined &&
        typeof p.shape[0] === 'number' &&
        t.shape.length > 0 &&
        t.shape[0] !== p.shape[0]
      )
        decline(
          op,
          `an argument of \`${e.operator}\` of another length than at its first call: the list parameter \`${p.taken}\` has the length ${p.shape[0]} of that call (${typeof t.shape[0] === 'number' ? `\`${typeToString(t, -1)}\`` : 'a list of no stated length'} here${cx.can.runtimeLengths ? '' : '; a target without run-time lengths'})`
        );
      if (p.shape.length > 0 && t.shape.length === 0)
        decline(
          op,
          `a scalar argument of \`${e.operator}\` for the parameter ${i + 1}, a list or a point`
        );
      // A list parameter of a run-time length reads the argument's length.
      const n = t.shape[0];
      const length =
        p.shape[0] !== 'run-time' || n === undefined
          ? []
          : [typeof n === 'number' ? b.constant(n, 'integer') : n.v];
      const declared = parameterType(p, t);
      if (p.shape.length === 0 && t.shape.length > 0) {
        // A list at a parameter of scalar shape where the call does not map
        // (`listMapsAt()`): the interpreter binds it whole (no stated type)
        // or refuses it (a declared type).
        if (!fn.mapsAt(i, false, listArgs))
          decline(
            op,
            `a list argument of \`${e.operator}\` that the scalar parameter ${i + 1} would take (the interpreter binds the list whole)`
          );
        // A tuple binds whole.
        if (cx.tuples.has(v))
          decline(
            op,
            `a list argument of \`${e.operator}\` (the interpreter maps the function over the list)`
          );
        mapped = true;
        return [];
      }
      // A tuple argument for a tuple parameter only.
      // A pending recursive call may bypass lane selection. Function
      // values all use the same placeholder lane, even for different bodies.
      if (declared.engine !== t.engine)
        decline(op, `a different function argument for \`${e.operator}\``);
      const proof = fn.precision[i];
      if (proof && !machinePrecision(op)) {
        // A recursive call can precede the N that needs this proof.
        proof.valid = false;
        if (proof.used)
          decline(
            op,
            `a call of \`${e.operator}\` without the required literal precision`
          );
      }
      if (!matchesParameter(v, p, declared))
        decline(
          op,
          `an argument of \`${e.operator}\` that is not \`${typeToString(declared, p.tuple ?? -1)}\``,
          typeMismatch(
            typeToString(declared, p.tuple ?? -1),
            typeToString(t, cx.tuples.get(v) ?? -1),
            // A complex value at a real parameter of the same shape (not an
            // input with no type, which the complex mode reads as complex).
            t.lane === 'complex' &&
              !isUntyped(op.type.type) &&
              isSubLane(declared.lane, 'real') &&
              cx.tuples.get(v) === p.tuple &&
              sameShape(t.shape, declared.shape)
              ? LANE_MISMATCH
              : OUTSIDE_PROFILE
          )
        );
      // A parameter that holds a proven real (`realAt()`): an argument that
      // proves less revokes the proof, or declines where a static type of
      // the body has relied on it (CE-2104).
      const real = fn.real[i];
      if (
        real !== undefined &&
        cx.realParams.has(real) &&
        !provesReal(values[i], op, real) &&
        !cx.revokeReal(real)
      )
        decline(
          op,
          `an argument of \`${e.operator}\` of type \`${engineTypeToString(cx.staticType(op))}\`, where the function lowered for its first call relies on a real at the parameter ${i + 1}`
        );
      // A function lowered for a listed argument (`Listed`) takes a
      // listed argument only, in a lowering that tracks it.
      if (
        cx.trackListed &&
        !coversListed(listedAt(values[i]), fn.paramsListed[i] ?? false)
      )
        decline(
          op,
          `an argument of \`${e.operator}\` that the interpreter can hold as a lazy collection where the argument of its first call is a \`List\` or a \`Tuple\` literal`
        );
      // The function lowered for a known string (`held()`) takes that
      // string only: a recursive call, which takes the function being
      // lowered, with another string declines (`isSubType()` does not
      // compare the constant of a string).
      if (declared.constant !== undefined && cx.known(v) !== declared.constant)
        decline(
          op,
          `an argument of \`${e.operator}\` that is not the string \`"${declared.constant}"\` of the function being lowered`
        );
      return [...length, v];
    });
    if (mapped) {
      if (fn.effectsOnly)
        decline(e, 'a mapped call with a discarded loop result');
      checkMappedArguments(
        e,
        values,
        (i) => fn.params[i].shape.length === 0 && fn.mapsAt(i, false),
        'list'
      );
      return mapOver(e, binding, lowering.has(fn), values, (i) =>
        type(values[i]).shape.length > 0 && fn.params[i].shape.length === 0
          ? 'list'
          : undefined
      );
    }
    // A call of a function whose body is being lowered (on a cycle of
    // calls) with no declared result assumes a real scalar, which
    // `define()` checks against the body; a declared list or tuple result
    // is the type of the call, which `define()` checks against the body;
    // a list or tuple result of no stated type declines.
    let result:
      | {
          lane: Lane;
          shape: readonly (Length | 'run-time')[];
        }
      | undefined = fn.result;
    // A colour result has the space of the body (`define()`), which a call
    // in the body does not know yet.
    if (result?.lane === 'color' && fn.result?.space === undefined)
      decline(
        e,
        `a recursive call of \`${e.operator}\`, a function with a colour result`
      );
    if (result === undefined && fn.list) {
      if (fn.declared === undefined)
        decline(
          e,
          `a recursive call of \`${e.operator}\`, a function with a list or tuple result of no stated type`
        );
      if (fn.declared.shape.length === 2 && fn.declared.tuple === undefined)
        decline(
          e,
          `a recursive call of \`${e.operator}\` with a matrix result`
        );
      fn.assumed ??= e;
      result = fn.declared;
    }
    if (result === undefined) {
      fn.guess = e;
      // The bigint mode has no real lane: the call assumes an integer.
      result = fn.result = {
        lane: cx.can.numbers === 'bigint' ? 'integer' : 'real',
        shape: [],
      };
    }
    // A call of a function being lowered, in its own body, passes the
    // inputs when the body is lowered (`define()`); in another body (a
    // cycle of calls), none: it declines when the function reads one
    // (`capture()`).
    const cyclic = pending.get(e.operator) === fn;
    const self = cyclic && cx.inFunction === e.operator;
    if (cyclic && !self) {
      if (fn.inputs.length > 0)
        decline(
          e,
          `a recursive call of \`${e.operator}\`, which reads the input \`${fn.ir.paramNames[fn.own]}\` (a function on a cycle of calls through another function reads no input)`
        );
      fn.called = true;
    }
    // The inputs that the body reads, read here (`free()`).
    const inputs = (self ? [] : fn.inputs).flatMap((t, j) => {
      const k = fn.inputAt[j];
      const p = type(fn.ir.body.params[k]);
      const v = cx.widen(
        cx.free(e, fn.ir.paramNames[k], t, fn.defs[j]),
        p.lane
      );
      // An input of a run-time length (`capture()`): its length, then the
      // list, of the same rank and tuple mark.
      const sized = k > 0 && fn.ir.lengthOf[k - 1];
      const n = type(v).shape[0];
      const expected =
        sized && n !== undefined ? withShape(p, [n, ...p.shape.slice(1)]) : p;
      if (
        !isSubType(type(v), expected) ||
        (sized && cx.tuples.get(v) !== cx.tuples.get(fn.ir.body.params[k]))
      )
        decline(
          e,
          `the input \`${fn.ir.paramNames[k]}\` that \`${e.operator}\` reads is not \`${typeToString(p, -1)}\` here`
        );
      if (!sized) return [v];
      return [typeof n === 'number' ? b.constant(n, 'integer') : n!.v, v];
    });
    // A list result of a run-time length: its length is a result of the
    // call before it, the length of the returned list.
    const n = result.shape[0];
    const outs =
      typeof n === 'object' || n === 'run-time'
        ? [b.newValue({ lane: 'integer', shape: [] })]
        : [];
    const out = b.newValue(
      outs.length > 0
        ? withShape(result as IRType, [
            { v: outs[0] },
            ...(result.shape.slice(1) as Length[]),
          ])
        : (result as IRType)
    );
    const all = [...args, ...inputs];
    if (self) fn.self.push(all);
    const output = (v: V): V => {
      if (optionalOutput && type(v).lane === 'sum') {
        // Missing uses NaN inside the function. Only a string or flat
        // list can be present, so the number arm is unambiguous here.
        const t = type(v);
        if (
          t.shape.length ||
          t.arms?.length !== 2 ||
          !t.arms.some((a) => a.lane === 'real' && a.shape.length === 0) ||
          !t.arms.some((a) => a.shape.length === 1 || a.lane === 'string')
        )
          decline(e, 'an optional result without a single string or list arm');
        return b.op('sum.output', [v], t);
      }
      return v;
    };
    // A function that writes a variable of the engine (CE-1776): the
    // record of its value and of the new value of each variable, which
    // rebinds the variable here, in the order of the program.
    if (fn.writes.length > 0) {
      const host = cx.stateOf(fn.key).host;
      const writes =
        host === undefined
          ? `which assigns the variable \`${fn.writes[0]}\` of the engine`
          : `which calls the function \`${host}\` of the host, in a function that assigns the variable \`${fn.writes[0]}\` of the engine`;
      if (lowering.has(fn))
        decline(e, `a recursive call of \`${e.operator}\`, ${writes}`);
      if (mapping)
        decline(
          e,
          `a call of \`${e.operator}\` that maps over a list, ${writes}`
        );
      const r = b.newValue(type(fn.ir.body.yields[0]));
      b.emit({ k: 'call', outs: [r], fn: fn.ir.name, args: all });
      fn.writes.forEach(
        (n, k) => (cx.stateWrite(e, n).v = cx.field(e, r, k + 1))
      );
      const v = cx.field(e, r, 0);
      if (fn.listed !== undefined) cx.listed.set(v, fn.listed);
      return output(v);
    }
    b.emit({ k: 'call', outs: [...outs, out], fn: fn.ir.name, args: all });
    // A completed body can return a parameter's length unchanged, even
    // through another call. Substitute this call's argument, or retain
    // a constant already proved by a nested call. No other length value
    // of the body is meaningful in the caller.
    const completed =
      cx.can.fullRuntime &&
      !lowering.has(fn) &&
      fn.recursive.length === 0 &&
      !fn.guess &&
      !fn.assumed;
    if (completed && fn.value !== undefined) {
      if (isRecord(type(out)) && !isUntyped(e.type.type))
        recordResults.set(out, e.type.type);
      if (provenInteger(cx, fn.value)) cx.integerResults.add(out);
      if (cx.listValues.has(fn.value)) cx.listValues.add(out);
      const proof = cx.tupleProofs.get(fn.value);
      if (proof !== undefined) cx.tupleProofs.set(out, proof);
      if (proof === 'record') records.forwardWidths(fn.value, out);
    }
    if (completed && typeof n === 'object') {
      const source = lengthSource(n.v);
      const k = fn.ir.body.params.indexOf(source);
      if (k >= 0 && fn.ir.lengthOf[k])
        forwardedLengths.set(outs[0], lengthSource(all[k]));
      else if (cx.constant(source) !== undefined)
        forwardedLengths.set(outs[0], source);
    }
    // A list of lists of run-time length (CE-1736): read row by row, of the
    // lane of the elements of the body.
    const rows =
      result.lane === 'rows' && fn.value !== undefined
        ? cx.rowsElements.get(fn.value)
        : undefined;
    if (rows !== undefined) {
      cx.rowsParams.add(out);
      cx.rowsElements.set(out, rows);
      // Only the proof crosses the call. The width value belongs to
      // the callee, so read it from the returned rows in this scope.
      if (completed && fn.value !== undefined && cx.rowWidths.has(fn.value))
        cx.rowWidths.set(out, b.op('rows.width', [out], scalarType('integer')));
      if (completed && fn.value !== undefined && provesMatrix(fn.value))
        cx.matrixValues.add(out);
    }
    const axis =
      fn.ir.body.yields.length > 0
        ? cx.tuples.get(fn.value!)
        : fn.declared?.tuple;
    if (axis !== undefined) cx.tuples.set(out, axis);
    if (fn.listed !== undefined) cx.listed.set(out, fn.listed);
    return output(out);
  };

  /** The call `e` of the arguments `args`, some of them lists that the
   *  call maps over (`maps`): a flat list at a parameter of scalar shape
   *  (`'list'`), a list of points at a point parameter (`'points'`). As
   *  the interpreter maps it, a build of the calls of the elements at each
   *  index, zipped, and of the other arguments, bound whole. The lists
   *  are of one length (lists of different lengths give
   *  `incompatible-dimensions`), and the result of the function is a
   *  scalar or a point. `recursive`: a call of a function being lowered. */
  const mapOver = (
    e: Fn,
    binding: { key: object; literal: Fn } | undefined,
    recursive: boolean,
    args: V[],
    maps: (i: number) => 'list' | 'points' | undefined
  ): V => {
    if (recursive)
      decline(e, `a list argument of a recursive call of \`${e.operator}\``);
    const sources = args.map((v, i) => {
      const t = type(v);
      const how = maps(i);
      if (how === undefined) return undefined;
      if (how === 'list' && (t.shape.length > 1 || cx.tuples.has(v)))
        decline(
          e,
          `a list argument of \`${e.operator}\` that is not a flat list (the compiled map takes a flat list only)`
        );
      return lists.listSource(v);
    });
    // A list that the body reads only in a branch of a conditional: the
    // interpreter compares its length with the others only where an
    // element selects the branch, and a check before the loop would throw
    // where the interpreter has a value. The lengths must be one value or
    // equal constants (`branchOnlyParameters()`).
    if (binding !== undefined && sources.filter((s) => s).length > 1) {
      const branchOnly = branchOnlyParameters(
        binding.literal,
        e.operatorDefinition?.signature?.type ?? e.valueDefinition?.type?.type
      );
      const ns = sources.flatMap((s) => (s === undefined ? [] : [s.length]));
      const settled = (n: V) =>
        n === ns[0] ||
        (lists.knownLength(n) !== undefined &&
          lists.knownLength(n) === lists.knownLength(ns[0]));
      if (
        sources.some((s, i) => s !== undefined && branchOnly[i] === true) &&
        !ns.every(settled)
      )
        decline(
          e,
          `list arguments of \`${e.operator}\` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)`
        );
    }
    const length = lists.broadcastLength(
      e,
      sources.filter((s) => s !== undefined)
    );
    const index = { length, at: (k: V) => k };
    return lists.over(
      e,
      index,
      '',
      (k) => {
        const outer = mapping;
        let out: V;
        try {
          const given = args.map((v, i) => sources[i]?.at(k) ?? v);
          mapping = { args, given };
          out = call(e, binding, given);
        } finally {
          mapping = outer;
        }
        if (type(out).shape.length > 0 && cx.tuples.get(out) !== 0)
          decline(
            e,
            `a list argument of \`${e.operator}\`, whose result is not a scalar or a point (the interpreter gives a list of lists)`
          );
        return out;
      },
      false,
      e
    );
  };

  /** The input `name` of the engine type `t` that the body of the function
   *  being lowered reads, as the type `read` (`readAs()` of `lower.ts`), in
   *  the binding `def`: a parameter after its own, which each call passes.
   *  `hidden`: a parameter of the function has the name, so the input is
   *  not a name of the body's frame (`UserFunction.hidden`). `given`: the
   *  IR type of the input, an array that a name holds (`lower-arrays.ts`). */
  const capture = (
    e: Expression,
    name: string,
    t: Type,
    read = t,
    def?: BoxedValueDefinition,
    hidden = false,
    given?: IRType
  ): V => {
    const fn = pending.get(cx.inFunction!)!;
    const known = hidden ? fn.hidden.get(name) : undefined;
    if (known !== undefined) return known;
    if (fn.called)
      decline(
        e,
        `a recursive call of \`${fn.ir.source}\`, which reads the input \`${name}\` (a function on a cycle of calls through another function reads no input)`
      );
    // A scalar, or a list or a tuple (a point) of reals or integers of a
    // stated length, or a list of lists of two lengths not stated (the lane
    // `rows`, as a parameter of that type; the entry's input, which each
    // call passes, declines it on a target or in a mode without the lane).
    const ir =
      given ??
      (cx.can.numbers !== 'interval' && cx.rowsElementLane(read) !== undefined
        ? { lane: 'rows' as const, shape: [] }
        : // A colour input: the sRGB colour that the entry reads (CE-1952).
          cx.can.numbers === 'double' && read === 'color'
          ? COLOR_INPUT
          : tupleOrInputType(isUntyped(read) ? 'unknown' : read, cx.wide));
    // A list of numbers, or of points of a stated length, of a run-time
    // length, on a target that has run-time lengths (a `local` reference of
    // the option `references`, CE-2100): a parameter of its length, then
    // the list, as a list parameter of a run-time length takes it.
    const points = tupleAxis(read) === 1;
    const runtime =
      ir !== undefined &&
      ir.lane !== 'rows' &&
      cx.can.fullRuntime &&
      ir.shape[0] === 'run-time' &&
      (ir.lane === 'real' || ir.lane === 'integer') &&
      (ir.shape.length === 1 ||
        (points && ir.shape.length === 2 && typeof ir.shape[1] === 'number'));
    if (
      ir === undefined ||
      (!runtime &&
        (ir.shape.length > 1 ||
          (ir.shape.length === 1 &&
            (ir.shape[0] === 'run-time' || ir.lane === 'boolean'))))
    )
      decline(
        e,
        `the function \`${fn.ir.source}\` reads the input \`${name}\` of type \`${engineTypeToString(t)}\`, which is not a scalar or a list of numbers of a stated length`,
        hasUnsettledShape(t) ? UNSETTLED_SHAPE : undefined
      );
    // Its length is a parameter of the body: an arm that first reads the
    // input does not make it (`If` with no else, CE-3032).
    const length = runtime
      ? param(fn.ir, name, { lane: 'integer', shape: [] }, true)
      : undefined;
    if (length !== undefined) cx.inputLengths.add(length);
    const v =
      length !== undefined
        ? param(fn.ir, name, {
            lane: ir.lane,
            shape: [{ v: length }, ...(ir.shape.slice(1) as number[])],
          })
        : param(fn.ir, name, ir as IRType);
    if (runtime && points) cx.tuples.set(v, 1);
    if (ir.lane === 'rows') {
      cx.rowsParams.add(v);
      cx.rowsElements.set(v, cx.rowsElementLane(read)!);
      // A matrix input: the length of its rows, at the start of the body.
      if (isFreeMatrix(read)) {
        cx.matrixValues.add(v);
        cx.rowWidths.set(
          v,
          b.entryOp('rows.width', [v], scalarType('integer'))
        );
      }
    }
    if (tupleAxis(t) === 0 && ir.lane !== 'record') cx.tuples.set(v, 0);
    fn.inputs.push(t);
    fn.inputAt.push(fn.ir.body.params.length - 1);
    fn.defs.push(def);
    if (hidden) fn.hidden.set(name, v);
    else cx.frames[0].names.set(name, { v, role: 'input' });
    return v;
  };

  return {
    call,
    capture,
    rowsArgument,
    checkRows,
    matchesParameter,
    flatNumericList,
    /** The function literal `literal` that `Apply` applies at `e`, boxed
     *  again in the scope that holds it with each parameter `i` where
     *  `args[i]` is a type declared `any` (CE-2876), as `asAny()` boxes
     *  the literal of a named function. `args[i]` is the static type of
     *  the argument, which proves the stated union: `x is T` of the
     *  parameter is decided by it (`Lowering.appliedParams`). `undefined`
     *  when the copy is not the same program. */
    retypeApplied: (
      e: Fn,
      literal: Fn,
      args: readonly (Type | undefined)[]
    ): Fn | undefined => {
      const copy = retype(
        e,
        undefined,
        literal,
        args.map((t) => (t === undefined ? undefined : 'any')),
        args.map((t) => (t === undefined ? undefined : handlerType(t)))
      );
      args.forEach((t, i) => {
        const p = copy?.ops[i + 1];
        const a = isFunction(p, 'Optional') ? p.ops[0] : p;
        const d = isFunction(a, 'Typed') ? a.ops[0].valueDefinition : undefined;
        if (t !== undefined && d !== undefined) cx.appliedParams.set(d, t);
      });
      return copy;
    },
    /** Whether `e`, which has no user binding of its own, is a recursive
     *  call of a function being lowered: its head is bound to the
     *  definition of that function, or it is a free call head
     *  (`isFreeCallHead()`) whose name resolves to it. A call bound to the
     *  library is not one; a call of that name with another binding
     *  declines. */
    recursive: (e: Fn): boolean => {
      const fn = pending.get(e.operator);
      if (fn === undefined || cx.isLibrary(e)) return false;
      if (e.valueDefinition === fn.key || e.operatorDefinition === fn.key)
        return true;
      // A free call head (`isFreeCallHead()`) reads its home chain.
      const resolved = isFreeCallHead(e) ? freeBinding(e) : undefined;
      if (
        resolved !== undefined &&
        ('operator' in resolved
          ? resolved.operator === fn.key
          : resolved.value === fn.key)
      )
        return true;
      decline(
        e,
        `a call of \`${e.operator}\` whose binding is not the function \`${e.operator}\` being compiled`
      );
    },
    /** The effect of the IR function `name`. Of a function being lowered:
     *  `may-fail` when the assumption is optimistic (the floor of a
     *  function on a cycle of calls, `functionEffects()`), which
     *  `checkAssumed()` checks, else `effectful`. */
    effect: (name: string): Effect => {
      let open = false;
      for (const f of lowering) if (f.ir.name === name) open = true;
      if (!open) return settled.get(name) ?? 'effectful';
      if (!assumption.optimistic) return 'effectful';
      assumption.assumed = true;
      assumed.add(name);
      return 'may-fail';
    },
    /** Decline when the final effect of a function that a call took as
     *  `may-fail` while it was lowered (`effect()`) is `effectful`, or is
     *  not known: the lowering relied on an effect below the final one. */
    checkAssumed: (root: Expression, functions: readonly IRFunction[]) => {
      if (assumed.size === 0) return;
      const effects = functionEffects(cx.rows, functions);
      for (const name of assumed)
        if ((effects.get(name) ?? 'effectful') === 'effectful') {
          assumption.refuted = true;
          decline(
            root,
            `a call of the function \`${name}\` while it is lowered, taken as changing no state, where the function has an effect`
          );
        }
    },
    // Before inlining or folding, a converted list can go only to a
    // parameter read by indexing. Its elements can be searched directly
    // or by one helper such as isDigit. Length is a separate IR value.
    checkCharacterLists: (
      root: Expression,
      functions: readonly IRFunction[]
    ) => {
      if (!characterLists.size) return;
      const bodies = new Map(functions.map((f) => [f.name, f.body]));
      const safe = (i: Instr, k: number): boolean => {
        if (i.k !== 'call') return false;
        const body = bodies.get(i.fn)!;
        const elements = new Set<V>();
        const list = new Set([body.params[k]]);
        const indexed = readsOnly(body, list, (read, n) => {
          if (
            read.k !== 'op' ||
            n !== 0 ||
            (read.op !== 'text.at' && read.op !== 'text.elem')
          )
            return false;
          elements.add(read.out);
          return true;
        });
        if (!indexed) return false;
        return readsOnly(body, elements, (use, n) => {
          if (use.k !== 'call') return searchNeedle(use, n);
          const helper = bodies.get(use.fn)!;
          return readsOnly(helper, new Set([helper.params[n]]), searchNeedle);
        });
      };
      for (const f of functions)
        if (!readsOnly(f.body, characterLists, safe))
          decline(root, 'a boxed character list used outside a text search');
    },
    /** The count of the lowerings of a function begun. */
    begun: () => begun,
    /** The user function of `binding`, called by `e`, declares the result
     *  `nothing` (CE-1652, step 5). */
    declaresNothing: (
      e: Fn,
      binding: { key: object; literal: Fn; implementation?: boolean }
    ): boolean => signatureOf(e, binding).nothing,
    /** The result of the call `e` of a user function whose inferred result
     *  is the type of the answer of a host's `compile` handler for the value
     *  of its body (`answeredResult()`, CE-3046), for the `typeOf` that a
     *  host's handler asks about `e`. `undefined` for any other node, for a
     *  call that can give a list at a parameter of no stated type or at a
     *  `broadcastable` one, and while the signature of that function is
     *  computed (a handler of its body that asks about a call of it). */
    answeredCallType: (e: Fn): Type | undefined => {
      try {
        const binding = userBinding(e);
        if (binding === undefined || binding.declared !== undefined) return;
        if (answering.has(binding.key)) return;
        const sig = signatureOf(e, binding);
        if (sig.rest || !sig.inferredResult) return undefined;
        // With a parameter of a stated union type, the answer is the one for
        // the copy of the call (`asAny()`), selected here by the static types
        // of the arguments. An argument of the static type `integer` selects
        // the copy for an integer, also where the code holds its value as a
        // real and calls the copy for a real: both answers have the same
        // value. An argument whose type selects no copy gives no answer.
        const unions = sig.params.map((p) => 'asAny' in p && p.asAny === true);
        let called = sig;
        if (unions.some((x) => x)) {
          if (!hasHostHandler(binding.literal.ops[0])) return undefined;
          const given = unions.map((union, i) =>
            union && e.ops[i] !== undefined
              ? typeGivenParameters(e.ops[i], cx.handlerTypes)
              : undefined
          );
          const settled = (t: Type | undefined) =>
            t !== undefined &&
            !isUntyped(t) &&
            !(typeof t === 'object' && t.kind === 'union');
          if (unions.some((union, i) => union && !settled(given[i])))
            return undefined;
          // `undefined` for a tuple, as in `asAny()`.
          const types = given.map((t) =>
            t === undefined ? undefined : handlerType(t)
          );
          const copy = retype(
            e,
            binding.key,
            binding.literal,
            unions.map((union) => (union ? 'any' : undefined)),
            types
          );
          if (copy !== undefined)
            called = signatureOfCopy(e, binding.key, copy);
        }
        if (!called.answered) return undefined;
        // `r` is the result of one call of scalars: a list at a parameter
        // that maps it, or at one of no stated type (which maps it or binds
        // it whole), gives another value.
        const maps = callMapsAt(e, binding.literal);
        const scalars = e.ops.every(
          (op, i) =>
            !(sig.untypedAt[i] || maps(i)) || cannotHoldAList(op.type.type)
        );
        return scalars ? called.r : undefined;
      } catch (error) {
        if (error instanceof Error && error.name === 'CancellationError')
          throw error;
        return undefined;
      }
    },
    /** The function being lowered that the recursive call `e` reaches
     *  (`recursive()`) declares the result `nothing`. */
    recursiveNothing: (e: Fn): boolean =>
      pending.get(e.operator)?.nothing === true,
  };
}
