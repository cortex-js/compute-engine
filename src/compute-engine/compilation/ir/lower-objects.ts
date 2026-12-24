/** JavaScript helpers share an engine object by reference, whether the
 *  call supplies it directly or a constructor creates it during a run. */
import { arrayCellType } from '../../../common/type/array-storage.js';
import type {
  ObjectType,
  Type,
  TypeReference,
} from '../../../common/type/types.js';
import type {
  Expression,
  ObjectInterface,
  StringInterface,
} from '../../global-types.js';
import { variantListPlans, variantType } from './lower-variants.js';
import { recordKey } from '../../scoped-registry.js';
import {
  isDictionary,
  isFunction,
  isString,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import {
  argsOf,
  entryOf,
  elementType,
  isSubLane,
  isSubType,
  regionsOf,
  scalarType,
} from './ir.js';
import type { IRType, Program, Region, V } from './ir.js';
import {
  decline,
  recordNames,
  tupleBody,
  variantString,
  type Fn,
  type Lowering,
} from './lower-context.js';
import type { listLowering } from './lower-lists.js';
import { arrayType, type arrayLowering } from './lower-arrays.js';

export function objectReference(
  t: Type | undefined
): t is TypeReference & { def: ObjectType } {
  return (
    typeof t === 'object' &&
    t.kind === 'reference' &&
    !t.alias &&
    !t.args &&
    !t.typeParams &&
    typeof t.def === 'object' &&
    t.def.kind === 'object'
  );
}

// Default JavaScript needs real values, even for a number field.
// A boxed field can change between runs, so obj.real
// checks the value at the read, as for an array<number> cell.
function scalarField(t: Type): 'integer' | 'real' | undefined {
  if (t === 'integer') return 'integer';
  if (t === 'real' || t === 'number') return 'real';
  return undefined;
}

function sumReference(t: Type | undefined): t is TypeReference {
  return (
    typeof t === 'object' &&
    t.kind === 'reference' &&
    !!t._sumVariants &&
    !t.args?.length &&
    !t.typeParams?.length
  );
}

function privateList(t: Type | undefined): IRType | undefined {
  if (typeof t !== 'object' || t.kind !== 'list' || t.dimensions?.length)
    return undefined;
  if (t.elements === 'character') return scalarType('characterList');
  if (t.elements === 'string') return scalarType('stringList');
  if (
    t.elements === 'integer' ||
    objectReference(t.elements) ||
    sumReference(t.elements) ||
    namedTupleLayout(t.elements)
  )
    return { lane: 'boxedList', shape: [], proven: t.elements };
  return undefined;
}

// Neither a collection nor a recursive call needs a sample value at
// compile time. Derive the layout from the scoped declaration.
export function namedTupleLayout(t: Type | undefined): IRType | undefined {
  if (
    typeof t !== 'object' ||
    t.kind !== 'reference' ||
    t.typeParams ||
    t._sumVariants
  )
    return undefined;
  const names = recordNames(t);
  const body = tupleBody(t);
  if (!names || names.includes('__proto__') || !body) return undefined;
  const fields: IRType[] = [];
  for (const { type } of body) {
    if (type !== 'integer' && type !== 'string') return undefined;
    fields.push(scalarType(type));
  }
  // All-numeric tuples have a separate absence convention for array cells.
  if (!fields.some((f) => f.lane === 'string')) return undefined;
  return { lane: 'record', shape: [], nominal: recordKey(t), names, fields };
}

export function optionalRecord(t: Type | undefined): IRType | undefined {
  if (
    typeof t !== 'object' ||
    t.kind !== 'union' ||
    t.types.length !== 2 ||
    !t.types.includes('missing')
  )
    return undefined;
  const layout = namedTupleLayout(t.types.find((x) => x !== 'missing'));
  return layout && { ...layout, mayMiss: true };
}

function boxedDictionary(t: Type | undefined): IRType | undefined {
  if (typeof t !== 'object' || t.kind !== 'dictionary') return undefined;
  if (t.values !== 'integer' && !namedTupleLayout(t.values)) return undefined;
  return { lane: 'boxedDictionary', shape: [], proven: t.values };
}

export function isBoxedDictionaryField(
  cx: Lowering,
  f: Expression
): f is Fn & { readonly op2: Expression & StringInterface } {
  return (
    isFunction(f, 'Field') &&
    cx.isLibrary(f) &&
    f.nops === 2 &&
    isString(f.op2) &&
    objectReference(f.op1.type.type) &&
    !!boxedDictionary(f.op1.type.type.def.elements[f.op2.string])
  );
}

export function objectLowering(
  cx: Lowering,
  arrays: ReturnType<typeof arrayLowering>
) {
  const { b, type } = cx;
  const sums = new Map<string, TypeReference>();
  const payloads = new Set<V>();
  let usesObjectLists = false;
  // Keep a list of live references boxed across a helper call. A literal
  // has no element type of its own when empty, so use the declaration.
  const objectList = (x: Expression, d: Type): V => {
    const list = privateList(d);
    if (!cx.can.objects || !list || !objectReference(list.proven))
      decline(x, 'an object list without a declared element type');
    arrays.site(x);
    usesObjectLists = true;
    const owner = recordKey(list.proven);
    if (isFunction(x, 'List') && cx.isLibrary(x)) {
      if (!x.nops) return b.op('obj.emptyList', [], list);
      if (x.nops !== 1) decline(x, 'a literal with several object references');
      const item = cx.value(x.op1)!;
      const t = type(item);
      if (t.object?.key !== owner || t.mayMiss)
        decline(x, 'a list without a present object of the declared type');
      return b.op('obj.singleton', [item], list);
    }
    const v = boxedList(x) ?? cx.value(x)!;
    const t = type(v);
    if (
      t.lane !== 'boxedList' ||
      !objectReference(t.proven) ||
      recordKey(t.proven) !== owner ||
      t.mayMiss
    )
      decline(x, 'an object list of a different type');
    return v;
  };

  const construct = (e: Fn): V | undefined => {
    if (!cx.can.objects) return undefined;
    const od = e.operatorDefinition as
      { _mintedTypeConstructor?: string } | undefined;
    if (od?._mintedTypeConstructor !== 'nominal') return undefined;
    const t = e.type.type;
    if (!objectReference(t) || t.name !== e.operator) return undefined;
    arrays.site(e);
    const names = Object.keys(t.def.elements);
    if (!names.length || names.length !== e.nops)
      decline(e, 'an object without a value for each stored field');
    // Canonical arguments are already in declaration order. Keep the
    // positional payload separate from the mutable reference.
    const values: V[] = [];
    let children: Map<string, TypeReference> | undefined;
    const fields = e.ops.map((x, k) => {
      const d = t.def.elements[names[k]];
      const list = privateList(d);
      if (
        (list?.lane === 'boxedList' || list?.lane === 'stringList') &&
        isFunction(x, 'List') &&
        !x.nops &&
        cx.isLibrary(x)
      ) {
        const op =
          list.lane === 'stringList' ? 'obj.emptyStrings' : 'obj.emptyList';
        values.push(b.op(op, [], list));
        return list;
      }
      if (list && objectReference(list.proven)) {
        values.push(objectList(x, d));
        return list;
      }
      const dict = boxedDictionary(d);
      if (dict && isDictionary(x) && !x.values.length) {
        values.push(b.op('obj.emptyDictionary', [], dict));
        return dict;
      }
      const v = cx.value(x)!;
      const f = type(v);
      if (f.mayMiss || f.opaque || f.engine !== undefined)
        decline(e, 'an object field without a concrete value');
      const record = namedTupleLayout(list?.proven);
      if (list && record) {
        if (
          f.shape.length !== 1 ||
          cx.tuples.has(v) ||
          !isSubType(elementType(f), record)
        )
          decline(x, 'a list without the declared named tuple element type');
        values.push(b.op('records.box', [v, collectionKey(record)], list));
        return list;
      }
      values.push(v);
      // Keep the child in its positional slot for obj.new. Later reads
      // follow the declaration, since a store can replace the reference.
      if (objectReference(d) && f.object?.key === recordKey(d)) {
        (children ??= new Map()).set(names[k], d);
        return f;
      }
      const lane = scalarField(d);
      if (lane && !f.shape.length && isSubLane(f.lane, lane))
        return scalarType(lane);
      const cell = arrayCellType(d);
      if (
        (cell === 'integer' || cell === 'number') &&
        f.lane === 'array' &&
        f.array?.type === cell
      )
        return f;
      return decline(
        e,
        `an unsupported or unproven object field \`${names[k]}\``
      );
    });
    const payload = cx.pack(e, values);
    payloads.add(payload);
    const layout = { key: recordKey(t), names, fields, children };
    const index =
      arrays.objects.push({ name: t.name, pinned: e.type, layout }) - 1;
    return b.op('obj.new', [payload, b.constant(index, 'integer')], {
      lane: 'object',
      shape: [],
      object: layout,
    });
  };

  // A field can lead back to its owner. Keep the declared type of each
  // child and list element here and expand its layout only at a read.
  const liveLayout = (t: TypeReference & { def: ObjectType }) => {
    const names: string[] = [];
    const fields: IRType[] = [];
    let children: Map<string, TypeReference> | undefined;
    for (const name of Object.keys(t.def.elements)) {
      const d = t.def.elements[name];
      if (objectReference(d)) {
        (children ??= new Map()).set(name, d);
        continue;
      }
      const lane = scalarField(d);
      const cell = arrayCellType(d);
      const list = privateList(d);
      const dictionary = boxedDictionary(d);
      if (lane) fields.push(scalarType(lane));
      else if (
        typeof d === 'object' &&
        d.kind === 'list' &&
        d.elements === 'real' &&
        d.dimensions?.length &&
        d.dimensions.length <= 2 &&
        d.dimensions.every((n) => Number.isSafeInteger(n) && n > 0)
      )
        fields.push({ lane: 'real', shape: d.dimensions });
      else if (cell === 'integer' || cell === 'number')
        fields.push(
          arrayType({
            cell,
            type: cell,
            lane: cell === 'integer' ? 'integer' : 'real',
          })
        );
      else if (list) fields.push(list);
      else if (dictionary) fields.push(dictionary);
      else continue;
      names.push(name);
    }
    return { key: recordKey(t), names, fields, children };
  };

  const ref = (e: Expression & ObjectInterface): V => {
    const t = e.type.type;
    // A name can be rebound. Only a literal operand of the entry call
    // identifies the same object for the lifetime of this program.
    if (
      !cx.can.objects ||
      e.engine !== cx.root.engine ||
      !isFunction(cx.root) ||
      !cx.root.ops.includes(e) ||
      !objectReference(t) ||
      t.name !== e.typeName
    )
      decline(e, 'an object outside a direct JavaScript call');
    arrays.site(e);
    const layout = liveLayout(t);
    const index = arrays.objectRefs.push({ value: e, layout }) - 1;
    return b.op('obj.ref', [b.constant(index, 'integer')], {
      lane: 'object',
      shape: [],
      object: layout,
    });
  };

  const read = (e: Fn, v: V, name: string | undefined): V => {
    arrays.site(e);
    const layout = type(v).object!;
    if (name !== undefined) {
      const child = layout.children?.get(name);
      if (child && objectReference(child)) {
        const key = b.constant(recordKey(child), 'string');
        return b.op('obj.child', [v, b.constant(name, 'string'), key], {
          lane: 'object',
          shape: [],
          object: liveLayout(child),
        });
      }
    }
    const field =
      name === undefined
        ? undefined
        : layout.fields[layout.names.indexOf(name)];
    if (
      !field ||
      name === undefined ||
      field.lane === 'boxedList' ||
      field.lane === 'characterList' ||
      field.lane === 'stringList' ||
      field.lane === 'boxedDictionary'
    )
      decline(e, `an unsupported object field \`${name}\``);
    const op = field.shape.length ? 'obj.list' : 'obj.' + field.lane;
    return b.op(op, [v, b.constant(name, 'string')], field);
  };

  // Capture the list before computing an index that could replace it.
  // Reading one cell must not copy objects or regroup graphemes.
  const listField = (
    f: Expression,
    lane: 'characterList' | 'stringList' | 'boxedList',
    only?: 'snapshot' | 'records'
  ): V | undefined => {
    if (
      !cx.can.objects ||
      !isFunction(f, 'Field') ||
      !cx.isLibrary(f) ||
      f.nops !== 2 ||
      !isString(f.op2) ||
      !objectReference(f.op1.type.type)
    )
      return undefined;
    const name = f.op2.string;
    const list = privateList(f.op1.type.type.def.elements[name]);
    if (list?.lane !== lane) return undefined;
    if (
      only &&
      !(only === 'snapshot' && list.proven === 'integer') &&
      !namedTupleLayout(list.proven)
    )
      return undefined;
    arrays.site(f);
    const v = cx.value(f.op1)!;
    const layout = type(v).object;
    const field = layout?.fields[layout.names.indexOf(name)];
    if (field?.lane !== lane) decline(f, 'an unproven list field');
    return b.op('obj.' + lane, [v, b.constant(name, 'string')], field);
  };

  const characters = (f: Expression) => listField(f, 'characterList');
  const stringList = (f: Expression) => listField(f, 'stringList');
  const boxedList = (f: Expression, recordsOnly = false) => {
    const v = cx.can.objects && isSymbol(f) ? cx.bound(f.symbol) : undefined;
    if (
      v !== undefined &&
      type(v).lane === 'boxedList' &&
      ((!recordsOnly && objectReference(type(v).proven)) ||
        namedTupleLayout(type(v).proven))
    )
      return cx.value(f);
    return listField(f, 'boxedList', recordsOnly ? 'records' : undefined);
  };

  const collectionKey = (record: IRType) => {
    if (!arrays.collectionRecords.some((r) => r.nominal === record.nominal))
      arrays.collectionRecords.push(record);
    return b.constant(record.nominal!, 'string');
  };

  // A captured tuple list stays boxed. Read one record per loop pass.
  // Integer lists can leave a helper, so build the usual numeric value.
  const snapshot = (x: Expression, lists: ReturnType<typeof listLowering>) => {
    if (!isFunction(x, 'Field')) return undefined;
    const xs = listField(x, 'boxedList', 'snapshot');
    if (xs === undefined || type(xs).proven !== 'integer') return xs;
    return lists.over(x, integerItems(x, xs), '', (item) => item, false, x);
  };
  // Project a private list into an ordinary record field. Capture the
  // reference once, before evaluating the next constructor argument.
  let readsVariants = false;
  const recordList = (
    x: Expression,
    d: Type,
    lists: ReturnType<typeof listLowering>
  ): V | undefined => {
    if (!isFunction(x, 'Field')) return undefined;
    const dest = privateList(d);
    if (!dest) return undefined;
    const strings = dest.lane === 'stringList';
    const sum = dest.proven;
    if (!strings && sum !== 'integer' && !sumReference(sum)) return undefined;
    const xs = listField(x, strings ? 'stringList' : 'boxedList');
    if (xs === undefined) return undefined;
    const source = type(xs).proven;
    if (sum === 'integer' && source === 'integer')
      return lists.over(x, integerItems(x, xs), '', (item) => item, false, x);
    let at: (k: V) => V;
    if (strings) {
      at = (k) => b.op('strings.element', [xs, k], scalarType('string'));
    } else {
      if (
        !sumReference(sum) ||
        !sumReference(source) ||
        recordKey(source) !== recordKey(sum)
      )
        decline(x, 'a list outside the declared field type');
      readsVariants = true;
      const owner = b.constant(recordKey(sum), 'string');
      const t = variantType(cx.root.engine, sum)!;
      at = (k) => b.op('variants.element', [xs, k, owner], t);
    }
    const length = b.op(
      strings ? 'strings.length' : 'obj.length',
      [xs],
      scalarType('integer')
    );
    return lists.over(x, { length, at }, '', (item) => item, false, x);
  };
  const recordSource = (x: Expression) => {
    const xs = boxedList(x, true);
    if (xs === undefined) return undefined;
    const record = namedTupleLayout(type(xs).proven)!;
    const key = collectionKey(record);
    return {
      length: b.op('obj.length', [xs], scalarType('integer')),
      at: (k: V) => b.op('records.element', [xs, k, key], record),
    };
  };

  const dictionaryEntry = (
    f: Fn & { readonly op2: Expression & StringInterface },
    index: Expression
  ): [V, V] => {
    const name = f.op2.string;
    arrays.site(f);
    const v = cx.value(f.op1)!;
    const layout = type(v).object;
    const field = layout?.fields[layout.names.indexOf(name)];
    if (field?.lane !== 'boxedDictionary')
      decline(f, 'an unproven dictionary field');
    // Read before the key. Evaluating it can replace the field.
    const dict = b.op(
      'obj.boxedDictionary',
      [v, b.constant(name, 'string')],
      field
    );
    const key = cx.value(index)!;
    if (type(key).shape.length || type(key).lane !== 'string')
      decline(f, 'a dictionary key other than a string');
    return [dict, key];
  };

  const integerAt = (list: V, i: V) =>
    b.op('integers.at', [list, i], scalarType('integer'));

  // Capture the field before the bounds. A span supplies one-based
  // positions, while list operations use zero-based Source offsets.
  const integerSource = (e: Fn) => {
    const xs = boxedList(e.op1);
    if (xs === undefined) return undefined;
    if (type(xs).proven !== 'integer')
      decline(e, 'a slice without an integer list field');
    return integerItems(e, xs);
  };
  const integerItems = (e: Fn, xs: V) => {
    return {
      length: b.op('obj.length', [xs], scalarType('integer')),
      read: (i: V) => integerAt(xs, i),
      at: (k: V) =>
        integerAt(xs, cx.apply(e, 'Add', [k, b.constant(1, 'integer')])),
    };
  };

  let readsCharacter = false;
  const lookup = (
    e: Fn,
    lists: ReturnType<typeof listLowering>
  ): V | undefined => {
    const list = boxedList(e.op1);
    if (list !== undefined) {
      const element = type(list).proven!;
      const i = cx.value(e.op2)!;
      const index = type(i);
      if (element === 'integer' && index.lane === 'integer') {
        const read = (k: V) => integerAt(list, k);
        if (!index.shape.length) return read(i);
        if (index.shape.length === 1 && !cx.tuples.has(i))
          return lists.over(e, lists.listSource(i), '', read, false, e);
      }
      if (index.shape.length || index.lane !== 'integer')
        decline(e, 'a list field index other than an integer');
      const record = namedTupleLayout(element);
      if (record)
        return b.op('records.at', [list, i, collectionKey(record)], {
          ...record,
          mayMiss: true,
        });
      if (!objectReference(element))
        decline(e, 'an indexed field without a supported element type');
      const key = b.constant(recordKey(element), 'string');
      return b.op('obj.at', [list, i, key], {
        lane: 'object',
        shape: [],
        object: liveLayout(element),
        mayMiss: true,
      });
    }
    const xs = characters(e.op1);
    if (xs !== undefined) {
      const i = cx.value(e.op2)!;
      if (type(i).shape.length || type(i).lane !== 'integer')
        decline(e, 'a character list index other than an integer');
      readsCharacter = true;
      return b.op('chars.at', [xs, i], scalarType('string'));
    }
    const f = e.op1;
    if (!cx.can.objects || !isBoxedDictionaryField(cx, f)) return undefined;
    const [dict, key] = dictionaryEntry(f, e.op2);
    const record = namedTupleLayout(type(dict).proven);
    if (record)
      return b.op('dict.record', [dict, key, collectionKey(record)], record);
    return b.op('dict.integer', [dict, key], scalarType('integer'));
  };

  const join = (e: Fn): V | undefined => {
    const at = e.op1;
    if (
      e.nops !== 1 ||
      !isFunction(at, 'At') ||
      !cx.isLibrary(at) ||
      at.nops !== 2 ||
      !isFunction(at.op2, 'Range') ||
      !cx.isLibrary(at.op2)
    )
      return undefined;
    if (!cx.can.objects) return undefined;
    const field = characters(at.op1);
    if (field === undefined && !at.op1.type.matches('list<string | character>'))
      return undefined;
    const xs = field ?? cx.value(at.op1)!;
    if (
      field === undefined &&
      (type(xs).lane !== 'string' ||
        type(xs).shape.length !== 1 ||
        cx.tuples.has(xs))
    )
      decline(at, 'a slice without a flat list of text');
    const indexes = cx.value(at.op2)!;
    const t = type(indexes);
    if (t.lane !== 'integer' || t.shape.length !== 1)
      decline(at, 'a character slice without integer indexes');
    return b.op(
      field === undefined ? 'text.joinl.at' : 'chars.join',
      [xs, indexes],
      scalarType('string')
    );
  };

  // Characters share the string lane. A scalar result of the library
  // String operator is always a string, even when the expression type
  // still admits broadcasting because an operand is a pattern binding.
  const stringSource = (e: Expression, v: V) =>
    e.type.type === 'string' ||
    (isFunction(e, 'String') && cx.isLibrary(e)) ||
    variantString(cx, v);

  /** The receiver of the field target `target` of the store `e`, evaluated
   *  once, before the value; the name of the field and its type, or the
   *  declared type of the child object that it holds (`child`). */
  const receiverOf = (e: Fn, target: Expression) => {
    if (
      !cx.can.objects ||
      !isFunction(target, 'Field') ||
      target.nops !== 2 ||
      !isString(target.ops[1])
    )
      decline(e, 'a field store outside a local JavaScript object');
    arrays.site(e);
    // Evaluate the receiver once, before the right hand side.
    const receiver = target.ops[0];
    const scope = cx.scopes.at(-1);
    const v = cx.value(
      scope === undefined
        ? receiver.canonical
        : e.engine._inScope(scope, () => receiver.canonical)
    )!;
    const name = target.ops[1].string;
    const layout = type(v).object;
    const child = layout?.children?.get(name);
    const field = layout?.fields[layout.names.indexOf(name)];
    return { v, name, field, child };
  };

  /** The store of the value `x` in the numeric field `name`, of the type
   *  `field`, of the object `v`, for the store `e`. */
  const numericStore = (e: Fn, v: V, name: string, field: IRType, x: V): V => {
    const t = type(x);
    if (field.shape.length) {
      if (!isSubType(t, field) || t.mayMiss || t.opaque || cx.tuples.has(x))
        decline(e, 'a list field replacement without the declared shape');
      return b.op('obj.store.list', [v, b.constant(name, 'string'), x], field);
    }
    if (!isSubLane(t.lane, field.lane) || t.shape.length || t.mayMiss)
      decline(e, `a value incompatible with the ${field.lane} field`);
    return b.op(
      field.lane === 'integer' ? 'obj.store' : 'obj.store.real',
      [v, b.constant(name, 'string'), x],
      field
    );
  };

  /** The numeric field of the target `Field(p, name)` of the store `e`:
   *  `p` evaluated, as the interpreter evaluates it before the value, and
   *  the store of a value in the field. A parallel assignment evaluates the
   *  place of each target before any value. */
  const place = (e: Fn, target: Expression): ((x: V) => V) => {
    const { v, name, field } = receiverOf(e, target);
    if (!field || (field.lane !== 'integer' && field.lane !== 'real'))
      decline(e, 'a store outside a numeric field of an object');
    return (x) => numericStore(e, v, name, field, x);
  };

  const store = (e: Fn, want: boolean): V => {
    const { v, name, field, child } = receiverOf(e, e.ops[0]);
    if (child && !want) {
      const x = cx.value(e.op2)!;
      const t = type(x);
      if (t.object?.key !== recordKey(child) || t.mayMiss)
        decline(
          e,
          'a replacement without a present object of the declared type'
        );
      return b.op('obj.store.child', [v, b.constant(name, 'string'), x], t);
    }
    // Keep the boxed dictionary private. Capture the source before
    // computing the key or value, which may replace the field again.
    const rhs = e.op2;
    if (
      !want &&
      field?.lane === 'boxedDictionary' &&
      isFunction(rhs) &&
      cx.isLibrary(rhs) &&
      ((rhs.operator === 'DeleteAt' && rhs.nops === 2) ||
        (rhs.operator === 'ReplaceAt' && rhs.nops === 3)) &&
      isBoxedDictionaryField(cx, rhs.op1)
    ) {
      const [dict, key] = dictionaryEntry(rhs.op1, rhs.op2);
      if (!stringSource(rhs.op2, key))
        decline(rhs, 'a dictionary update without a proven string key');
      const record = namedTupleLayout(field.proven);
      if (namedTupleLayout(type(dict).proven)?.nominal !== record?.nominal)
        decline(rhs, 'a dictionary copy between different value types');
      const args = [dict, key];
      if (rhs.nops === 3) {
        const item = cx.value(rhs.ops[2])!;
        if (record) {
          if (!isSubType(type(item), record))
            decline(rhs, 'a dictionary value of another tuple type');
          args.push(collectionKey(record));
        } else if (type(item).lane !== 'integer' || type(item).shape.length)
          decline(rhs, 'a dictionary value other than an integer');
        args.push(item);
      }
      const copy = b.op(
        rhs.nops === 2 ? 'dict.delete' : record ? 'dict.put' : 'dict.replace',
        args,
        field
      );
      return b.op(
        'obj.store.boxedDictionary',
        [v, b.constant(name, 'string'), copy],
        field
      );
    }
    const storeList = (list: V, layout: IRType) =>
      b.op(
        'obj.store.boxedList',
        [v, b.constant(name, 'string'), list],
        layout
      );
    const record =
      field?.lane === 'boxedList' ? namedTupleLayout(field.proven) : undefined;
    const childType =
      field?.lane === 'boxedList' && objectReference(field.proven)
        ? field.proven
        : undefined;
    if (
      !want &&
      field &&
      childType &&
      isFunction(rhs, 'Take') &&
      rhs.nops === 2 &&
      cx.isLibrary(rhs)
    ) {
      const prefix = boxedList(rhs.op1);
      const source = prefix === undefined ? undefined : type(prefix).proven;
      if (
        prefix === undefined ||
        !objectReference(source) ||
        recordKey(source) !== recordKey(childType)
      )
        decline(rhs, 'a slice without a matching object list');
      const count = cx.value(rhs.op2)!;
      if (!isSubType(type(count), scalarType('integer')))
        decline(rhs, 'a slice without an integer count');
      return storeList(b.op('obj.take', [prefix, count], field), field);
    }
    // An append snapshots the source before evaluating the new element.
    if (
      !want &&
      (field?.lane === 'stringList' ||
        (field?.lane === 'boxedList' &&
          (childType || record || sumReference(field.proven)))) &&
      isFunction(rhs, 'ListJoin') &&
      cx.isLibrary(rhs) &&
      rhs.nops === 2 &&
      isFunction(rhs.op2, 'List') &&
      cx.isLibrary(rhs.op2) &&
      rhs.op2.nops === 1
    ) {
      const old = listField(rhs.op1, field.lane);
      if (old === undefined) decline(rhs, 'an append without a list field');
      const element = rhs.op2.op1;
      const item = cx.value(element)!;
      if (childType) {
        // As for obj.store.child, the object layout identifies a live
        // engine reference from obj.ref, obj.new or a checked field read.
        const source = type(old).proven;
        const owner = recordKey(childType);
        const t = type(item);
        if (
          !objectReference(source) ||
          recordKey(source) !== owner ||
          t.object?.key !== owner ||
          t.mayMiss
        )
          decline(
            rhs,
            'an append without a present object of the declared type'
          );
        return storeList(b.op('obj.append', [old, item], field), field);
      }
      if (record) {
        if (
          namedTupleLayout(type(old).proven)?.nominal !== record.nominal ||
          !isSubType(type(item), record)
        )
          decline(rhs, 'an append outside the declared tuple type');
        const copy = b.op(
          'records.append',
          [old, item, collectionKey(record)],
          field
        );
        return storeList(copy, field);
      }
      if (sumReference(field.proven)) {
        const owner = recordKey(field.proven);
        const source = type(old).proven;
        const t = type(item);
        if (
          !sumReference(source) ||
          recordKey(source) !== owner ||
          t.variant?.owner !== owner ||
          t.variant.args.length ||
          t.shape.length ||
          t.mayMiss
        )
          decline(rhs, 'an append outside the declared sum');
        sums.set(owner, field.proven);
        const copy = b.op(
          'variants.append',
          [old, item, b.constant(owner, 'string')],
          field
        );
        return storeList(copy, field);
      }
      if (
        !stringSource(element, item) ||
        type(item).lane !== 'string' ||
        type(item).shape.length ||
        type(item).mayMiss
      )
        decline(rhs, 'an append without a scalar string');
      const copy = b.op('strings.append', [old, item], field);
      return b.op(
        'obj.store.stringList',
        [v, b.constant(name, 'string'), copy],
        field
      );
    }
    if (!want && field?.lane === 'boxedList' && field.proven === 'integer') {
      const replacement = boxedList(rhs);
      if (replacement !== undefined) {
        if (type(replacement).proven !== 'integer')
          decline(rhs, 'a replacement without an integer list field');
        return storeList(replacement, field);
      }
      // Capture the old list before a call in the suffix can replace it.
      let source = rhs;
      let prefix: V | undefined;
      if (isFunction(rhs, 'ListJoin') && cx.isLibrary(rhs) && rhs.nops === 2) {
        prefix = boxedList(rhs.op1);
        if (prefix !== undefined) {
          if (type(prefix).proven !== 'integer')
            decline(rhs, 'an append without an integer list field');
          source = rhs.op2;
        }
      }
      const x =
        isFunction(source, 'List') && !source.nops && cx.isLibrary(source)
          ? cx.emptyList(source, 'integer')
          : cx.value(source)!;
      const t = type(x);
      if (
        t.lane !== 'integer' ||
        t.shape.length !== 1 ||
        t.mayMiss ||
        t.opaque ||
        cx.tuples.has(x)
      )
        decline(source, 'a replacement without a flat list of integers');
      const copy =
        prefix === undefined
          ? b.op('integers.box', [x], field)
          : b.op('integers.append', [prefix, x], field);
      return storeList(copy, field);
    }
    // A fresh boxed array replaces the field. Existing aliases still
    // refer to the old array. Keep the assignment in statement position.
    if (
      !want &&
      field?.array?.type === 'number' &&
      isFunction(e.op2, 'ArrayFrom') &&
      cx.isLibrary(e.op2)
    ) {
      const x = cx.value(e.op2)!;
      if (
        type(x).array?.type !== 'number' ||
        b.defs.get(x)?.op !== 'arr.from.list'
      )
        decline(e, 'an array field replacement without a fresh number array');
      return b.op('obj.store.array', [v, b.constant(name, 'string'), x], field);
    }
    if (!field || (field.lane !== 'integer' && field.lane !== 'real'))
      decline(e, 'a store outside a numeric field of an object');
    return numericStore(e, v, name, field, cx.value(e.ops[1])!);
  };

  // References may cross helper calls and enter private object fields.
  // Only a constructor payload can pack a boxed list in a record.
  const check = (
    p: Program,
    assignmentCount: number,
    closed: boolean
  ): void => {
    if (!usesObjectLists && !arrays.objects.length && !arrays.objectRefs.length)
      return;
    // Only fresh objects start with empty sum lists. Every element then
    // has a layout from one of this program's append sites.
    if (readsVariants && (!closed || arrays.objectRefs.length))
      decline(cx.root, 'a sum list projection with external inputs');
    arrays.variantLists.push(...variantListPlans(cx, sums, p.types, closed));
    const object = (v: V) =>
      type(v).lane === 'object' ||
      (type(v).lane === 'boxedList' &&
        (objectReference(type(v).proven) ||
          !!namedTupleLayout(type(v).proven)));
    // A character read gives text or undefined. Follow it through branch
    // and helper results, including recursion. A host argument, for example,
    // would rebox the text as a string and lose the character's identity.
    const pending = new Set<V>();
    const blocked = new Set<V>();
    const links = new Map<V, V[]>();
    const bodies = new Map(p.functions.map((f) => [f.name, f.body]));
    const link = (r: Region, outs: readonly V[]) =>
      r.yields.forEach((v, k) => {
        if (type(v).lane !== 'string') return;
        if (!links.has(v)) links.set(v, []);
        links.get(v)!.push(outs[k]);
      });
    const walk = (r: Region) => {
      for (const i of r.body) {
        if (
          i.k !== 'call' &&
          !(
            i.k === 'op' &&
            (i.op.startsWith('obj.') ||
              i.op === 'records.element' ||
              i.op === 'records.at' ||
              i.op === 'records.append')
          ) &&
          !(i.k === 'list' && payloads.has(i.out)) &&
          argsOf(i).some(object)
        )
          decline(
            cx.root,
            'a local object used outside a field access or helper call'
          );
        if (readsCharacter) {
          if (i.k === 'op' && i.op === 'chars.at') pending.add(i.out);
          if (i.k === 'call') link(bodies.get(i.fn)!, i.outs);
          if (
            i.k !== 'op' ||
            (i.op !== 'text.eq' &&
              i.op !== 'text.ne' &&
              i.op !== 'text.isundef')
          )
            for (const v of argsOf(i)) blocked.add(v);
          if (i.k === 'if') {
            link(i.then, i.outs);
            link(i.else, i.outs);
          }
        }
        for (const inner of regionsOf(i)) {
          if (readsCharacter && i.k !== 'if')
            for (const v of inner.yields) blocked.add(v);
          if (inner.yields.some(object))
            decline(cx.root, 'a local object leaving a nested region');
          walk(inner);
        }
      }
    };
    const yields = entryOf(p).body.yields;
    if (assignmentCount > 0)
      for (const v of yields.slice(-assignmentCount)) blocked.add(v);
    if (yields.some(object))
      decline(cx.root, 'a local object as a compiled result');
    for (const fn of p.functions) walk(fn.body);
    for (const v of pending) {
      if (blocked.has(v))
        decline(
          cx.root,
          'a character field read outside a result, comparison or missing test'
        );
      for (const out of links.get(v) ?? []) pending.add(out);
    }
  };
  return {
    construct,
    objectList,
    ref,
    read,
    characters,
    stringList,
    boxedList,
    integerSource,
    snapshot,
    recordList,
    recordSource,
    lookup,
    join,
    store,
    place,
    check,
  };
}
