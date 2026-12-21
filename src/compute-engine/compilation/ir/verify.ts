/**
 * The verifier of the slice IR, run after the lowering and after each pass.
 *
 * It checks that each value is defined once, that each use is dominated by
 * its definition (earlier in the same region, or in a region that encloses
 * it), that every type is well formed and names only length values that
 * are visible, and that the types agree: an operation by the signature of
 * its row in the operator table, a region instruction by its region row,
 * an `if` and a `loop` by their results and parameters, a call by the
 * function it calls.
 */

import { recordKey } from '../../scoped-registry.js';
import {
  argsOf,
  heldCell,
  treeCell,
  fitsHeldCell,
  elementType,
  dictionaryLane,
  lookupVariant,
  numericTable,
  elementIndex,
  isRecord,
  isSubLane,
  isSubType,
  lengthValues,
  mapLengths,
  outsOf,
  regionsOf,
  sameFields,
  sameShape,
  scalarType,
  sumArm,
  commonSumField,
  typeToString,
  vectorRecord,
  type FieldLength,
  type FieldType,
  type IRFunction,
  type IRType,
  type Instr,
  type Program,
  type Region,
  type V,
} from './ir.js';
import {
  operandFits,
  regionRow,
  resultType,
  rowOfOp,
  type OperatorRow,
} from './operators.js';

/** A defect of the slice compiler (a failed verification, a pass that
 *  changed the effectful instructions), not a property of the program. */
export class SliceInternalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SliceInternalError';
  }
}

/** Whether the passes check their own work: `verify()` after each pass,
 *  and the comparison of the effectful instructions before and after it
 *  (`runPasses()`). Off by default: the checks take about 40% of the time
 *  of a compile of a long list literal. On when the environment variable
 *  `CE_IR_CHECKS` is `1` when this module loads (the Jest setup sets it),
 *  or after `setPassChecks(true)`. */
