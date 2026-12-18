/** JavaScript objects live inside one run. Only an engine constructor
 *  creates a reference. Helpers receive that same reference. */
import { arrayCellType } from '../../../common/type/array-storage.js';
import type {
  ObjectType,
  Type,
  TypeReference,
} from '../../../common/type/types.js';
import { recordKey } from '../../scoped-registry.js';
import { isFunction, isString } from '../../boxed-expression/type-guards.js';
import { argsOf, entryOf, regionsOf, scalarType } from './ir.js';
import type { Program, Region, V } from './ir.js';
import { decline, type Fn, type Lowering } from './lower-context.js';
import type { arrayLowering } from './lower-arrays.js';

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
      if (d === 'integer' && f.lane === 'integer' && !f.shape.length)
        return scalarType('integer');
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

  const read = (e: Fn, v: V, name: string | undefined): V => {
    arrays.site(e);
    const layout = type(v).object!;
    const field =
      name === undefined
        ? undefined
        : layout.fields[layout.names.indexOf(name)];
    if (!field || name === undefined) decline(e, 'an unknown object field');
    return b.op(
      field.lane === 'array' ? 'obj.array' : 'obj.integer',
      [v, b.constant(name, 'string')],
      field
    );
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
    if (layout?.fields[layout.names.indexOf(name)]?.lane !== 'integer')
      decline(e, 'a store outside an integer field of a local object');
    const x = cx.value(e.ops[1])!;
    if (type(x).lane !== 'integer' || type(x).shape.length)
      decline(e, 'a non-integer store to an integer field');
    return b.op(
      'obj.store',
      [v, b.constant(name, 'string'), x],
      scalarType('integer')
    );
  };

  // An object may cross a call between compiled functions. It never
  // enters a container, a host call, a callback slot or the entry result.
  const check = (p: Program): void => {
    if (!arrays.objects.length) return;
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
  return { construct, read, store, check };
}
