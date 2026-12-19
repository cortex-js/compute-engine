/** JavaScript helpers share an engine object by reference, whether the
 *  call supplies it directly or a constructor creates it during a run. */
import { arrayCellType } from '../../../common/type/array-storage.js';
import type {
  ObjectType,
  Type,
  TypeReference,
} from '../../../common/type/types.js';
import type { Expression, ObjectInterface, StringInterface } from '../../global-types.js';
import { recordKey } from '../../scoped-registry.js';
import { isFunction, isString } from '../../boxed-expression/type-guards.js';
import { argsOf, entryOf, isSubLane, regionsOf, scalarType } from './ir.js';
import type { Program, Region, V } from './ir.js';
import { decline, type Fn, type Lowering } from './lower-context.js';
import { arrayType, type arrayLowering } from './lower-arrays.js';

export function objectReference(
  t: Type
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

function integerDictionary(t: Type | undefined): boolean {
  return (
    typeof t === 'object' &&
    t.kind === 'dictionary' &&
    t.values === 'integer'
  );
}

export function isIntegerDictionaryField(
  cx: Lowering,
  f: Expression
): f is Fn & { readonly op2: Expression & StringInterface } {
  return (
    isFunction(f, 'Field') &&
    cx.isLibrary(f) &&
    f.nops === 2 &&
    isString(f.op2) &&
    objectReference(f.op1.type.type) &&
    integerDictionary(f.op1.type.type.def.elements[f.op2.string])
  );
}

export function objectLowering(
  cx: Lowering,
  arrays: ReturnType<typeof arrayLowering>,
  javascript: boolean
) {
  const { b, type } = cx;
  const construct = (e: Fn): V | undefined => {
    if (!javascript) return undefined;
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
    const values = e.ops.map((x) => cx.value(x)!);
    const fields = values.map((v, k) => {
      const d = t.def.elements[names[k]];
      const f = type(v);
      if (f.mayMiss || f.opaque || f.engine !== undefined)
        decline(e, 'an object field without a concrete value');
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
    const layout = { key: recordKey(t), names, fields };
    const index =
      arrays.objects.push({ name: t.name, pinned: e.type, layout }) - 1;
    return b.op('obj.new', [payload, b.constant(index, 'integer')], {
      lane: 'object',
      shape: [],
      object: layout,
    });
  };

  const ref = (e: Expression & ObjectInterface): V => {
    const t = e.type.type;
    // A name can be rebound. Only a literal operand of the entry call
    // identifies the same object for the lifetime of this program.
    if (
      !javascript ||
      e.engine !== cx.root.engine ||
      !isFunction(cx.root) ||
      !cx.root.ops.includes(e) ||
      !objectReference(t) ||
      t.name !== e.typeName
    )
      decline(e, 'an object outside a direct JavaScript call');
    arrays.site(e);
    // A direct argument already owns its storage. Keep only fields the
    // program can access. An access to any other field still declines.
    const names: string[] = [];
    const fields = [];
    for (const name of Object.keys(t.def.elements)) {
      const d = t.def.elements[name];
      const lane = scalarField(d);
      const cell = arrayCellType(d);
      if (lane) fields.push(scalarType(lane));
      else if (cell === 'integer' || cell === 'number')
        fields.push(
          arrayType({
            cell,
            type: cell,
            lane: cell === 'integer' ? 'integer' : 'real',
          })
        );
      else if (integerDictionary(d))
        fields.push(scalarType('integerDictionary'));
      else continue;
      names.push(name);
    }
    const layout = { key: recordKey(t), names, fields };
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
    const field =
      name === undefined
        ? undefined
        : layout.fields[layout.names.indexOf(name)];
    if (!field || name === undefined || field.lane === 'integerDictionary')
      decline(e, `an unsupported object field \`${name}\``);
    return b.op(
      'obj.' + field.lane,
      [v, b.constant(name, 'string')],
      field
    );
  };

  const lookup = (e: Fn): V | undefined => {
    const f = e.op1;
    if (!javascript || !isIntegerDictionaryField(cx, f)) return undefined;
    const name = f.op2.string;
    arrays.site(f);
    const v = cx.value(f.op1)!;
    const layout = type(v).object;
    const field = layout?.fields[layout.names.indexOf(name)];
    if (field?.lane !== 'integerDictionary')
      decline(e, 'an unproven integer dictionary field');
    // Read before the key. Evaluating it can replace the field.
    const dict = b.op(
      'obj.integerDictionary',
      [v, b.constant(name, 'string')],
      field
    );
    const key = cx.value(e.op2)!;
    if (type(key).shape.length || type(key).lane !== 'string')
      decline(e, 'a dictionary key other than a string');
    return b.op('dict.integer', [dict, key], scalarType('integer'));
  };

  const store = (e: Fn): V => {
    const target = e.ops[0];
    if (
      !javascript ||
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
    const field = layout?.fields[layout.names.indexOf(name)];
    if (!field || (field.lane !== 'integer' && field.lane !== 'real'))
      decline(e, 'a store outside a numeric field of an object');
    const x = cx.value(e.ops[1])!;
    const t = type(x);
    if (!isSubLane(t.lane, field.lane) || t.shape.length || t.mayMiss)
      decline(e, `a value incompatible with the ${field.lane} field`);
    return b.op(
      field.lane === 'integer' ? 'obj.store' : 'obj.store.real',
      [v, b.constant(name, 'string'), x],
      field
    );
  };

  // An object may cross a call between compiled functions. It never
  // enters a container, a host call, a callback slot or the entry result.
  const check = (p: Program): void => {
    if (!arrays.objects.length && !arrays.objectRefs.length) return;
    const object = (v: V) => type(v).lane === 'object';
    const walk = (r: Region) => {
      for (const i of r.body) {
        if (
          i.k !== 'call' &&
          !(i.k === 'op' && i.op.startsWith('obj.')) &&
          argsOf(i).some(object)
        )
          decline(
            cx.root,
            'a local object used outside a field access or helper call'
          );
        for (const inner of regionsOf(i)) {
          if (inner.yields.some(object))
            decline(cx.root, 'a local object leaving a nested region');
          walk(inner);
        }
      }
    };
    if (entryOf(p).body.yields.some(object))
      decline(cx.root, 'a local object as a compiled result');
    for (const fn of p.functions) walk(fn.body);
  };
  return { construct, ref, read, lookup, store, check };
}