let passChecks =
  (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env?.CE_IR_CHECKS === '1';

/** Turn the checks of the passes on or off; returns the previous state. */
export function setPassChecks(on: boolean): boolean {
  const was = passChecks;
  passChecks = on;
  return was;
}

export function passChecksOn(): boolean {
  return passChecks;
}

function objectListOwner(t: IRType): string | undefined {
  const ref = t.proven;
  if (
    t.lane === 'boxedList' &&
    typeof ref === 'object' &&
    ref.kind === 'reference' &&
    typeof ref.def === 'object' &&
    ref.def.kind === 'object'
  )
    return recordKey(ref);
  return undefined;
}

function sumListOwner(t: IRType): string | undefined {
  const sum = t.proven;
  return t.lane === 'boxedList' &&
    typeof sum === 'object' &&
    sum.kind === 'reference' &&
    sum._sumVariants
    ? recordKey(sum)
    : undefined;
}

export function verify(p: Program, rows: readonly OperatorRow[]): void {
  const recordListLayout = (t: IRType) => {
    const ref = t.proven;
    if (
      t.lane !== 'boxedList' ||
      typeof ref !== 'object' ||
      ref.kind !== 'reference'
    )
      return undefined;
    const key = recordKey(ref);
    return p.arrays?.collectionRecords?.find((r) => r.nominal === key);
  };
  const defined = new Set<V>();
  const constants = new Map<V, number>();
  const strings = new Map<V, string>();
  // The list alternative whose length each sum.length or tree.length read.
  const listLengths = new Map<V, V>();
  /** The record and the field index of each `field.len`. */
  const fieldLengths = new Map<V, readonly [V, number]>();
  const fail = (what: string): never => {
    throw new SliceInternalError(`IR verifier: ${what}`);
  };
  const type = (v: V): IRType => p.types[v] ?? fail(`v${v} has no type`);
  const constant = (v: V) => constants.get(v);
  const same = (a: IRType['shape'], b: IRType['shape']) =>
    sameShape(a, b, constant);
  const sub = (a: V, t: FieldType, where: string) => {
    if (!isSubType(type(a), t, constant))
      fail(
        `${where}: v${a} is ${typeToString(type(a))}, not ${typeToString(t)}`
      );
  };
  const equal = (a: IRType, b: IRType) =>
    isSubType(a, b, constant) && isSubType(b, a, constant);
  const fn = (name: string): IRFunction =>
    p.functions.find((f) => f.name === name) ?? fail(`no function ${name}`);

  // A nested pattern can read the same immutable field twice, once
  // in a guard and once in the body. Identify it by the path from the
  // original subject. A short-circuit test yields false on failure, so
  // its true branch inherits every test on the successful path.
  const paths = new Map<V, string>();
  const path = (v: V) => paths.get(v) ?? String(v);
  type Fact = { subject: string; tag: string };
  const tests = new Map<V, Fact[]>();
  const falseValues = new Set<V>();
  const directTests = new Set<V>();
  const lengths = new Map<V, string>();
  // Before hoisting, a conjunction is an if with a false alternative.
  // After hoisting it can be a boolean and. Only success proves both.
  const conjunction = (out: V, a: V, b: V) => {
    const x = tests.get(a),
      y = tests.get(b);
    if (x && y) tests.set(out, [...new Set([...x, ...y])]);
    else if (x || y) tests.set(out, (x ?? y)!);
  };
  const active: Fact[] = [];
  const excluded: Fact[] = [];
  const region = (r: Region, visible: Set<V>) => {
    const scope = new Set(visible);
    const define = (v: V) => {
      const t = type(v);
      if (
        ![
          'real',
          'integer',
          'boolean',
          'complex',
          'color',
          'string',
          'rows',
          'record',
          'nothing',
          'array',
          'object',
          'stringList',
          'boxedList',
          'characterList',
          'boxedDictionary',
          'held',
          'callable',
          'variant',
          'sum',
        ].includes(t.lane)
      )
        fail(`v${v}: lane ${t.lane}`);
      if (
        (t.lane === 'variant') !== !!t.variant ||
        (t.variant && (!t.variant.tags.length || t.shape.length > 1))
      )
        fail('invalid declared sum');
      if (t.lane === 'held' && !heldCell(t)) fail(`v${v}: invalid folded type`);
      // A sum: two or more arms of different kinds, scalar or in a flat list.
      if ((t.lane === 'sum') !== (t.arms !== undefined))
        fail(`v${v}: arms of ${typeToString(t)}`);
      if (t.lane === 'sum') {
        const kinds = t.arms!.map(sumArm);
        if (
          t.shape.length > 1 ||
          kinds.length < 2 ||
          kinds.includes(undefined) ||
          t.arms!.some((a) => typeof a.shape[0] === 'object') ||
          new Set(kinds).size !== kinds.length
        )
          fail(`v${v}: the sum ${typeToString(t)}`);
      }
      // Lists of records and local lists of arrays have rank 1.
      if (t.lane === 'record' && t.shape.length > 1)
        fail(`v${v}: a list of lists of records`);
      // A space is of a colour; a colour whose head is not known
      // (`IRType.mixed`) is a join in OKLCh or an input in sRGB.
      if (
        (t.space !== undefined && t.lane !== 'color') ||
        (t.mixed === true && t.space !== 'oklch' && t.space !== 'rgb')
      )
        fail(`v${v}: a space of ${typeToString(t)}`);
      if (
        (t.lane === 'object') !== !!t.object ||
        (t.object && t.shape.length > 0)
      )
        fail(`v${v}: an object without a layout or a list of objects`);
      if (
        (t.lane === 'array') !== (t.array !== undefined) ||
        (t.lane === 'array' &&
          t.shape.length > 0 &&
          (t.shape.length !== 1 ||
            (t.array?.type !== 'number' &&
              (t.array?.lane !== 'integer' || t.array.tuple || t.array.color))))
      )
        fail(`v${v}: an array of no cells, or an unsupported list of arrays`);
      for (const n of t.shape as readonly FieldLength[])
        if (
          typeof n === 'number'
            ? !(Number.isInteger(n) && n > 0)
            : n === 'carried'
        )
          fail(`v${v}: shape ${JSON.stringify(t.shape)}`);
      // The field types of a record: static lengths, and a carried length
      // at the first axis of a field only (`FieldLength`).
      const fieldShapes = (x: FieldType): boolean =>
        (x.fields ?? []).every(
          (f, j) =>
            f.shape.every(
              (n, k) =>
                typeof n === 'number' ||
                (n === 'carried' && k === 0 && x.marks?.[j] !== 0)
            ) && fieldShapes(f)
        );
      if (!fieldShapes(t)) fail(`v${v}: the fields of ${typeToString(t)}`);
      for (const n of lengthValues(t)) {
        if (!scope.has(n)) fail(`v${v}: the length v${n} is not visible`);
        sub(n, scalarType('integer'), `the length of v${v}`);
      }
      if (defined.has(v)) fail(`v${v} is defined twice`);
      defined.add(v);
      scope.add(v);
    };
    r.params.forEach(define);
    for (const i of r.body) {
      for (const v of argsOf(i))
        if (!scope.has(v)) fail(`${i.k}: v${v} is not defined before its use`);
      // The regions first: an `if` reads the constants of its arms.
      if (i.k === 'if') {
        const facts = tests.get(i.cond) ?? [];
        active.push(...facts);
        region(i.then, scope);
        active.length -= facts.length;
        // Failure of a conjunction does not exclude its first tag.
        const single = facts.length === 1 && directTests.has(i.cond);
        if (single) excluded.push(facts[0]);
        region(i.else, scope);
        if (single) excluded.pop();
        i.outs.forEach((out, k) => {
          if (falseValues.has(i.else.yields[k]))
            conjunction(out, i.cond, i.then.yields[k]);
        });
      } else for (const inner of regionsOf(i)) region(inner, scope);
      instr(i);
      outsOf(i).forEach(define);
    }
    for (const v of r.yields)
      if (!scope.has(v)) fail(`yield: v${v} is not defined`);
  };

  const instr = (i: Instr) => {
    switch (i.k) {
      case 'const': {
        const t = type(i.out);
        const { lane, value } = i.value;
        const ok =
          t.shape.length === 0 &&
          t.lane === lane &&
          (lane === 'boolean'
            ? typeof value === 'boolean'
            : lane === 'complex'
              ? typeof value === 'object' &&
                typeof value.re === 'number' &&
                typeof value.im === 'number'
              : typeof value === 'bigint'
                ? lane === 'integer'
                : typeof value === 'number' &&
                  // A folded integer operation can give NaN (`Mod(1, 0)`).
                  (lane === 'real' ||
                    !Number.isFinite(value) ||
                    Number.isInteger(value)));
        const text =
          t.shape.length === 0 &&
          t.lane === 'string' &&
          lane === 'string' &&
          typeof value === 'string';
        if (!ok && !text)
          fail(`const v${i.out}: ${String(value)} is not a ${typeToString(t)}`);
        if (typeof value === 'number') constants.set(i.out, value);
        if (value === false) falseValues.add(i.out);
        if (text) strings.set(i.out, value);
        return;
      }
      case 'op': {
        if (
          i.op === 'and' &&
          i.args.length === 2 &&
          equal(type(i.out), scalarType('boolean'))
        )
          conjunction(i.out, i.args[0], i.args[1]);
        if (i.op === 'integers.at' && type(i.args[0]).proven !== 'integer')
          fail('invalid integer list access');
        if (i.op === 'integers.box' || i.op === 'integers.append') {
          const values = type(i.args.at(-1)!);
          if (
            values.lane !== 'integer' ||
            values.shape.length !== 1 ||
            values.mayMiss ||
            values.opaque ||
            type(i.out).lane !== 'boxedList' ||
            type(i.out).shape.length ||
            type(i.out).proven !== 'integer' ||
            (i.op === 'integers.append' &&
              (type(i.args[0]).lane !== 'boxedList' ||
                type(i.args[0]).proven !== 'integer'))
          )
            fail('invalid integer list replacement');
          return;
        }
        if (i.op === 'record.missing') {
          const t = type(i.out);
          if (
            i.args.length ||
            !isRecord(t) ||
            !t.nominal ||
            !t.mayMiss ||
            !t.names ||
            !t.fields?.some((f) => f.lane === 'string') ||
            t.fields.some(
              (f) =>
                f.shape.length || (f.lane !== 'string' && f.lane !== 'integer')
            )
          )
            fail('invalid missing record');
          return;
        }
        if (i.op === 'dict.record' || i.op === 'dict.put') {
          const [dict, key, tag, item] = i.args;
          const source = type(dict);
          const ref = source.proven;
          const owner = strings.get(tag);
          const layout = p.arrays?.collectionRecords?.find(
            (r) => r.nominal === owner
          );
          if (
            source.lane !== 'boxedDictionary' ||
            typeof ref !== 'object' ||
            ref.kind !== 'reference' ||
            recordKey(ref) !== owner ||
            !equal(type(key), scalarType('string')) ||
            !layout ||
            (i.op === 'dict.record'
              ? !equal(type(i.out), layout)
              : !isSubType(type(item), layout) ||
                !equal(source, type(i.out)) ||
                ref !== type(i.out).proven)
          )
            fail('invalid dictionary record');
          return;
        }
        if (
          i.op === 'dict.integer' ||
          i.op === 'dict.replace' ||
          i.op === 'dict.delete'
        ) {
          const ref = type(i.args[0]).proven;
          if (
            (i.op !== 'dict.delete' && ref !== 'integer') ||
            (i.op !== 'dict.integer' && type(i.out).proven !== ref)
          )
            fail('inconsistent dictionary value type');
        }
        if (i.op === 'obj.emptyList' || i.op === 'obj.emptyDictionary') {
          const t = type(i.out);
          const ref = t.proven;
          const tuple =
            typeof ref === 'object' &&
            ref.kind === 'reference' &&
            typeof ref.def === 'object' &&
            ref.def.kind === 'tuple';
          if (
            ref !== 'integer' &&
            !tuple &&
            !objectListOwner(t) &&
            !sumListOwner(t)
          )
            fail('invalid empty collection element type');
        }
        if (i.op === 'obj.present') {
          const out = type(i.out);
          if (
            !out.object ||
            out.mayMiss ||
            !equal(type(i.args[0]), scalarType('boolean')) ||
            type(i.args[1]).object?.key !== out.object.key
          )
            fail('invalid present object');
          return;
        }
        if (i.op === 'obj.take') {
          const owner = objectListOwner(type(i.out));
          if (
            !owner ||
            objectListOwner(type(i.args[0])) !== owner ||
            !equal(type(i.args[1]), scalarType('integer'))
          )
            fail('invalid object list slice');
          return;
        }
        if (i.op === 'obj.singleton') {
          const owner = objectListOwner(type(i.out));
          const item = type(i.args[0]);
          if (!owner || item.object?.key !== owner || item.mayMiss)
            fail('invalid singleton object list');
          return;
        }
        if (i.op === 'obj.append') {
          const owner = objectListOwner(type(i.args[0]));
          const item = type(i.args[1]);
          if (
            !owner ||
            item.object?.key !== owner ||
            item.mayMiss ||
            objectListOwner(type(i.out)) !== owner
          )
            fail('invalid object list append');
          return;
        }
        if (i.op === 'records.box') {
          const layout = recordListLayout(type(i.out));
          const values = type(i.args[0]);
          if (
            !layout ||
            layout.nominal !== strings.get(i.args[1]) ||
            values.shape.length !== 1 ||
            values.mayMiss ||
            values.opaque ||
            !isSubType(elementType(values), layout)
          )
            fail('invalid named tuple list initializer');
          return;
        }
        if (i.op === 'records.element' || i.op === 'records.at') {
          const layout = recordListLayout(type(i.args[0]));
          if (
            !layout ||
            !equal(type(i.args[1]), scalarType('integer')) ||
            layout.nominal !== strings.get(i.args[2]) ||
            !equal(
              type(i.out),
              i.op === 'records.at' ? { ...layout, mayMiss: true } : layout
            )
          )
            fail('invalid record list element');
          return;
        }
        if (i.op === 'records.append') {
          const source = type(i.args[0]);
          const layout = recordListLayout(source);
          if (
            !layout ||
            layout.nominal !== strings.get(i.args[2]) ||
            !isSubType(type(i.args[1]), layout) ||
            !equal(source, type(i.out)) ||
            recordListLayout(type(i.out)) !== layout
          )
            fail('invalid record list append');
          return;
        }
        if (i.op === 'variants.element') {
          const owner = strings.get(i.args[2]);
          const item = type(i.out);
          if (
            !owner ||
            sumListOwner(type(i.args[0])) !== owner ||
            !equal(type(i.args[1]), scalarType('integer')) ||
            item.variant?.owner !== owner ||
            item.variant.args.length ||
            item.shape.length ||
            item.mayMiss
          )
            fail('invalid sum list element');
          return;
        }
        if (i.op === 'variants.append') {
          const source = type(i.args[0]);
          const item = type(i.args[1]);
          const owner = strings.get(i.args[2]);
          if (
            owner === undefined ||
            sumListOwner(source) !== owner ||
            sumListOwner(type(i.out)) !== owner ||
            item.variant?.owner !== owner ||
            item.shape.length ||
            item.mayMiss ||
            !p.arrays?.variantLists?.some((s) => s.owner === owner) ||
            !equal(source, type(i.out))
          )
            fail('invalid sum list append');
          return;
        }
        if (i.op === 'obj.child' || i.op === 'obj.store.child') {
          const [parent, field, arg] = i.args;
          const name = strings.get(field);
          const child =
            name === undefined
              ? undefined
              : type(parent).object?.children?.get(name);
          const out = type(i.out);
          if (
            !child ||
            out.object?.key !== recordKey(child) ||
            out.mayMiss ||
            (i.op === 'obj.child'
              ? strings.get(arg) !== recordKey(child)
              : type(arg).mayMiss || !equal(type(arg), out))
          )
            fail('invalid nested object field');
          return;
        }
        if (i.op === 'obj.at') {
          const list = type(i.args[0]);
          const element = list.proven;
          const out = type(i.out);
          if (
            list.lane !== 'boxedList' ||
            typeof element !== 'object' ||
            element.kind !== 'reference' ||
            !equal(type(i.args[1]), scalarType('integer')) ||
            strings.get(i.args[2]) !== recordKey(element) ||
            out.object?.key !== recordKey(element) ||
            !out.mayMiss
          )
            fail('invalid object list access');
          return;
        }
        if (i.op === 'obj.ref') {
          const ref = p.arrays?.objectRefs?.[constant(i.args[0]) ?? -1];
          if (!ref || ref.layout !== type(i.out).object)
            fail('invalid object reference');
          return;
        }
        if (i.op === 'obj.new') {
          const payload = type(i.args[0]);
          const layout = type(i.out).object;
          const call = p.arrays?.objects?.[constant(i.args[1]) ?? -1];
          if (
            !layout ||
            call?.layout !== layout ||
            !isRecord(payload) ||
            payload.names ||
            payload.fields?.length !== layout.fields.length ||
            layout.fields.some((f, k) => {
              const value = payload.fields![k];
              if (!isSubType(value, f)) return true;
              const child = layout.children?.get(layout.names[k]);
              return child
                ? value.mayMiss || value.object?.key !== recordKey(child)
                : !!value.object;
            })
          )
            fail('invalid object constructor');
          return;
        }
        if (
          i.op === 'obj.store.boxedList' ||
          i.op === 'obj.store.stringList' ||
          i.op === 'obj.stringList' ||
          i.op === 'obj.boxedList' ||
          i.op === 'obj.characterList' ||
          i.op === 'obj.boxedDictionary' ||
          i.op === 'obj.list' ||
          i.op === 'obj.store.list' ||
          i.op === 'obj.array' ||
          i.op === 'obj.integer' ||
          i.op === 'obj.real' ||
          i.op === 'obj.store.boxedDictionary' ||
          i.op === 'obj.store.array' ||
          i.op === 'obj.store.real' ||
          i.op === 'obj.store'
        ) {
          const layout = type(i.args[0]).object;
          const key = strings.get(i.args[1]);
          const field =
            layout && key !== undefined
              ? layout.fields[layout.names.indexOf(key)]
              : undefined;
          const store = i.op.startsWith('obj.store');
          const lane =
            i.op === 'obj.store' ? 'integer' : i.op.split('.').at(-1);
          if (
            !field ||
            (lane === 'list'
              ? field.lane !== 'real' || !field.shape.length
              : field.lane !== lane || field.shape.length > 0) ||
            (lane === 'boxedDictionary' &&
              (field.proven !== type(i.out).proven ||
                (store && field.proven !== type(i.args[2]).proven))) ||
            (lane === 'boxedList' && field.proven !== type(i.out).proven) ||
            (lane === 'boxedList' &&
              store &&
              (type(i.args[2]).proven !== field.proven ||
                (field.proven !== 'integer' &&
                  objectListOwner(field) === undefined &&
                  sumListOwner(field) === undefined &&
                  !recordListLayout(field)))) ||
            !equal(field, type(i.out)) ||
            (store && !isSubType(type(i.args[2]), field))
          )
            fail('invalid object field access');
          return;
        }
        if (i.op === 'lookup.variant') {
          const out = type(i.out);
          const expected = lookupVariant(type(i.args[0]), out);
          if (
            i.args.length !== 2 ||
            !equal(type(i.args[1]), scalarType('string')) ||
            !expected ||
            !equal(expected, out)
          )
            fail('invalid dictionary lookup of a variant');
          return;
        }
        if (i.op === 'lookup.nested') {
          if (!numericTable(type(i.args[0])))
            fail('invalid nested numeric dictionary lookup');
        } else if (i.op.startsWith('lookup.')) {
          const lane = dictionaryLane(type(i.args[0]));
          if (!lane || !isSubLane(lane, type(i.out).lane))
            fail('dictionary fields do not fit the lookup result');
        }
        // The field at a constant index of a record: the type of that
        // field. A field whose first-axis length is carried is read with
        // the length that a `field.len` of the same record and index gave
        // before it (`field()` of `lower-records.ts`). A pass can replace
        // the record with one of a static length there (a call inlined
        // with a decided `if`): the `field.len` is then that length.
        if (i.op === 'field' || i.op === 'field.len') {
          const [r, k] = i.args;
          const f = type(r).fields?.[constant(k) ?? -1];
          if (!isRecord(type(r)) || f === undefined)
            fail(`${i.op} v${i.out}: not a field of a record`);
          if (i.op === 'field.len') {
            if (f!.shape.length === 0)
              fail(`field.len v${i.out}: a field that is not a list`);
            if (!equal(type(i.out), scalarType('integer')))
              fail(`field.len v${i.out}: the result is not an integer`);
            fieldLengths.set(i.out, [r, constant(k)!]);
            return;
          }
          const out = type(i.out);
          const n = out.shape[0];
          const carried = f!.shape[0] === 'carried';
          const read =
            typeof n === 'object' ? fieldLengths.get(n.v) : undefined;
          const measured = read?.[0] === r && read[1] === constant(k);
          if (carried && !measured)
            fail(
              `field v${i.out}: a carried length that is not the field.len of v${r} at ${constant(k)}`
            );
          const want: FieldType = measured
            ? { ...f!, shape: [n, ...f!.shape.slice(1)] }
            : f!;
          if (!(
            isSubType(out, want, constant) && isSubType(want, out, constant)
          ))
            fail(`field v${i.out}: the result is not ${typeToString(f!)}`);
          return;
        }
        // A call of a function of the host (`Program.hosts`): each operand
        // of the lane and the rank of the argument it was made for (a
        // record of the same fields), and a scalar of the lane of its
        // value (CE-1652, step 5).
        const host = /^call\.host(\d+)$/.exec(i.op);
        const h = host === null ? undefined : p.hosts?.[Number(host[1])];
        if (h !== undefined) {
          if (i.args.length !== h.types.length)
            fail(`${i.op} has ${i.args.length} operands`);
          i.args.forEach((a, k) => {
            const [t, u] = [type(a), h.types[k]];
            if (
              t.lane !== u.lane ||
              t.shape.length !== u.shape.length ||
              !sameFields(t, u, 'loose')
            )
              fail(`${i.op}: operand ${k} is ${typeToString(t)}`);
          });
          const r = scalarType(h.result === 'nothing' ? 'real' : h.result);
          if (!equal(type(i.out), r))
            fail(`${i.op} v${i.out}: the result is not ${typeToString(r)}`);
          return;
        }
        // The store of a slot of the record of compiled code (CE-1988): an
        // integer index and a value of any type, which the slot holds as
        // it is.
        if (i.op === 'slots.store') {
          if (i.args.length !== 2 || type(i.args[0]).lane !== 'integer')
            fail(`${i.op}: not an index and a value`);
          if (!equal(type(i.out), scalarType('real')))
            fail(`${i.op} v${i.out}: the result is not real`);
          return;
        }
        // An array (`arr.ref`, a construction): the verifier reads the
        // cells from its type, which the signature does not state.
        if (rowOfOp(rows, i.op)?.signature[1] === 'array') {
          if (type(i.out).lane !== 'array')
            fail(`${i.op} v${i.out}: the result is not an array`);
          i.args.forEach((a, k) => {
            const row = rowOfOp(rows, i.op)!;
            if (!operandFits(row.row, row.signature[0], k, type(a), isSubLane))
              fail(`${i.op}: operand ${k} is ${typeToString(type(a))}`);
          });
          return;
        }
        if (i.op === 'variant.common' || i.op === 'variant.commonLength') {
          const [v, k] = i.args;
          const proof = i.common;
          const t = type(v);
          if (
            !proof ||
            i.args.length !== 2 ||
            strings.get(k) !== proof.key ||
            !t.variant ||
            t.mayMiss ||
            t.shape.length ||
            !isSubType(t, proof.receiver)
          )
            return fail('a field needs a common key on every possible variant');
          const field = path(v) + JSON.stringify([proof.key]);
          const out = type(i.out);
          if (i.op === 'variant.commonLength') {
            if (!proof.list || !equal(out, scalarType('integer')))
              fail('a common length needs a list field');
            lengths.set(i.out, field);
          } else {
            const n = out.shape[0];
            if (
              out.shape.length !== Number(proof.list) ||
              (n !== undefined &&
                (typeof n === 'number' || lengths.get(n.v) !== field)) ||
              !equal({ ...out, shape: [] }, proof.cell)
            )
              fail('a common field needs its declared type and length');
            if (out.variant) paths.set(i.out, field);
          }
          return;
        }
        if (i.op.startsWith('variant.') && i.op !== 'variant.absent') {
          const [v, tagValue, key] = i.args;
          const t = type(v);
          const tag = strings.get(tagValue);
          const subject = path(v);
          if (!t.variant || t.shape.length || t.mayMiss || tag === undefined)
            return fail(
              'a variant operation needs one present subject and a tag'
            );
          if (i.args.length === 2) {
            tests.set(i.out, [{ subject, tag }]);
            directTests.add(i.out);
          } else {
            const proves = (f: Fact) => f.subject === subject && f.tag === tag;
            if (
              !active.some(proves) &&
              t.variant.tags.some(
                (other) =>
                  other !== tag &&
                  !excluded.some(
                    (f) => f.subject === subject && f.tag === other
                  )
              )
            )
              fail('a variant field read outside its constructor branch');
            if (i.args.length !== 3 || !strings.has(key))
              fail('a variant field needs a constant key');
            const field = subject + JSON.stringify([tag, strings.get(key)]);
            const out = type(i.out);
            if (i.op === 'variant.size' || i.op === 'variant.length') {
              if (!equal(out, scalarType('integer')))
                fail('invalid variant field length');
              lengths.set(i.out, field);
            } else {
              const n = out.shape[0];
              if (
                n !== undefined &&
                (typeof n === 'number' || lengths.get(n.v) !== field)
              )
                fail('a variant field needs its own length');
              if (out.variant) paths.set(i.out, field);
            }
            return;
          }
        }
        if (i.op === 'tree.fold') {
          const cell = treeCell(type(i.out));
          const [v] = i.args;
          if (
            !cell ||
            i.args.length !== 1 ||
            !fitsHeldCell(cell, type(v), constant(v))
          )
            fail('tree.fold: expected a proven leaf or list of children');
          return;
        }
        // The list view must use the length of this very tree.
        if (
          i.op === 'tree.length' ||
          ((i.op === 'sum.is.list' || i.op === 'sum.take.list') &&
            type(i.args[0]).lane === 'held')
        ) {
          const cell = treeCell(type(i.args[0]));
          const out = type(i.out);
          if (!cell || i.args.length !== 1)
            fail(`${i.op}: expected a present tree`);
          if (i.op === 'sum.take.list') {
            const n = out.shape[0];
            if (
              out.shape.length !== 1 ||
              typeof n !== 'object' ||
              listLengths.get(n.v) !== i.args[0] ||
              out.mayMiss ||
              heldCell(out) !== cell
            )
              fail('sum.take.list: expected the children of the tree');
          } else {
            const length = i.op === 'tree.length';
            if (!equal(out, scalarType(length ? 'integer' : 'boolean')))
              fail(`${i.op}: invalid tree operation result`);
            if (length) listLengths.set(i.out, i.args[0]);
          }
          return;
        }
        // A read of a sum (`sum.is.<kind>`, `sum.take.<lane>`, `sum.rest`):
        // of a sum, or of a value of one arm (a pass can replace the sum
        // with the value of the arm taken); `sum.rest` gives a sum of
        // arms of its operand.
        if (i.op === 'sum.rest' && type(i.args[0]).variant) {
          const out = type(i.out);
          if (
            out.mayMiss ||
            !isSubType(type(i.args[0]), { ...out, mayMiss: true })
          )
            fail('wrong type after discharging an absent variant');
          return;
        }
        if (i.op === 'sum.output') {
          if (
            i.args.length !== 1 ||
            type(i.out).lane !== 'sum' ||
            !equal(type(i.out), type(i.args[0]))
          )
            fail('sum.output: expected a sum');
          return;
        }
        if (i.op === 'sum.present') {
          const out = type(i.out);
          if (
            i.args.length !== 2 ||
            (!out.variant &&
              out.lane !== 'sum' &&
              out.lane !== 'held' &&
              !isRecord(out)) ||
            out.mayMiss ||
            out.shape.length !== 0 ||
            !equal(type(i.args[0]), scalarType('boolean')) ||
            !isSubType(type(i.args[1]), { ...out, mayMiss: true }, constant)
          )
            fail('sum.present: expected a boolean and a scalar value');
          return;
        }
        if (i.op.startsWith('sum.')) {
          const [t, out] = [type(i.args[0]), type(i.out)];
          if (i.op === 'sum.field' || i.op === 'sum.named') {
            const named = i.op === 'sum.named';
            const index = named ? strings.get(i.args[1]) : constant(i.args[1]);
            const field =
              index === undefined ? undefined : commonSumField(t, index);
            if (
              i.args.length !== 2 ||
              !field ||
              !equal(
                type(i.args[1]),
                scalarType(named ? 'string' : 'integer')
              ) ||
              out.lane === 'sum' ||
              !isSubType(field, out, constant)
            )
              fail(`${i.op}: expected a common field`);
            return;
          }
          const key =
            i.op === 'sum.is.nominal'
              ? 'string'
              : i.op === 'sum.is.width'
                ? 'integer'
                : undefined;
          if (
            (key
              ? i.args.length !== 2 || !equal(type(i.args[1]), scalarType(key))
              : i.args.length !== 1) ||
            (t.lane === 'sum' || (t.lane === 'held' && i.op === 'sum.absent')
              ? t.shape.length !== 0
              : sumArm(t) === undefined)
          )
            fail(`${i.op}: its operand is ${typeToString(t)}`);
          if (i.op === 'sum.take.record') {
            if (!isRecord(out) || !isSubType(out, t, constant))
              fail('sum.take.record: expected a record arm');
            return;
          }
          if (i.op === 'sum.length') {
            const arms = t.arms ?? [t];
            if (
              !arms.some((a) => sumArm(a) === 'list') &&
              !arms.every((a) => a.head === 'Tuple')
            )
              fail(
                'sum.length: expected a list alternative or positional tuples'
              );
            listLengths.set(i.out, i.args[0]);
          }
          if (i.op === 'sum.take.list') {
            const n = out.shape[0];
            if (
              (typeof n === 'object' && listLengths.get(n.v) !== i.args[0]) ||
              sumArm(out) !== 'list' ||
              (t.lane === 'sum' && !isSubType(out, t, constant))
            )
              fail('sum.take.list: the result is not a list arm');
            return;
          }
          const want =
            i.op === 'sum.rest' ? undefined : rowOfOp(rows, i.op)?.signature[1];
          if (
            want === undefined
              ? i.op !== 'sum.rest' ||
                out.lane !== 'sum' ||
                (t.lane === 'sum' && !isSubType(out, t, constant))
              : !equal(out, scalarType(want as IRType['lane']))
          )
            fail(`${i.op} v${i.out}: the result is ${typeToString(out)}`);
          return;
        }
        const found =
          rowOfOp(rows, i.op) ?? fail(`no row for the operation ${i.op}`);
        const { row, signature } = found;
        if (i.args.length !== (typeof row.arity === 'number' ? row.arity : 2))
          fail(`${i.op} has ${i.args.length} operands`);
        i.args.forEach((a, k) => {
          if (!operandFits(row, signature[0], k, type(a), isSubLane))
            fail(`${i.op}: operand ${k} is ${typeToString(type(a))}`);
        });
        // The read of a tuple cell on GLSL: its four bytes, or the record
        // of the nominal type of the cell (`vectorRecord()`).
        const r: IRType =
          i.op === 'arr.get4'
            ? vectorRecord(type(i.out)) === 4 &&
              type(i.out).nominal === type(i.args[0]).array?.tuple?.tag
              ? type(i.out)
              : { lane: 'integer', shape: [4] }
            : (resultType(found.signature, i.args.map(type), same) ??
              fail(`${i.op}: lists of two shapes`));
        // A colour that can be of several spaces (`IRType.mixed`) is of
        // the type of its space.
        const { mixed: _, ...out } = type(i.out);
        if (i.op === 'atu' && (r.variant || r.lane === 'held')) {
          const n = type(i.args[0]).shape[0];
          const length = typeof n === 'number' ? n : constant(n.v);
          if (
            !out.mayMiss &&
            elementIndex(length, constant(i.args[1])) === undefined
          )
            fail('unchecked read of a recursive value');
          if (!isSubType(r, out, constant))
            fail('wrong recursive element type');
          return;
        }
        if (!equal(out, r))
          fail(`${i.op} v${i.out}: the result is not ${typeToString(r)}`);
        return;
      }
      case 'numbers': {
        const t = type(i.out);
        if (
          t.shape.length !== 1 ||
          t.shape[0] !== i.values.length ||
          !(
            t.lane === 'real' ||
            (t.lane === 'integer' && i.values.every(Number.isSafeInteger))
          ) ||
          t.storage !== undefined ||
          t.fields !== undefined
        )
          fail(`numbers v${i.out}: not a ${typeToString(t)}`);
        return;
      }
      case 'list': {
        const t = type(i.out);
        if (t.variant && !t.shape.length) {
          const layout = t.variant.layout;
          if (
            !layout ||
            t.variant.tags.length !== 1 ||
            layout.keys.length !== i.args.length ||
            layout.operands.length !== i.args.length
          )
            fail('invalid variant construction');
          return i.args.forEach((v, k) =>
            sub(v, layout!.operands[k], 'variant field')
          );
        }
        // A record: one value per field, of the field's type.
        if (isRecord(t)) {
          if (t.fields?.length !== i.args.length)
            fail(`record v${i.out}: ${i.args.length} fields`);
          return i.args.forEach((a, k) =>
            sub(a, t.fields![k], `record v${i.out}`)
          );
        }
        // A list of lists of run-time length (the value of the lane `rows`,
        // not a list of them): one flat list of numbers per row.
        if (t.lane === 'rows' && t.shape.length === 0)
          return i.args.forEach((a) => {
            const r = type(a);
            if (
              r.shape.length !== 1 ||
              !(r.lane === 'integer' || r.lane === 'real')
            )
              fail(`rows v${i.out}: a row of type ${typeToString(r)}`);
          });
        const element = elementType(t);
        if (t.lane === 'held') {
          const cell = heldCell(t)!;
          if (!same(t.shape, [i.args.length]))
            fail('wrong length for a list of recursive values');
          return i.args.forEach((v) => {
            if (!fitsHeldCell(cell, type(v), constant(v)))
              fail('unproven element of a recursive list');
          });
        }
        if (!same(t.shape.slice(0, 1), [i.args.length]))
          fail(`list v${i.out}: length ${JSON.stringify(t.shape[0])}`);
        return i.args.forEach((a) => sub(a, element, 'list'));
      }
      case 'if':
        sub(i.cond, scalarType('boolean'), 'if');
        for (const r of [i.then, i.else]) {
          if (r.params.length !== 0 || r.yields.length !== i.outs.length)
            fail(`if: ${r.yields.length} yields for ${i.outs.length} results`);
          // A result that is the length of another is the arm's yield there.
          const arm = (v: V) => r.yields[i.outs.indexOf(v)] ?? v;
          r.yields.forEach((y, j) =>
            sub(y, mapLengths(type(i.outs[j]), arm), 'if yield')
          );
        }
        return;
      case 'loop': {
        sub(i.lo, scalarType('integer'), 'loop');
        sub(i.hi, scalarType('integer'), 'loop');
        const { params, yields } = i.body;
        if (
          params.length !== i.init.length + 1 ||
          yields.length !== i.init.length
        )
          fail('loop: the parameters, initial values and yields disagree');
        if (i.outs.length !== i.init.length)
          fail('loop: one result per carried value');
        if (i.exit !== undefined && type(params[i.exit + 1]).lane !== 'boolean')
          fail('loop: an exit that is not a boolean carried value');
        sub(params[0], scalarType('integer'), 'loop index');
        // A carried list whose type names a carried length is read against
        // the initial value, the yield or the result there.
        const at = (vs: V[]) => (n: V) => {
          const k = params.indexOf(n);
          return k > 0 ? vs[k - 1] : n;
        };
        i.init.forEach((v, j) => {
          const t = type(params[j + 1]);
          sub(v, mapLengths(t, at(i.init)), 'loop init');
          sub(yields[j], mapLengths(t, at(yields)), 'loop yield');
          if (!equal(type(i.outs[j]), mapLengths(t, at(i.outs))))
            fail('loop: a result of another type than its carried value');
        });
        return;
      }
      case 'region': {
        const row = regionRow(i.op) ?? fail(`no region row ${i.op}`);
        // An `integrate` of the interval mode has a second region, its
        // closed form: no parameter, one real yield.
        const closed = i.op === 'integrate' ? i.regions[1] : undefined;
        if (
          (row.rest === undefined
            ? i.args.length !== row.args.length
            : i.args.length < row.args.length) ||
          i.regions.length !== (closed === undefined ? 1 : 2)
        )
          fail(`${i.op}: ${i.args.length} operands`);
        if (
          closed !== undefined &&
          (closed.params.length > 0 ||
            row.results(i.args, closed.yields.map(type), i.outs) === undefined)
        )
          fail(`${i.op}: its closed form`);
        i.args.forEach((a, k) =>
          sub(a, scalarType(row.args[k] ?? row.rest!), i.op)
        );
        const [r] = i.regions;
        if (r.params.length !== row.params.length)
          fail(`${i.op}: the parameters of its region`);
        r.params.forEach((v, k) =>
          sub(
            v,
            i.op === 'callable' && k === 1
              ? { lane: 'real', shape: [{ v: r.params[0] }] }
              : scalarType(row.params[k]),
            i.op
          )
        );
        const expected =
          row.results(i.args, r.yields.map(type), i.outs, r.yields) ??
          fail(`${i.op}: its yields`);
        if (expected.length !== i.outs.length) fail(`${i.op}: its yields`);
        i.outs.forEach((o, k) => {
          if (!equal(type(o), expected[k]))
            fail(`${i.op} v${o}: not ${typeToString(expected[k])}`);
        });
        return;
      }
      case 'call': {
        const f = fn(i.fn);
        if (i.args.length !== f.body.params.length)
          fail(`call ${i.fn}: ${i.args.length} arguments`);
        // A length parameter is the length of the argument after it.
        const lengths = new Map(
          f.body.params.map((q, k) => [q, f.lengthOf[k] ? i.args[k] : q])
        );
        i.args.forEach((a, k) =>
          sub(
            a,
            mapLengths(type(f.body.params[k]), (v) => lengths.get(v) ?? v),
            `call ${i.fn}`
          )
        );
        // A list result of a run-time length has its length before it,
        // which the type of the list names.
        const [r] = f.results;
        const n = lengthValues(r).length > 0 ? i.outs[0] : undefined;
        if (
          f.results.length !== 1 ||
          i.outs.length !== (n === undefined ? 1 : 2)
        )
          fail(`call ${i.fn}: ${i.outs.length} results`);
        if (n !== undefined) sub(n, scalarType('integer'), `call ${i.fn}`);
        const out = i.outs[i.outs.length - 1];
        if (
          !isSubType(
            mapLengths(r, () => n!),
            type(out),
            constant
          )
        )
          fail(`call ${i.fn}: its result`);
      }
    }
  };

  if (p.functions.filter((f) => f.name === p.entry).length !== 1)
    fail('no entry function');
  for (const f of p.functions) {
    if (f.paramNames.length !== f.body.params.length)
      fail(`${f.name}: parameter names`);
    region(f.body, new Set());
    if (f.body.yields.length !== f.results.length) fail(`${f.name}: results`);
    f.body.yields.forEach((y, k) => sub(y, f.results[k], `${f.name} result`));
  }
}
