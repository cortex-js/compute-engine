/** Declared sums on JavaScript. Resolve one level at a time so a recursive
 *  field (including a list of children) never expands the type graph. */
import { isFunction } from '../../boxed-expression/type-guards.js';
import {
  applyTypeReference,
  declarationOf,
} from '../../../common/type/reference.js';
import { substituteTypeVariables } from '../../../common/type/instantiate.js';
import type { Type, TypeReference } from '../../../common/type/types.js';
import type { Expression, IComputeEngine } from '../../global-types.js';
import { recordKey, recordOfKey } from '../../scoped-registry.js';
import { sumVariantInfo, variantOfSum } from '../../sum-representation.js';
import {
  isSubType,
  joinType,
  scalarType,
  type FieldType,
  type IRType,
  type Variant,
  type VariantListPlan,
  type V,
} from './ir.js';
import { decline, type Fn, type Lowering } from './lower-context.js';

/** The parameter of an append helper can name a recursive sum with
 *  constructors the program never uses. In a closed program every value
 *  comes from a constructor in the IR. Keep only those layouts. */
export function variantListPlans(
  cx: Lowering,
  sums: ReadonlyMap<string, TypeReference>,
  types: readonly IRType[],
  closed: boolean
): VariantListPlan[] {
  if (!sums.size) return [];
  if (!closed) decline(cx.root, 'a sum list append with external inputs');
  const layouts = new Map<
    string,
    Map<string, NonNullable<Variant['layout']>>
  >();
  for (const { variant } of types) {
    if (!variant?.layout || !sums.has(variant.owner)) continue;
    if (!layouts.has(variant.owner)) layouts.set(variant.owner, new Map());
    layouts.get(variant.owner)!.set(variant.tags[0], variant.layout);
  }
  return [...sums].map(([owner, sum]) => {
    const cases = layouts.get(owner);
    if (!cases) decline(cx.root, 'a sum list without known constructors');
    const constructors = [...cases].map(([tag, layout]) => {
      const record = variantOfSum(sum, tag);
      const info = record && sumVariantInfo(cx.root.engine, record);
      const key = layout.kind === 'tagged' ? tag : info?.bucket;
      if (!record || !key || !layout.operands.every(boxablePayload))
        decline(cx.root, 'a sum list with an unsupported payload');
      return { record, layout, key };
    });
    return { owner, constructors };
  });
}

function boxablePayload(t: FieldType): boolean {
  if (t.shape.length) return t.shape.length === 1 && t.lane === 'integer';
  return ['integer', 'real', 'string', 'boolean'].includes(t.lane);
}

function family(ce: IComputeEngine, ref: TypeReference) {
  const d = declarationOf(ref);
  if (d._sumVariants) return d;
  if (!d._sumOf) return undefined;
  const sum = recordOfKey(ce._typeRegistry, d._sumOf);
  return sum && variantOfSum(sum, d.name) === d ? sum : undefined;
}

/** An applied transparent alias can already be a union. Recover the owner
 *  only when every member of that declaration is accounted for. */
export function variantType(ce: IComputeEngine, t: Type): IRType | undefined {
  if (typeof t !== 'object') return undefined;
  const members = t.kind === 'union' ? t.types : [t];
  let sum: TypeReference | undefined;
  let args: string[] = [];
  const tags: string[] = [];
  for (const m of members) {
    if (typeof m !== 'object' || m.kind !== 'reference') return undefined;
    const owner = family(ce, m);
    if (!owner || (sum && sum !== owner)) return undefined;
    sum = owner;
    if (declarationOf(m) === owner) {
      if (members.length !== 1) return undefined;
      tags.push(...owner._sumVariants!.map((v) => v.name));
    } else tags.push(m.name);
    if (m.args?.length) {
      const params = declarationOf(m).typeParams;
      if (
        params?.length !== owner.typeParams?.length ||
        params?.some((p, i) => p.name !== owner.typeParams![i].name) ||
        !m.args.every(
          (a) =>
            typeof a === 'string' &&
            ['real', 'integer', 'boolean', 'string'].includes(a)
        )
      )
        return undefined;
      if (args.length && args.join() !== m.args.join()) return undefined;
      args = m.args as string[];
    } else if (declarationOf(m).typeParams?.length) return undefined;
  }
  if (
    !sum ||
    (t.kind === 'union' &&
      (tags.length !== sum._sumVariants!.length ||
        sum._sumVariants!.some((v) => !tags.includes(v.name))))
  )
    return undefined;
  return {
    lane: 'variant',
    shape: [],
    variant: { owner: recordKey(sum), args, tags: tags.sort() },
  };
}

