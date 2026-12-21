/**
 * The lowering of records (README, "Records"; CE-1652, step 2): a value
 * whose fields each have a settled shape, made by the constructor of a
 * named tuple type, or by a `Tuple` or a `List` literal whose elements are
 * not of one lane. A dictionary with a common scalar type also supports
 * a run-time string key. No run-time test of a type is emitted
 * (`docs/COMPILATION-MODEL.md`, "Shapes are settled at compile time").
 */

import { keyName, recordKey } from '../../scoped-registry.js';
import {
  isOptionalField,
  type TupleType,
  type Type,
  type TypeReference,
} from '../../../common/type/types.js';
import { sumVariantInfo } from '../../sum-representation.js';
import { isSubtype } from '../../../common/type/subtype.js';
import { typeToString as engineTypeToString } from '../../../common/type/serialize.js';
import { unfoldAliasOnDescent } from '../../../common/type/utils.js';
import {
  isDictionary,
  isFunction,
  isString,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import type { DictionaryInterface, Expression } from '../../global-types.js';
import {
  decline,
  hasUnsettledShape,
  isUntyped,
  listedOf,
  recordNames,
  tupleBody,
  declaredRecord,
  rawPayloadCall,
  type DeclaredRecord,
  type Fn,
  type Lowering,
} from './lower-context.js';
import {
  laneProves,
  listProves,
  localProof,
  loweredTypeOf,
} from './declared-type.js';
import { readVariantField, variantType } from './lower-variants.js';
import { arrayCells } from './lower-arrays.js';
import { inputType, tupleAxis, tupleOrInputType } from './lower-functions.js';
import {
  dictionaryLane,
  lookupVariant,
  elementIndex,
  isRecord,
  isSubType,
  fieldValueType,
  isSubLane,
  joinType,
  lengthValues,
  opaqueLane,
  sameShape,
  scalarType,
  typeToString,
  type FieldLength,
  type FieldType,
  type IRType,
  type Length,
  type V,
} from './ir.js';

/** The constructor of a nominal tuple type that the engine minted for
 *  `type P = tuple<…>` (`mintTypeConstructor()`): the declared type of
 *  each field, and their names when each has one. `undefined` for any
 *  other call. */
export function recordConstructor(
  e: Fn
): { nominal: string; types: Type[]; names?: string[] } | undefined {
  // The marker that `mintTypeConstructor()` sets on the definition. The
  // raw arm of a nominal tuple type with its own constructor function
  // (`V2(x, y)`, `rawPayloadCall()`) is the same constructor.
  const od = e.operatorDefinition as
    { _mintedTypeConstructor?: string } | undefined;
  if (od?._mintedTypeConstructor !== 'nominal') {
    const d = declaredRecord(e);
    if (d?.def.kind !== 'tuple' || !rawPayloadCall(e, d)) return undefined;
  }
  // A variant of a sum declared with `|`: its tag is a value at run time
  // (`sum-representation.ts`), which a record does not hold.
  const t = e.type.type;
  if (
    sumVariantInfo(
      e.engine,
      typeof t === 'object' && t.kind === 'reference' ? t : e.operator
    ) !== undefined
  )
    return undefined;
  const body = tupleBody(t);
  if (body === undefined || body.length !== e.nops) return undefined;
  const names = recordNames(t);
  return {
    nominal: recordKey(t as TypeReference),
    types: body.map((x) => x.type),
    ...(names === undefined ? {} : { names }),
  };
}

/** The fixed numeric fields of a named tuple that a host can supply. */
export function numericRecordInput(
  engine: Expression['engine'],
  t: Type
): IRType | undefined {
  const nominal = unfoldAliasOnDescent(t, undefined)?.type;
  if (typeof nominal !== 'object' || nominal.kind !== 'reference')
    return undefined;
  const body = tupleBody(nominal);
  if (
    body === undefined ||
    body.length < 2 ||
    body.length > 4 ||
    body.some(
      (x) =>
        x.name === undefined ||
        // The code reads an input object by name, where `__proto__` is
        // its prototype.
        x.name === '__proto__' ||
        !isSubtype(x.type, 'real')
    ) ||
    sumVariantInfo(engine, nominal) !== undefined
  )
    return undefined;
  return {
    lane: 'record',
    shape: [],
    nominal: recordKey(nominal),
    names: body.map((x) => x.name!),
    fields: body.map((x) => ({
      lane: isSubtype(x.type, 'integer') ? 'integer' : 'real',
      shape: [],
    })),
  };
}

/** On GLSL, a named tuple input whose fields are each a real or an integer
 *  number or a mutable array of machine cells, one of them at least an
 *  array (`type Raster = tuple<width: integer, height: integer, pixels:
 *  array<Pixel>>`): the record of those fields, which
 *  `splitRecords()` of `index.ts` gives one uniform, or one sampler and
 *  its count, per field. `cells` gives the cells of an array field (it
 *  declines a cell type that the target does not read). */
export function fieldRecordInput(
  engine: Expression['engine'],
  t: Type,
  cells: (t: Type) => IRType['array']
): IRType | undefined {
  const nominal = unfoldAliasOnDescent(t, undefined)?.type;
  if (typeof nominal !== 'object' || nominal.kind !== 'reference')
    return undefined;
  const body = tupleBody(nominal);
  if (
    body === undefined ||
    body.length === 0 ||
    body.some(
      (x) =>
        x.name === undefined ||
        (!isSubtype(x.type, 'real') && arrayCells(x.type) === undefined)
    ) ||
    body.every((x) => arrayCells(x.type) === undefined) ||
    sumVariantInfo(engine, nominal) !== undefined
  )
    return undefined;
  return {
    lane: 'record',
    shape: [],
    nominal: recordKey(nominal),
    names: body.map((x) => x.name!),
    fields: body.map((x): IRType =>
      isSubtype(x.type, 'real')
        ? { lane: isSubtype(x.type, 'integer') ? 'integer' : 'real', shape: [] }
        : { lane: 'array', shape: [], array: cells(x.type) }
    ),
  };
}

/** The IR type that the declared type `d` of a field settles (a scalar, a
 *  colour, a string, a tuple or a list of stated lengths), or `undefined`
 *  when the operand decides it (`any`, `list`, `string | color |
 *  nothing`). */
function settledType(d: Type, wide: 'real' | 'complex'): IRType | undefined {
  if (d === 'color') return { lane: 'color', shape: [] };
  if (hasUnsettledShape(d)) return undefined;
  const t = tupleOrInputType(d, wide) ?? inputType(d, wide, true);
  if (t === undefined || t.shape.some((n) => n === 'run-time'))
    return undefined;
  return { lane: t.lane, shape: t.shape as number[] };
}

/** The lane and the inner lengths that the declared type `d` of a field
 *  settles for a list of no stated length (`list<real>`,
 *  `list<tuple<real, real>>`) of numbers or booleans: the field has that
 *  lane and the length of its operand, carried when it is not a constant
 *  (`make()`). `undefined` for any other type. */
function settledList(
  d: Type,
  wide: 'real' | 'complex'
): { lane: IRType['lane']; inner: number[] } | undefined {
  if (hasUnsettledShape(d)) return undefined;
  const t = inputType(d, wide);
  if (
    t === undefined ||
    t.shape[0] !== 'run-time' ||
    t.shape.slice(1).some((n) => n === 'run-time') ||
    !['integer', 'real', 'boolean'].includes(t.lane)
  )
    return undefined;
  return { lane: t.lane, inner: t.shape.slice(1) as number[] };
}

/** The most functions that a call through a field of a list of records tests
 *  (`withFunctions()`): the code holds the body of each one at each call. */
const MAX_FIELD_FUNCTIONS = 16;

/** `records`: the target holds records (JavaScript, the `bigint` mode
 *  included, not the interval mode). Elsewhere a constructor declines and a
 *  `Tuple` or a `List` of several lanes is lowered as before (user
 *  decision Q3 of the plan of CE-1652). `javascript`: the default mode of
 *  JavaScript, which also holds an opaque field and a table of rows.
 *  `vectors`: the target holds the records of a nominal tuple type of two
 *  to four real or integer numbers (`type P2 = tuple<x: real, y: real>`, a
 *  pixel) and no other (GLSL in the default mode, where such a record is a
 *  `vec2` to a `vec4`). */
export function recordLowering(
  cx: Lowering,
  javascript: boolean,
  vectors = false,
  records = javascript,
  recordList?: (op: Expression, d: Type) => V | undefined
) {
  const { b, type, tuples } = cx;
  /** The values of the fields of each record made in this lowering: a
   *  read of a field of one is that value (a constant stays a constant). */
  const parts = new Map<V, V[]>();
  const uniformFields = new Map<V, readonly boolean[]>();

  // A positional list of flat numeric lists and a table of variable
  // row lengths are both arrays of arrays in JavaScript (CE-3248).
  // Neither a tuple mark nor an opaque field proves a numeric row.
  const tableLane = (t: FieldType): 'real' | 'integer' | undefined => {
    if (
      !javascript ||
      !isRecord(t) ||
      t.names ||
      t.nominal ||
      t.opaque ||
      (t.head !== undefined && t.head !== 'List') ||
      !t.fields?.every(
        (f, k) =>
          f.shape.length === 1 &&
          t.marks?.[k] === undefined &&
          !f.opaque &&
          (f.lane === 'integer' || f.lane === 'real')
      )
    )
      return undefined;
    return t.fields.some((f) => f.lane === 'real') ? 'real' : 'integer';
  };

  /** The operand of a constructor at an `opaque` field (`FieldType`)
   *  while it is lowered: the one read of an opaque field that compiles is
   *  this expression, a copy of the field into the new record (`field()`). */
  let copied: Expression | undefined;

  /** The record of the values `values`, of the field types `fields` (the
   *  types of the values when absent), of a nominal type and its field
   *  names. A first-axis length of a field that is not a constant is
   *  carried (`FieldLength`; D1 of
   *  `docs/plans/2026-11-27-records-objects-and-held-lengths.md`): the
   *  length is a value of the function that makes the record, which a
   *  reader in another function cannot name, so the reader reads it from
   *  the array (`field()`). An inner length that is not a constant declines
   *  (D3). A numeric table in a dictionary uses the rows lane instead,
   *  with no length in the field type. */
  const make = (
    e: Expression,
    values: V[],
    nominal?: { nominal?: string; names?: readonly string[] },
    fields: (IRType | undefined)[] = [],
    head?: IRType['head']
  ): V => {
    // A record with names is an object at run time (README, "Records"),
    // where `"__proto__"` sets the prototype instead of a key.
    if (nominal?.names?.includes('__proto__'))
      decline(
        e,
        nominal.nominal === undefined
          ? 'a dictionary with the key __proto__'
          : `a value of the type \`${keyName(nominal.nominal)}\`, a record with the field __proto__`
      );
    // A positional result can carry a matrix as numeric rows, just as a
    // dictionary does. No length of the callee appears in the field type.
    const tuple =
      javascript && isFunction(e, 'Tuple') && !nominal && !fields.length;
    if (tuple)
      values = values.map((v) => (cx.freeMatrix(v) ? cx.rowsOfMatrix(v) : v));
    const types = values.map((v, k): FieldType => {
      const place = `${nominal?.nominal === undefined ? 'record' : keyName(nominal.nominal)}.${k}`;
      const t = fields[k] ?? type(v);
      if (
        t.lane === 'rows' &&
        !(
          (tuple || (javascript && head === 'Dictionary')) &&
          cx.rowsElements.has(v)
        )
      )
        decline(e, 'a record with a field of lists of rows of two lengths');
      const shape: FieldLength[] = t.shape.map((n) =>
        typeof n === 'number' ? n : (cx.constant(n.v) ?? n)
      );
      if (typeof shape[0] === 'object') {
        // A tuple has a static length.
        if (tuples.get(v) === 0)
          decline(
            e,
            'a record with a field that is a tuple of a run-time length'
          );
        shape[0] = 'carried';
      }
      if (shape.some((n) => typeof n === 'object'))
        decline(
          e,
          'a record with a field of lists of a run-time length (a run-time length of an inner axis)'
        );
      // A string of a known value: the field's type holds it (CE-1652,
      // step 4c). Not of an opaque field, whose value is not its type.
      const known =
        t.lane === 'string' && !t.opaque && shape.length === 0 && !tuples.has(v)
          ? cx.keepKnown(v, place)
          : undefined;
      return {
        ...t,
        shape,
        ...(known === undefined ? {} : { constant: known }),
      };
    });
    const v = b.list(values, {
      lane: 'record',
      shape: [],
      fields: types,
      marks: values.map((x) => tuples.get(x)),
      ...(nominal?.nominal === undefined ? {} : { nominal: nominal.nominal }),
      ...(nominal?.names === undefined ? {} : { names: nominal.names }),
      ...(head === undefined ? {} : { head }),
    });
    parts.set(v, values);
    if (tuple && values.some((x) => cx.rowWidths.has(x)))
      uniformFields.set(
        v,
        values.map((x) => cx.rowWidths.has(x))
      );
    cx.listed.set(
      v,
      values.map((x) => listedOf(cx, x))
    );
    return v;
  };

  /** The elements of a `Tuple` (`tuple`) or of a `List` make a list: one
   *  lane, one shape, one tuple mark (a `Tuple` of tuples does not). */
  const fitsList = (elements: V[], tuple: boolean): boolean => {
    if (elements.length === 0) return true;
    // Choices and trees are independent fields even when all have one
    // type. A tuple of trees must never become a stack of children.
    if (
      tuple &&
      elements.some(
        (v) =>
          tuples.has(v) ||
          type(v).variant ||
          type(v).lane === 'sum' ||
          type(v).lane === 'held'
      )
    )
      return false;
    if (elements.some((v) => tuples.get(v) !== tuples.get(elements[0])))
      return false;
    let t: IRType | undefined = type(elements[0]);
    for (const v of elements) {
      t = joinType(t, type(v));
      if (t === undefined) return false;
    }
    // Records of one record type make a list of records (README,
    // "Records"), not a `Tuple` of them.
    return (
      (t.lane !== 'record' || (!tuple && t.shape.length === 0)) &&
      t.lane !== 'nothing' &&
      !lengthValues(t).length
    );
  };

  /** A `Tuple` (`tuple`) or `List` literal of the values `elements`: a
   *  record when they do not make a list (`fitsList()`), else
   *  `undefined`, the list of today. With `known`, in a lowering that
   *  tracks the `Listed` of its values (`Lowering.trackListed`), the
   *  record's type holds the head of the literal (`IRType.head`), so that
   *  a function of the host takes it (CE-1652, step 5). */
  const literal = (
    e: Fn,
    elements: V[],
    tuple: boolean,
    known = false
  ): V | undefined =>
    !records || fitsList(elements, tuple)
      ? undefined
      : make(
          e,
          elements,
          undefined,
          [],
          known && cx.trackListed ? (tuple ? 'Tuple' : 'List') : undefined
        );

  /** The records `elements` of a list literal, of which a field holds a
   *  function (`IRType.engine`), not the same one in each: the field holds
   *  the index of its function (`IRType.functions`), so that the records
   *  are of one type. */
  const withFunctions = (e: Expression, elements: V[]): V[] => {
    const all = elements.map(type);
    if (all.length < 2 || !all.every((t) => isRecord(t))) return elements;
    const sets = new Map<number, number[]>();
    all[0].fields!.forEach((_, k) => {
      const ks = all.map((t) => t.fields![k]?.engine);
      if (ks.some((x) => x === undefined)) return;
      const set = [...new Set(ks as number[])].sort((x, y) => x - y);
      if (set.length === 1) return;
      if (set.length > MAX_FIELD_FUNCTIONS)
        decline(
          e,
          `a list of records with more than ${MAX_FIELD_FUNCTIONS} different functions in one field`
        );
      sets.set(k, set);
    });
    if (sets.size === 0) return elements;
    return elements.map((r) => {
      const t = type(r);
      const values = t.fields!.map((f, k) =>
        sets.has(k)
          ? b.constant(f.engine!, 'integer')
          : copying(e, () => field(e, r, k))
      );
      const v = b.list(values, {
        ...t,
        fields: t.fields!.map((f, k) =>
          sets.has(k)
            ? { lane: 'integer', shape: [], functions: sets.get(k)! }
            : f
        ),
      });
      parts.set(v, values);
      cx.listed.set(
        v,
        values.map((x) => listedOf(cx, x))
      );
      return v;
    });
  };

  /** Why a value of the nominal tuple type of the constructor `c` is not
   *  a vector on GLSL (`vectorRecord()` of `ir.ts`): it has two to four
   *  fields, each declared a real or an integer number (of one lane or
   *  both, as an unnamed tuple of numbers is one vector); else
   *  `undefined`. */
  const notVector = (
    c: NonNullable<ReturnType<typeof recordConstructor>>
  ): string | undefined => {
    const n = c.types.length;
    if (n < 2 || n > 4)
      return `of ${n} field${n === 1 ? '' : 's'}, not two to four`;
    const k = c.types.findIndex((d) => {
      const t = settledType(d, cx.wide);
      return (
        t === undefined ||
        t.shape.length > 0 ||
        (t.lane !== 'real' && t.lane !== 'integer')
      );
    });
    return k < 0
      ? undefined
      : `whose field \`${c.names?.[k] ?? k + 1}\` is of type \`${engineTypeToString(c.types[k])}\`, not a real or an integer number`;
  };

  /** `P(a, b, …)`, the constructor of the named tuple type `P`: each
   *  operand is lowered for the declared type of its field. An operand
   *  whose static type does not prove that type declines (R5); where the
   *  declared type settles an IR type the field has it, else the operand
   *  decides (`settledType()`). `Nothing` is a field of the lane
   *  `nothing`. */
  const construct = (e: Fn): V => {
    const c = recordConstructor(e)!;
    if (!records && !vectors)
      decline(
        e,
        `a value of the type \`${keyName(c.nominal)}\`, a record: records compile on javascript only`
      );
    if (!records) {
      const why = notVector(c);
      if (why !== undefined)
        decline(
          e,
          `a value of the type \`${keyName(c.nominal)}\`, a record ${why}: on glsl a record is a value of a nominal tuple type of two to four real or integer numbers (a vec2 to a vec4)`
        );
    }
    const fields: (IRType | undefined)[] = [];
    const values = e.ops.map((op, k) => {
      const d = c.types[k];
      const what = `the field \`${c.names?.[k] ?? k + 1}\` of \`${e.operator}\``;
      // A field declared with a union type (`string | color | nothing`) is
      // opaque on JavaScript (`FieldType`): it holds the value of a few
      // lanes (`opaqueLane()`), whichever it is, and two records whose
      // values there differ are one type.
      const opaque = javascript && typeof d === 'object' && d.kind === 'union';
      if (isSymbol(op, 'Nothing')) {
        if (!isSubtype('nothing', d))
          decline(op, `${what}: Nothing, not \`${engineTypeToString(d)}\``);
        const t: IRType = opaque
          ? { lane: 'nothing', shape: [], opaque: 'exact' }
          : { lane: 'nothing', shape: [] };
        fields.push(t);
        return b.op('nothing', [], t);
      }
      // The object and destination declarations prove the element type.
      const snapshot = recordList?.(op, d);
      if (snapshot !== undefined) {
        fields.push(undefined);
        return snapshot;
      }
      // A value of no stated type or of type `any` (a parameter that holds
      // the type of its argument, `held()` of `lower-functions.ts`): its
      // lane proves the field's type, in the function lowered for it.
      const proof = localProof(op.type.type, d);
      const untyped = proof !== 'proven' && isUntyped(op.type.type);
      if (!untyped && proof === 'incompatible')
        decline(
          op,
          `${what}: a value of type \`${engineTypeToString(op.type.type)}\`, which does not prove \`${engineTypeToString(d)}\``
        );
      // A list of a settled lane and no stated length (`list<real>`): the
      // field has the lane, and the length of the operand (`make()`); an
      // empty list is the empty list of the lane.
      const list =
        proof !== 'proven' || opaque ? undefined : settledList(d, cx.wide);
      if (list !== undefined) {
        if (
          isFunction(op, 'List') &&
          op.nops === 0 &&
          list.inner.length === 0
        ) {
          fields.push(undefined);
          return cx.emptyList(op, list.lane);
        }
        const w = cx.value(op, true, d)!;
        const t = type(w);
        if (
          !isSubLane(t.lane, list.lane) ||
          !sameShape(t.shape.slice(1), list.inner, cx.constant) ||
          tuples.get(w) !== tupleAxis(d)
        )
          decline(
            op,
            `${what}: a value of \`${typeToString(t)}\`, not \`${engineTypeToString(d)}\``
          );
        fields.push({ lane: list.lane, shape: t.shape });
        return w;
      }
      const outer = copied;
      if (opaque) copied = op;
      let v: V;
      try {
        v = cx.value(op, true, d)!;
      } finally {
        copied = outer;
      }
      // A broadcast can leave the shape open. As for a local, keep
      // every settled part of the static type when reading the shape.
      if (!untyped && proof === 'open') {
        const actual = loweredTypeOf(op.type.type, type(v), tuples.get(v));
        if (actual === undefined || !isSubtype(actual, d))
          decline(
            op,
            `${what}: the lowered value does not prove \`${engineTypeToString(d)}\``
          );
      }
      // The copy of a `mixed` opaque field (`field()`): the type of the
      // record it is read from, of the same field, proves it.
      if (opaque && type(v).opaque === 'mixed') {
        fields.push(type(v));
        return v;
      }
      // A list held there (CE-1921): its lanes prove the field's list type,
      // or its proven static type does (`IRType.proven`; CE-1923).
      const proven = type(v).proven;
      if (
        untyped &&
        !laneProves(type(v), tuples.has(v), d) &&
        !listProves(type(v), tuples.has(v), d) &&
        !(proven !== undefined && isSubtype(proven, d))
      )
        decline(
          op,
          `${what}: a value of type \`${engineTypeToString(op.type.type)}\`, here \`${typeToString(type(v))}\`, which does not prove \`${engineTypeToString(d)}\``
        );
      if (opaque && opaqueLane(type(v), tuples.has(v))) {
        fields.push({ ...type(v), opaque: 'exact' });
        return v;
      }
      const settled = settledType(d, cx.wide);
      fields.push(settled);
      if (settled === undefined) return v;
      const w = cx.widen(v, settled.lane);
      if (
        !isSubType(type(w), settled, cx.constant) ||
        tuples.get(w) !== tupleAxis(d)
      )
        decline(
          op,
          `${what}: a value of \`${typeToString(type(w))}\`, not \`${engineTypeToString(d)}\``
        );
      return w;
    });
    return make(e, values, c, fields);
  };

  /** A dictionary literal `{k1 -> a, k2 -> b, …}` (CE-1771): the record of
   *  its values, in the order of its keys, whose field names are the keys
   *  and whose head is `Dictionary` (`IRType.head`). The keys of a
   *  dictionary are strings, so each one is known when the code is emitted.
   *  A read of a key (`d.k`, `d["k"]`) is the field of that name; a key
   *  absent from the literal can use the uniform lookup. A tagged dictionary (a
   *  string `__tag`, the form of a host's handler, CE-1904) with the keys
   *  `re` and `im` declines, as the result convention would read it as a
   *  complex number, and its empty `List()` is the empty list of reals.
   *  `copies`: the keys whose value, when it is the read of a `mixed`
   *  opaque field, is a copy of that field (`copying()`), as the payload of
   *  a declared record type does at a field of a union type (`payload()`). */
  const dictionary = (
    e: Expression & DictionaryInterface,
    copies?: (key: string) => boolean,
    callback?: (literal: Fn) => V | undefined
  ): V => {
    if (!records)
      decline(e, 'a dictionary, a record: records compile on javascript only');
    const tagged = isString(e.get('__tag'));
    if (tagged && e.hasKey('re') && e.hasKey('im'))
      decline(
        e,
        'a tagged result with fields re and im, reserved for complex results'
      );
    const values = e.values.map((x, k) => {
      if (callback && isFunction(x, 'Function')) {
        const v = callback(x);
        if (v !== undefined) return v;
      }
      const f = cx.fieldFunction(x);
      if (f !== undefined) return f;
      // A key of the value `Nothing`: the interpreter keeps it, and the
      // field is of the lane `nothing`, as a field of a named tuple.
      if (isSymbol(x, 'Nothing'))
        return b.op('nothing', [], { lane: 'nothing', shape: [] });
      if (tagged && isFunction(x, 'List') && x.nops === 0 && cx.isLibrary(x))
        return cx.emptyList(x, 'real');
      return copies?.(e.keys[k])
        ? copying(x, () => cx.value(cx.initializer(x))!)
        : javascript && !tagged
          ? cx.wholeRows(cx.initializer(x))
          : cx.value(cx.initializer(x))!;
    });
    // The static type of a number or a flat list of numbers, which its
    // lane does not prove (`IRType.proven`; CE-1923, CE-1924).
    const fields = values.map((v, k): IRType | undefined => {
      const t = type(v);
      const s = e.values[k].type.type;
      return t.opaque === undefined &&
        t.shape.length <= 1 &&
        (t.lane === 'real' || t.lane === 'integer') &&
        !tuples.has(v) &&
        !isUntyped(s) &&
        isSubtype(s, t.shape.length === 0 ? 'number' : 'list<number>')
        ? { ...t, proven: s }
        : undefined;
    });
    return make(e, values, { names: e.keys }, fields, 'Dictionary');
  };

  /** The dictionary of the keys `names` and the values `values` (one per
   *  key, in the order of the keys), which `DictionaryFrom` makes of a list
   *  of pairs whose keys are known when the code is emitted (CE-1925): the
   *  record of a dictionary literal of these keys (`dictionary()`). A
   *  tagged one with the keys `re` and `im` declines, as there. */
  const dictionaryOf = (
    e: Expression,
    names: readonly string[],
    values: V[]
  ): V => {
    if (!records)
      decline(e, 'a dictionary, a record: records compile on javascript only');
    const tag = names.indexOf('__tag');
    if (
      tag >= 0 &&
      type(values[tag]).lane === 'string' &&
      names.includes('re') &&
      names.includes('im')
    )
      decline(
        e,
        'a tagged result with fields re and im, reserved for complex results'
      );
    return make(e, values, { names }, [], 'Dictionary');
  };

  /** The static type of the payload `x` of a value of the declared type
   *  `nominal`: where `x` is (a `Block` whose last statement is) the
   *  `Typed(y, nominal)` of a declared result, the type of `y`. */
  const payloadType = (x: Expression, nominal: string): Type => {
    const t = x.type.type;
    if (
      typeof t !== 'object' ||
      t.kind !== 'reference' ||
      recordKey(t) !== nominal
    )
      return t;
    const last = isFunction(x, 'Block') && x.nops > 0 ? x.ops[x.nops - 1] : x;
    return isFunction(last, 'Typed') ? last.ops[0].type.type : t;
  };

  /** The value of the declared record type `d` (`DeclaredRecord`) whose
   *  payload is the dictionary record `v`, the value of the expression
   *  `payload`: the record of the same fields, of the nominal type and the
   *  head `Dictionary`, whose engine value is `Fig(Dictionary(…))`
   *  (`boxValue()` of `print-js.ts`). The interpreter checks the payload
   *  against the type when the value is made, so the static type of
   *  `payload` must prove it, with no key that the type does not have and
   *  every key that it requires; otherwise the value declines. `e` is the
   *  site of a decline. Of a nominal tuple type, `declaredTuple()`. */
  const declared = (
    e: Expression,
    payload: Expression,
    v: V,
    d: DeclaredRecord
  ): V => {
    const def = d.def;
    if (def.kind === 'tuple') return declaredTuple(e, payload, v, d, def);
    const t = type(v);
    const what = `a value of the type \`${keyName(d.nominal)}\``;
    if (!isRecord(t) || t.head !== 'Dictionary' || t.nominal !== undefined)
      decline(e, `${what} whose payload is not a dictionary`);
    const keys = Object.keys(def.elements);
    const names = t.names!;
    // Each field is proven by its static type, or, when that type is wider
    // (a local inferred as `number`), by its lane, as in `construct()`: the
    // interpreter checks the value, which the lane holds. A body declared
    // of the type itself (`function Fig(…) -> Fig { {…} }`, the result
    // `Typed({…}, "Fig")`) is proven by the static type of its dictionary
    // (CE-1949).
    const pt = payloadType(payload, d.nominal);
    const proves = (n: string, k: number): boolean => {
      const want = def.elements[n];
      const have =
        typeof pt === 'object' && pt.kind === 'record'
          ? pt.elements[n]
          : undefined;
      const field = t.fields![k];
      const marked = t.marks?.[k] !== undefined;
      if (
        (have !== undefined && isSubtype(have, want)) ||
        laneProves(field, marked, want)
      )
        return true;
      if (
        !javascript ||
        marked ||
        have === undefined ||
        !isSubtype(have, 'list')
      )
        return false;
      if (listProves(field, false, want)) return true;
      const lane = field.lane === 'rows' ? 'real' : tableLane(field);
      return (
        lane !== undefined &&
        typeof want === 'object' &&
        want.kind === 'list' &&
        want.dimensions === undefined &&
        typeof want.elements === 'object' &&
        want.elements.kind === 'list' &&
        want.elements.dimensions === undefined &&
        isSubtype(lane, want.elements.elements)
      );
    };
    if (
      names.some((n) => !keys.includes(n)) ||
      keys.some((k) => !isOptionalField(def, k) && !names.includes(k)) ||
      !(isSubtype(pt, def) || names.every(proves))
    )
      decline(
        e,
        `${what} whose payload, of type \`${engineTypeToString(payload.type.type)}\`, does not prove \`${engineTypeToString(def)}\``
      );
    // A field declared with a union type is opaque, as in `construct()`:
    // two values whose fields there hold other lanes are one type.
    // The fields of the payload, each copied into the value: a `mixed`
    // opaque one too (`copying()`).
    const values = t.fields!.map((_, k) => copying(e, () => field(e, v, k)));
    const fields = names.map((n, k): IRType | undefined => {
      const want = def.elements[n];
      const x = values[k];
      return typeof want === 'object' &&
        want.kind === 'union' &&
        type(x).opaque === undefined &&
        opaqueLane(type(x), tuples.has(x))
        ? { ...type(x), opaque: 'exact' }
        : undefined;
    });
    return make(e, values, { nominal: d.nominal, names }, fields, 'Dictionary');
  };

  /** The value of the nominal tuple type `d` (`type V2 = tuple<…>` with its
   *  constructor function) whose payload is `v`, the value of the
   *  expression `payload`, a `Tuple`: the record of its elements, of the
   *  nominal type and its field names, as the constructor of the type
   *  makes it (`construct()`), whose engine value is `V2(x, y)` (the
   *  interpreter spreads a tuple payload). The payload is a tuple of
   *  numbers of one lane (the axis of its tuple mark) or a record of no
   *  names (a `Tuple` of several lanes); its static type must be a tuple
   *  of as many elements, and each element must prove the type of its
   *  field, by its static type or by its lane, as the interpreter checks
   *  it; otherwise the value declines. */
  const declaredTuple = (
    e: Expression,
    payload: Expression,
    v: V,
    d: DeclaredRecord,
    def: TupleType
  ): V => {
    const what = `a value of the type \`${keyName(d.nominal)}\``;
    if (!records)
      decline(e, `${what}, a record: records compile on javascript only`);
    if (sumVariantInfo(e.engine, d.type) !== undefined)
      decline(e, `${what}, a variant of a sum`);
    const t = type(v);
    const n = def.elements.length;
    // A body declared of the type itself (`function V2(r: real) -> V2 {
    // (r, 2 * r) }`) is proven by the static type of its tuple, as in
    // `declared()`.
    const pt = payloadType(payload, d.nominal);
    const values: V[] | undefined =
      typeof pt !== 'object' || pt.kind !== 'tuple' || pt.elements.length !== n
        ? undefined
        : isRecord(t) &&
            t.names === undefined &&
            t.nominal === undefined &&
            t.head !== 'Dictionary' &&
            t.fields!.length === n
          ? t.fields!.map((_, k) => field(e, v, k))
          : t.lane !== 'record' &&
              t.shape.length === 1 &&
              t.shape[0] === n &&
              tuples.get(v) === 0
            ? def.elements.map((_, k) =>
                b.op('elem', [v, b.constant(k, 'integer')], scalarType(t.lane))
              )
            : undefined;
    const proves = (x: V, k: number): boolean => {
      const want = def.elements[k].type;
      const have = (pt as TupleType).elements[k].type;
      return isSubtype(have, want) || laneProves(type(x), tuples.has(x), want);
    };
    if (values === undefined || !values.every(proves))
      decline(
        e,
        `${what} whose payload, of type \`${engineTypeToString(pt)}\`, does not prove \`${engineTypeToString(def)}\``
      );
    // Where the declared type settles an IR type the field has it, as in
    // `construct()`.
    const fields = def.elements.map((x) => settledType(x.type, cx.wide));
    const widened = values.map((x, k) => {
      const settled = fields[k];
      if (settled === undefined) return x;
      const w = cx.widen(x, settled.lane);
      if (!isSubType(type(w), settled, cx.constant))
        decline(
          e,
          `${what} whose element ${k + 1} is \`${typeToString(type(w))}\`, not \`${engineTypeToString(def.elements[k].type)}\``
        );
      return w;
    });
    const names = def.elements.every((x) => x.name !== undefined)
      ? def.elements.map((x) => x.name!)
      : undefined;
    return make(
      e,
      widened,
      { nominal: d.nominal, ...(names === undefined ? {} : { names }) },
      fields
    );
  };

  /** `Fig({…})`, the raw arm of the constructor of the declared record
   *  type `d` (`rawPayloadCall()`): the value of that type whose payload is
   *  the dictionary literal, which the interpreter checks and keeps, and
   *  whose constructor function does not run. The value of a key declared
   *  with a union type may be the read of a `mixed` opaque field
   *  (`T({a -> s.a})`): a copy of that field, as an argument of the
   *  constructor function is (`construct()`); its static type proves the
   *  key's type in `declared()`. */
  const payload = (
    e: Fn,
    d: DeclaredRecord,
    callback: (literal: Fn) => V | undefined
  ): V => {
    const x = e.ops[0];
    if (!isDictionary(x))
      decline(
        e,
        `a value of the type \`${keyName(d.nominal)}\` whose payload is not a dictionary literal`
      );
    const def = d.def;
    const copies = (key: string): boolean => {
      if (def.kind !== 'record') return false;
      const want = def.elements[key];
      return typeof want === 'object' && want.kind === 'union';
    };
    return declared(e, x, dictionary(x, copies, callback), d);
  };

  /** The field `k` (from 0) of the record `r`: the value it was made of,
   *  with its own length, or its read. The read of a field of a carried
   *  length reads the length first (`field.len`) and has that length. The
   *  read of a string field of a known value is that value
   *  (`Lowering.known()`); its type does not hold it. A field whose
   *  length is the constant 0 (the empty list of an outer variable,
   *  `Figure("circle", [])`) is read as the empty list of its lane, a build
   *  of no element: no value has a stated length of 0. `e` is the read. */
  const field = (e: Expression, r: V, k: number): V => {
    const t = type(r);
    const field = t.fields![k];
    const { constant, opaque, proven: _, ...g } = field;
    // A `mixed` opaque field (`FieldType`): its type does not say which
    // value it holds, so the code only copies it into a constructor
    // (`construct()`), also when the operand of the record is known
    // (`parts`). An `exact` one is read as any field.
    if (opaque === 'mixed' && e !== copied)
      decline(
        e,
        `a read of the field \`${t.names?.[k] ?? k + 1}\` of ${t.nominal === undefined ? 'a record' : `\`${keyName(t.nominal)}\``}, of a union type, other than to copy it into a record (its value can be of several types)`
      );
    if ((g.engine !== undefined || g.functions !== undefined) && e !== copied)
      decline(
        e,
        `a read of the field \`${t.names?.[k] ?? k + 1}\`, a function, other than as the head of a call`
      );
    const known = parts.get(r)?.[k];
    if (known !== undefined) return known;
    if (opaque === 'mixed') {
      return b.op('field', [r, b.constant(k, 'integer')], {
        lane: g.lane,
        shape: [],
        opaque: 'mixed',
      });
    }
    if (g.shape.includes(0)) {
      if (g.shape.length !== 1 || t.marks?.[k] !== undefined)
        decline(
          e,
          'a read of a field that is an empty list of lists or points'
        );
      return cx.emptyList(e, g.lane);
    }
    const index = b.constant(k, 'integer');
    // A carried length: the length of the field's array, read first, that
    // the type of the read names (`field.len`).
    const f: IRType =
      g.shape[0] === 'carried'
        ? {
            ...g,
            shape: [
              { v: b.op('field.len', [r, index], scalarType('integer')) },
              ...(g.shape.slice(1) as Length[]),
            ],
          }
        : // A tree needs the alias in proven even after extraction.
          fieldValueType(g.lane === 'held' ? field : g);
    const v = b.op('field', [r, index], f);
    // Across a call the field guarantees numeric rows only. Neither
    // integer elements nor a common width follows from the rows lane.
    if (f.lane === 'rows') {
      cx.rowsParams.add(v);
      cx.rowsElements.set(v, 'real');
      if (uniformFields.get(r)?.[k])
        cx.rowWidths.set(v, b.op('rows.width', [v], scalarType('integer')));
    }
    const listed = listedOf(cx, r);
    if (Array.isArray(listed)) cx.listed.set(v, listed[k] ?? false);
    if (constant !== undefined)
      cx.holdKnown(
        v,
        constant,
        `${t.nominal === undefined ? 'record' : keyName(t.nominal)}.${k}`
      );
    if (f.lane === 'string' && f.shape.length === 0) cx.mayHoldKnown(v);
    const mark = t.marks?.[k];
    if (mark !== undefined) tuples.set(v, mark);
    return v;
  };

  /** `At(r, i)` of a record: the field at the constant index `i` (from 1,
   *  or from the end when negative); another index declines. */
  const at = (e: Expression, r: V, i: V): V => {
    const t = type(r);
    // A dictionary is read by its keys only: `d["k"]` is the field `k`. Of
    // another index the interpreter's value is not the field at that
    // position.
    if (t.head === 'Dictionary') {
      const key = b.constants.get(i);
      if (typeof key === 'string' && t.names?.includes(key))
        return named(e, r, key);
      if (type(i).lane === 'string' && !type(i).shape.length) {
        const lane = dictionaryLane(t);
        if (lane) return b.op('lookup.' + lane, [r, i], scalarType(lane));
        if (javascript) {
          const result = lookupVariant(
            t,
            t.fields?.length === 0
              ? variantType(e.engine, e.type.type)
              : undefined
          );
          if (result) {
            const v = b.op('lookup.variant', [r, i], result);
            // Only a successful guard on these same two values discharges
            // the miss. A write to the dictionary gives it a new value.
            if (
              !cx.frames.some(
                ({ presentEntry: p }) => p?.dictionary === r && p.key === i
              )
            )
              return v;
            const { mayMiss: _, ...present } = result;
            return b.op('sum.rest', [v], present);
          }
        }
      }
      decline(e, '`At` of a dictionary at an index that is not a constant key');
    }
    const k = elementIndex(t.fields!.length, cx.constant(i));
    if (k === undefined)
      decline(
        e,
        '`At` of a record at an index that is not a constant in range (a record is read at a constant position)'
      );
    return field(e, r, k);
  };

  /** `Field(r, name)`: the field of that name of a record of a named tuple
   *  type or of a dictionary. */
  const named = (e: Expression, r: V, name: string | undefined): V => {
    const t = type(r);
    if (t.variant) return readVariantField(cx, e, r, name);
    if (!isRecord(t))
      decline(
        e,
        t.lane === 'record'
          ? '`Field` of a list of records'
          : '`Field` of a value that is not a record'
      );
    const k = name === undefined ? -1 : (t.names?.indexOf(name) ?? -1);
    if (k < 0)
      decline(
        e,
        `\`Field\` of a record with no field ${name === undefined ? '' : `\`${name}\``} (\`${typeToString(t)}\`)`
      );
    return field(e, r, k);
  };

  /** `f()`, where the read `op` of a `mixed` opaque field compiles, a
   *  copy of the field (`field()`): an argument of the constructor
   *  function of a declared record type for a parameter that its body only
   *  copies into the dictionary (`copyOnlyParameters()` of
   *  `lower-functions.ts`; CE-1949). */
  const copying = <T>(op: Expression, f: () => T): T => {
    const outer = copied;
    copied = op;
    try {
      return f();
    } finally {
      copied = outer;
    }
  };

  return {
    construct,
    copying,
    withFunctions,
    literal,
    dictionary,
    dictionaryOf,
    declared,
    payload,
    at,
    named,
    make,
    field,
    listRecord: (e: Expression, values: V[]) =>
      make(e, values, undefined, [], 'List'),
    tableLane,
    forwardWidths(from: V, to: V) {
      const widths = uniformFields.get(from);
      if (widths) uniformFields.set(to, widths);
    },
  };
}