function fieldType(
  ce: IComputeEngine,
  t: Type,
  constructing: boolean
): FieldType | undefined {
  // A real operand proves a number field. A host-supplied number could
  // also be complex, so the reverse projection needs a narrower type.
  if (constructing && t === 'number') return scalarType('real');
  if (t === 'integer' || t === 'real' || t === 'boolean' || t === 'string')
    return scalarType(t);
  if (typeof t === 'object' && t.kind === 'list' && !t.dimensions) {
    const item = fieldType(ce, t.elements, constructing);
    if (item && !item.shape.length) return { ...item, shape: ['carried'] };
    return undefined;
  }
  return variantType(ce, t);
}

export function variantLayout(
  ce: IComputeEngine,
  v: Variant,
  tag: string,
  constructing = false
) {
  const owner = recordOfKey(ce._typeRegistry, v.owner);
  const ref = owner && variantOfSum(owner, tag);
  const info = ref && sumVariantInfo(ce, ref);
  if (!owner || !ref?.def || !info) return undefined;
  const bindings: Record<string, Type> = Object.create(null);
  owner.typeParams?.forEach((p, i) => {
    if (v.args[i]) bindings[p.name] = v.args[i] as Type;
  });
  const raw = ref.def;
  const fields =
    info.shape === 'nothing'
      ? []
      : typeof raw === 'object' && raw.kind === 'tuple'
        ? raw.elements
        : [{ name: undefined, type: raw }];
  const used = new Set(fields.map((f) => f.name));
  const keys = fields.map(({ name }, i) => {
    if (name !== undefined && name !== '_tag') return name;
    let key = '_' + i;
    while (used.has(key)) key = '_' + key;
    used.add(key);
    return key;
  });
  const operands = fields.map((f) =>
    fieldType(
      ce,
      v.args.length ? substituteTypeVariables(f.type, bindings) : f.type,
      constructing
    )
  );
  const kind = info.policy === 'tagged' ? 'tagged' : info.shape;
  return { kind, keys, operands, fields, bucket: info.bucket } as const;
}

/**
 * Field names belong to the declaration. The JavaScript key may differ
 * (a field named _tag), and a generated positional key is never a name.
 * A single load suffices only if all reachable constructors agree on it.
 */
export function readVariantField(
  cx: Lowering,
  e: Expression,
  r: V,
  name: string | undefined
): V {
  const receiver = cx.type(r);
  if (name === undefined || receiver.shape.length || receiver.mayMiss)
    decline(
      e,
      'a declared field needs a constant name and one present variant'
    );
  let key: string | undefined;
  let cell: IRType | undefined;
  let list = false;
  for (const tag of receiver.variant!.tags) {
    const layout = variantLayout(e.engine, receiver.variant!, tag);
    const k = layout?.fields.findIndex((f) => f.name === name) ?? -1;
    if (!layout || k < 0)
      decline(e, 'no declared field ' + name + ' on ' + tag);
    const field = layout.operands[k];
    const property = layout.kind === 'tagged' ? layout.keys[k] : String(k);
    if (
      !field ||
      (key !== undefined &&
        (key !== property || list !== (field.shape.length === 1)))
    )
      decline(e, 'no common representation for field ' + name);
    key = property;
    list = field.shape.length === 1;
    const item: IRType = { ...field, shape: [] };
    cell = cell ? joinType(cell, item) : item;
    if (!cell) decline(e, 'incompatible types for field ' + name);
  }
  if (key === undefined || !cell)
    decline(e, 'no constructor for field ' + name);
  const common = { receiver, key, cell, list };
  const args = [r, cx.b.constant(key, 'string')];
  const read = (op: string, type: IRType) => {
    const out = cx.b.newValue(type);
    cx.b.emit({ k: 'op', out, op, args, common });
    return out;
  };
  const shape = list
    ? [{ v: read('variant.commonLength', scalarType('integer')) }]
    : [];
  return read('variant.common', { ...cell, shape });
}

export function constructVariant(cx: Lowering, e: Fn): number | undefined {
  const od = e.operatorDefinition as
    { _mintedTypeConstructor?: string } | undefined;
  if (od?._mintedTypeConstructor !== 'nominal') return undefined;
  const ref = e.type.type;
  if (
    typeof ref !== 'object' ||
    ref.kind !== 'reference' ||
    !family(e.engine, ref)
  )
    return undefined;
  // A constructor in a pattern body may have a type argument inferred
  // as unknown, or as never when the children are empty (node(x,
  // leaf(), leaf(), 1)). The bare field supplies the type in that case.
  // The layout check below still verifies every operand against it.
  const values = e.ops.map((x) => cx.value(x)!);
  const def = ref.def;
  const params = declarationOf(ref).typeParams;
  const args = ref.args?.map((a, k) => {
    if (
      (a !== 'unknown' && a !== 'never') ||
      typeof def !== 'object' ||
      def.kind !== 'tuple'
    )
      return a;
    const index = def.elements.findIndex(
      ({ type }) =>
        typeof type === 'object' &&
        type.kind === 'variable' &&
        type.name === params?.[k].name
    );
    if (index < 0 || values[index] === undefined) return a;
    const t = cx.type(values[index]);
    return t.shape.length ? a : (t.lane as Type);
  });
  const t = variantType(
    e.engine,
    args ? applyTypeReference(declarationOf(ref), args) : ref
  );
  const v = t?.variant;
  if (!v || v.tags.length !== 1 || v.tags[0] !== e.operator) return undefined;
  const layout = variantLayout(e.engine, v, e.operator, true);
  if (!layout || layout.operands.length !== e.nops)
    decline(e, 'a constructor outside its sum declaration');
  const operands: FieldType[] = [];
  e.ops.forEach((x, i) => {
    const expected = layout.operands[i];
    if (!expected) decline(x, 'an unsupported field of ' + e.operator);
    // No element can witness the type of an empty list. Use the field
    // declaration to supply its cell type, including for recursive lists.
    if (
      expected.shape.length &&
      isFunction(x, 'List') &&
      x.nops === 0 &&
      cx.isLibrary(x)
    )
      values[i] = cx.b.list([], {
        ...expected,
        shape: [{ v: cx.b.constant(0, 'integer') }],
      });
    const a = values[i];
    if (cx.tuples.has(a) || !isSubType(cx.type(a), expected, cx.constant))
      decline(x, 'a field outside the declared type of ' + e.operator);
    operands.push(expected);
  });
  return cx.b.list(values, {
    lane: 'variant',
    shape: [],
    variant: {
      ...v,
      layout: { kind: layout.kind, keys: layout.keys, operands },
    },
  });
}

/** Compare a tagged sum value with a constructor whose only field is
 *  an empty list, as in an AST's block([]). Only read the length in
 *  the branch where the tag proves the field exists. */
export function equalsEmptyVariant(
  cx: Lowering,
  node: Expression,
  x: V,
  y: V
): V | undefined {
  const { b } = cx;
  const a = cx.type(x);
  const c = cx.type(y).variant!;
  const layout = c.layout;
  const ctor = b.producers.get(y);
  if (
    a.shape.length ||
    a.mayMiss ||
    cx.type(y).shape.length ||
    a.variant!.owner !== c.owner ||
    c.args.length ||
    a.variant!.args.length ||
    layout?.kind !== 'tagged' ||
    layout.operands.length !== 1 ||
    layout.operands[0].shape.length !== 1 ||
    ctor?.k !== 'list' ||
    ctor.args.length !== 1
  )
    return undefined;
  const list = b.producers.get(ctor.args[0]);
  if (list?.k !== 'list' || list.args.length) return undefined;
  const tag = b.constant(c.tags[0], 'string');
  return cx.branch(
    node,
    b.op('variant.tag', [x, tag], scalarType('boolean')),
    () => {
      const key = b.constant(layout.keys[0], 'string');
      const n = b.op('variant.length', [x, tag, key], scalarType('integer'));
      return cx.apply(node, 'Equal', [n, b.constant(0, 'integer')]);
    },
    () => b.constant(false, 'boolean'),
    true
  );
}
