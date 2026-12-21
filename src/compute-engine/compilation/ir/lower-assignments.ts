/** Writes to bindings and the representation of mutable list locals.
 *  The walk owns scope checks and staging writes to engine variables. */
import { isSubtype } from '../../../common/type/subtype.js';
import type { Type } from '../../../common/type/types.js';
import type { Expression } from '../../global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import {
  isStoredPlace,
  tuplePatternCellRoots,
} from '../../boxed-expression/tuple-pattern.js';
import {
  elementIndex,
  elementType,
  integerAsReal,
  isRecord,
  isSubLane,
  isSubType,
  looseRecord,
  sameFields,
  scalarType,
  typeToString,
  widensTo,
  type FieldType,
  type IRType,
  type Lane,
  type Length,
  type V,
} from './ir.js';
import {
  decline,
  LANE_MISMATCH,
  OUTSIDE_PROFILE,
  typeMismatch,
  WidenList,
  type Binding,
  Decline,
  type Fn,
  type Source,
  type Lowering,
  type LowerOptions,
} from './lower-context.js';
import { inputType } from './lower-functions.js';
import type { arrayLowering } from './lower-arrays.js';
import type { ColorLowering } from './lower-colors.js';
import type { recordLowering } from './lower-records.js';
import type { listLowering } from './lower-lists.js';

type EmptyListKind =
  | 'known'
  | 'strings'
  | 'fragments'
  | { width: number }
  | { names?: readonly string[]; lanes: ('integer' | 'real' | 'list')[] };

/** The literal suffix of a whole assignment such as xs = [...xs, x]. */
function appendedList(rhs: Expression, name: string): Fn | undefined {
  return isFunction(rhs, 'ListJoin') &&
    rhs.nops === 2 &&
    isSymbol(rhs.op1, name) &&
    isFunction(rhs.op2, 'List')
    ? rhs.op2
    : undefined;
}

/** A use of a list local written in place that it cannot have
 *  (`inPlace()`). */
type Misuse = 'write' | 'read' | undefined;
const worse = (a: Misuse, b: Misuse): Misuse =>
  a === 'write' || b === 'write' ? 'write' : (a ?? b);

type AssignmentContext = {
  options: LowerOptions;
  wide: ReadonlySet<Expression>;
  arrays: ReturnType<typeof arrayLowering>;
  colors: ColorLowering;
  lists: ReturnType<typeof listLowering>;
  lookup(name: string): { binding: Binding; outer: boolean } | undefined;
  writable(e: Fn, name: Expression): Binding;
  stageWrite(name: Expression, binding: Binding): void;
  writesList(x: Expression, name: string): boolean;
  knownElements: { has(v: V): boolean; get(v: V): readonly V[] | undefined };
  spanWalk(e: Fn, span: Fn, n: V): Source;
  accumulator(v: V): string | undefined;
  requireListed(e: Fn, v: V): void;
  isEmptyList(x: Expression): boolean;
  emptyKnown(x: Expression): V;
  emptyList(e: Expression, lane: Lane, element: (zero: V) => V): V;
  /** `integerSet()` of `lower.ts`: the value of a set of integers. */
  integerSet(x: Expression): V;
  tuple(e: Fn, elements: V[]): V;
  tupleValues(e: Fn, targets: Fn, v: V): V[];
  records: ReturnType<typeof recordLowering>;
  /** `place()` of `lower-objects.ts`: the numeric field of the target
   *  `Field(p, name)` of the store `e`, `p` evaluated. */
  fieldPlace(e: Fn, target: Expression): (x: V) => V;
};

export function assignmentLowering(cx: Lowering, context: AssignmentContext) {
  const {
    b,
    type,
    value,
    moved,
    scalar,
    wholeRows,
    rowsElements,
    tuples,
    constant,
    apply,
    list,
    branch,
    bigint,
    widen,
  } = cx;
  const {
    options,
    wide,
    arrays,
    colors,
    lists,
    records,
    lookup,
    writable,
    stageWrite,
    writesList,
    knownElements,
    isEmptyList,
    emptyKnown,
    emptyList,
    tuple,
  } = context;

  const local = (s: Expression, v: V, lane: Lane): V => {
    if (!widensTo(type(v).lane, lane))
      decline(
        s,
        `a value that is not ${lane}`,
        typeMismatch(
          lane,
          typeToString(type(v), tuples.get(v) ?? -1),
          type(v).lane === 'complex' && isSubLane(lane, 'real')
            ? LANE_MISMATCH
            : OUTSIDE_PROFILE
        )
      );
    return widen(v, lane);
  };

  /** The record `v` at the record type `t`, of the same nominal type and
   *  fields, where `t` holds a real at a field (at any depth) that is an
   *  integer in `v` (`looseRecord()` of a widened local, CE-1953): `v`
   *  itself when it is of a subtype of `t`, else the record of its fields,
   *  each at the type of its field in `t`. No code converts a field: on
   *  JavaScript, the one target of record locals, an integer is a number.
   *  `s` is the site of a decline. */
  const asRecordType = (s: Expression, v: V, t: FieldType): V => {
    if (isSubType(type(v), t, constant)) return v;
    const u = type(v);
    const mismatch = (): never => {
      const [expected, actual] = [
        typeToString(t as IRType, -1),
        typeToString(u, -1),
      ];
      return decline(
        s,
        `a value of type \`${actual}\` where a record of type \`${expected}\` is read`,
        typeMismatch(expected, actual)
      );
    };
    if (
      !isRecord(u) ||
      t.lane !== 'record' ||
      u.fields!.length !== t.fields?.length
    )
      mismatch();
    // An opaque field is copied as it is: its type is not its value's.
    const values = u.fields!.map((f, k) => {
      const x = records.copying(s, () => records.field(s, v, k));
      return f.opaque !== undefined || t.fields![k].opaque !== undefined
        ? x
        : asRecordType(s, x, t.fields![k]);
    });
    // An opaque field stays opaque (the read of a field whose value is
    // known is that value, of its own type).
    const fields = values.map((x, k): IRType | undefined => {
      const f = type(x);
      const opaque = u.fields![k].opaque;
      if (opaque !== undefined) return { ...f, opaque };
      return f.lane === 'integer' && t.fields![k].lane === 'real'
        ? { ...f, lane: 'real' }
        : undefined;
    });
    const out = records.make(
      s,
      values,
      { nominal: u.nominal, names: u.names },
      fields,
      u.head
    );
    if (!isSubType(type(out), t, constant)) mismatch();
    return out;
  };

  /** Both variants and scalar unions require a whole assignment. */
  const sumWrite = (e: Fn): never =>
    decline(
      e,
      'a write other than `=` of one name to a local declared with a union type or holding a variant'
    );

  // Check every scalar write before updating the binding, including
  // intermediate writes that a subsequent assignment overwrites. A write
  // that is not an integer to a local on its integer trial lowers the
  // program again with that local real, so a write that a real local does
  // not take either (a complex) declines with the cause of a real local.
  const writtenScalar = (e: Fn, v: V, binding: Binding): V => {
    try {
      return local(e, v, binding.lane!);
    } catch (error) {
      if (
        !(error instanceof Decline) ||
        binding.integerDeclaration === undefined ||
        type(v).lane === 'integer'
      )
        throw error;
      throw new WidenList(error, binding.integerDeclaration);
    }
  };

  /** Whole, cell and parallel row writes share the integer widening trial. */
  const writeRows = (e: Fn, binding: Binding, x: V) => {
    const rows = binding.rows!;
    const elements = rowsElements.get(x);
    if (type(x).lane !== 'rows' || elements === undefined)
      decline(
        e,
        `a value of type \`${typeToString(type(x), tuples.get(x) ?? -1)}\` written to a local that holds a list of lists of run-time length`
      );
    checkRowLane(e, rows, elements);
    binding.v = x;
  };

  const checkRowLane = (
    e: Fn,
    rows: NonNullable<Binding['rows']>,
    elements: Lane
  ) => {
    if (rows.lane === 'integer' && elements === 'real') {
      if (rows.declared)
        decline(e, 'a real row written to a declared table of integers');
      try {
        decline(
          e,
          'a list of lists of reals written to a local that holds one of integers'
        );
      } catch (d) {
        throw new WidenList(d as Decline, rows.declaration);
      }
    }
  };

  /** A private copy, including one independent numeric array per row.
   *  The input can contain the same row twice, or typed array views. */
  const copyRows = (v: V, lane: 'integer' | 'real'): V => {
    const out = b.op('copy.rows', [v], scalarType('rows'));
    cx.rowsParams.add(out);
    rowsElements.set(out, lane);
    cx.preserveRows(v, out);
    return out;
  };

  const storeCell = (
    e: Fn,
    binding: Binding,
    row: Expression,
    column: Expression,
    rhs: Expression
  ) => {
    const l = binding.v;
    const i = rowIndex(e, l, row);
    const n = b.op('rows.len', [l, i], scalarType('integer'));
    const j = scalar(column);
    const c = constant(j);
    if (c !== undefined && (c === 0 || !Number.isInteger(c)))
      decline(e, 'an invalid column of a matrix write');
    const k = slot(e, { v: n }, column, j);
    const x = scalar(rhs);
    if (!isSubLane(type(x).lane, 'real'))
      decline(rhs, 'a nonnumeric replacement for a matrix cell');
    checkRowLane(e, binding.rows!, type(x).lane);
    b.op('set.cell', [l, i, k, x], scalarType('real'));
  };

  const assign = (e: Fn, want: boolean): V | undefined => {
    const name = e.ops[0];
    if (isFunction(name, 'Tuple')) return parallelAssign(e, name, want);
    // An open type at boxing time leaves the cell target intact. A
    // list local owns a copy, while an array store updates the array.
    if (isFunction(name, 'At')) {
      if (isSymbol(name.op1)) {
        const list = lookup(name.op1.symbol);
        if (name.nops === 2 && list?.binding.role === 'list')
          return listWrite(e, list, name.op2, e.op2, false, want);
        // A rows binding can have unequal widths. Handle it before
        // arrays.store() tries to read its base as a rectangular matrix.
        if (
          sums &&
          list?.binding.rows &&
          (name.nops === 2 || name.nops === 3)
        ) {
          if (want) decline(e, 'the value of a matrix write');
          const binding = writable(e, name.op1);
          if (binding.rows?.owned)
            return void storeCell(e, binding, name.op2, name.ops[2], e.op2);
          const x = replaceRow(e, binding.v, name.op2, name.ops[2], e.op2);
          writeRows(e, binding, x);
          return undefined;
        }
      }
      const stored = arrays.store(e);
      if (stored !== undefined) return stored;
    }
    const owned = isSymbol(name) ? lookup(name.symbol) : undefined;
    if (owned?.binding.role === 'list') {
      // `Assign(L, ReplaceAt(L, i, v))`, the only write of `L` that
      // `inPlace()` admits besides `AddTo`.
      const r = e.ops[1];
      if (!isFunction(r, 'ReplaceAt') || r.nops !== 3 || !isSymbol(r.ops[0]))
        decline(e, 'a write to a list local other than `ReplaceAt`');
      return listWrite(e, owned, r.ops[1], r.ops[2], false, want);
    }
    const binding = writable(e, name);
    if (binding.integerSet === true) {
      // A local that holds a set of integers (`integerSet()` of
      // `lower.ts`): another such set. Its value would leave the reads
      // that `integerSetUses()` admits.
      if (want) decline(e, 'the value of a write to a set local');
      binding.v = fitWhole(
        e,
        context.integerSet(e.ops[1]),
        binding.whole!,
        'integer'
      );
      return undefined;
    }
    if (binding.grid !== undefined) {
      // A list of lists of a variable of the engine (CE-1721), written by a
      // statement of the body (`assignedNames()`): a list of rank 2 of
      // numbers of its lane, which the entry returns.
      const x = value(e.ops[1]);
      const t = x === undefined ? undefined : type(x);
      if (
        t === undefined ||
        t.shape.length !== 2 ||
        tuples.has(x!) ||
        !isSubLane(t.lane, binding.grid)
      ) {
        const actual =
          t === undefined ? 'nothing' : typeToString(t, tuples.get(x!) ?? -1);
        decline(
          e,
          `a value of type \`${actual}\` written to a list of lists of ${binding.grid} elements`,
          typeMismatch(`list<list<${binding.grid}>>`, actual, OUTSIDE_PROFILE)
        );
      }
      binding.v = x!;
      return binding.v;
    }
    if (binding.known) {
      // A list local whose elements are known when the code is emitted
      // (CE-1925): another such list, of any length and elements.
      const r = e.ops[1];
      const x = isEmptyList(r) ? emptyKnown(r) : value(r);
      if (x === undefined || !knownElements.has(x))
        decline(
          e,
          'a write of a list whose elements are not known when the code is emitted to a local that holds such a list'
        );
      binding.v = x;
      binding.lane = type(x).lane;
      return x;
    }
    if (binding.whole !== undefined) {
      if (want && binding.fragments)
        decline(e, 'the value of a character list assignment');
      // A list local written whole (`wholeLocal()`).
      const r = e.ops[1];
      // A heterogeneous list can have the same positional record as a
      // tuple. Require a tuple literal at every append to this local.
      if (
        binding.whole.element?.lane === 'record' &&
        !binding.whole.element.names
      ) {
        const suffix = isSymbol(name)
          ? appendedList(r, name.symbol)
          : undefined;
        if (suffix?.nops !== 1 || !isFunction(suffix.op1, 'Tuple'))
          decline(e, 'a write other than a tuple append to a list of pairs');
      }
      const x = isEmptyList(r) ? undefined : value(r);
      if (x === undefined && !isEmptyList(r)) decline(e, 'a write of no value');
      // Characters share the string lane but sort by a different order.
      // A string list can grow by joining strings to it.
      if (
        binding.lane === 'string' &&
        !(
          isFunction(r, 'ListJoin') &&
          isSymbol(name) &&
          r.ops.every(
            (part) =>
              isSymbol(part, name.symbol) ||
              isSubtype(
                part.type.type,
                binding.fragments ? 'list<string | character>' : 'list<string>'
              )
          )
        )
      )
        decline(e, 'a replacement of a string list other than a string join');
      binding.v = fitWhole(e, x, binding.whole, binding.lane!);
      return binding.v;
    }
    if (binding.rows !== undefined) {
      // A local that holds a list of lists of run-time length (CE-1736):
      // the value is another such list. A list of reals written to one of
      // integers widens it, as the interpreter does: the lowering again
      // puts the local on the real lane from its declaration (`WidenList`).
      const r = e.op2;
      if (binding.rows.owned) {
        if (!isFunction(r, 'ReplaceAt') || r.nops !== 4)
          decline(e, 'a whole replacement of a private matrix');
        storeCell(e, binding, r.op2, r.ops[2], r.ops[3]);
        return want ? copyRows(binding.v, binding.rows.lane) : undefined;
      }
      const raw = wholeRows(e.ops[1]);
      const x = lists.matrixRows(e, raw) ?? raw;
      writeRows(e, binding, x);
      // The value of the write is read whole only where it is admitted
      // (`wholeOnly()`): a statement gives none.
      return want ? x : undefined;
    }
    // A record local written whole (CE-1919): a record of a subtype of the
    // type that a loop carries, of the same nominal type and fields.
    if (binding.record !== undefined) {
      const x = value(e.ops[1]);
      // A string field of another value, or a real where the local holds an
      // integer (CE-1953): the lowering again drops the constants of the
      // local's string fields and puts its integer fields on the real lane
      // from its declaration (`looseRecord()`).
      if (
        x !== undefined &&
        binding.recordDeclaration !== undefined &&
        !wide.has(binding.recordDeclaration) &&
        !isSubType(type(x), binding.record, constant) &&
        isSubType(
          integerAsReal(type(x)),
          looseRecord(binding.record, true) as FieldType,
          constant
        )
      )
        try {
          decline(
            e,
            'a record of another string field, or of a real field where the local holds an integer, written to a local that holds a record'
          );
        } catch (d) {
          throw new WidenList(d as Decline, binding.recordDeclaration);
        }
      if (
        x === undefined ||
        (!isSubType(type(x), binding.record, constant) &&
          !isSubType(integerAsReal(type(x)), binding.record, constant))
      ) {
        const expected = typeToString(binding.record as IRType, -1);
        const actual = x === undefined ? 'nothing' : typeToString(type(x), -1);
        decline(
          e,
          `a value of type \`${actual}\` written to a local that holds a record of type \`${expected}\``,
          typeMismatch(expected, actual)
        );
      }
      // An integer field where the widened local holds a real (CE-1953).
      const y = asRecordType(e, x, binding.record);
      binding.v = y;
      return y;
    }
    // A local that holds an array: another array of the same cells.
    if (binding.lane === 'array') {
      const x = value(e.ops[1])!;
      if (!sameFields(type(x), type(binding.v)))
        decline(
          e,
          `a value of type \`${typeToString(type(x))}\` written to a local that holds an \`${typeToString(type(binding.v))}\``,
          typeMismatch(
            typeToString(type(binding.v), tuples.get(binding.v) ?? -1),
            typeToString(type(x), tuples.get(x) ?? -1)
          )
        );
      binding.v = x;
      stageWrite(name, binding);
      return x;
    }
    // The rows of `Chunk` or `Partition` are the result only.
    if (binding.lane === 'rows')
      decline(
        e,
        `a write of ${isSymbol(name) ? `\`${name.symbol}\`` : 'a local'}, a local that holds the rows of a \`Chunk\` or a \`Partition\``
      );
    // A colour local: a colour of any space, in OKLCh when the local is
    // (`wide`), marked `mixed` when the local is (`marked`).
    if (binding.color !== undefined) {
      const x = scalar(e.ops[1]);
      if (type(x).lane !== 'color' || type(x).shape.length > 0)
        decline(
          e,
          `a value of type \`${typeToString(type(x))}\` written to a local that holds a colour`,
          typeMismatch('color', typeToString(type(x), tuples.get(x) ?? -1))
        );
      binding.v = binding.color.wide
        ? colors.mixed(e, x)
        : binding.color.marked
          ? colors.marked(e, x)
          : x;
      stageWrite(name, binding);
      return binding.v;
    }
    // Each replacement must fit the binding, even when the current value
    // is a narrower set of constructors or scalar alternatives.
    if (binding.sum !== undefined) {
      const x = value(moved(e.ops[1]));
      if (x === undefined || !isSubType(type(x), binding.sum)) {
        if (binding.sum.variant && x !== undefined && type(x).mayMiss)
          decline(e, 'a possibly missing value written to a variant local');
        const expected =
          binding.sum.variant?.tags.length === 1
            ? binding.sum.variant.tags[0]
            : typeToString(binding.sum, -1);
        const actual =
          x === undefined
            ? 'nothing'
            : typeToString(type(x), tuples.get(x) ?? -1);
        decline(
          e,
          `a value of type \`${actual}\` written to a local of type \`${expected}\``,
          typeMismatch(expected, actual)
        );
      }
      binding.v = x;
      // The value of the write can be a sum: a statement gives none.
      return want ? x : undefined;
    }
    const v = writtenScalar(e, scalar(e.ops[1]), binding);
    binding.v = v;
    stageWrite(name, binding);
    return v;
  };

  /** `Assign(Tuple(a_1, …, a_n), Tuple(e_1, …, e_n))`, run as the
   *  interpreter runs it (CE-3140): the place of every `a_i` from left to
   *  right (the list or the array and the index of a cell, the object of a
   *  field), then every `e_i`, then the writes from left to right. */
  const parallelAssign = (e: Fn, targets: Fn, want: boolean): undefined => {
    const values = e.ops[1];
    const seen = targets.ops.flatMap((x) => (isSymbol(x) ? [x.symbol] : []));
    if (new Set(seen).size !== seen.length)
      decline(e, 'a parallel assignment that writes a name twice');
    if (!isFunction(values, 'Tuple')) {
      if (!options.javascript || bigint || cx.interval || want)
        decline(e, 'a computed tuple in a parallel assignment');
      // Evaluate the right side once. Keep the old bindings until every
      // component has been checked, as for the literal tuple below.
      const bindings = targets.ops.map((x) => {
        if (!isSymbol(x) || x.symbol === '_')
          decline(e, 'a computed tuple assigned outside scalar locals');
        const binding = writable(e, x);
        if (
          binding.role !== 'local' ||
          type(binding.v).shape.length ||
          (binding.lane !== 'integer' && binding.lane !== 'real')
        )
          decline(e, 'a computed tuple assigned outside numeric locals');
        return binding;
      });
      const v = value(values);
      if (v === undefined) decline(e, 'a parallel assignment without a value');
      const parts = context.tupleValues(e, targets, v).map((x, k) => {
        if (type(x).shape.length)
          decline(e, 'a list component in a parallel assignment');
        return writtenScalar(e, x, bindings[k]);
      });
      bindings.forEach((binding, k) => {
        binding.v = parts[k];
        stageWrite(targets.ops[k], binding);
      });
      return undefined;
    }
    if (values.nops !== targets.nops)
      decline(
        e,
        'a parallel assignment whose value is not a `Tuple` of the same length'
      );
    const places = targets.ops.map((x) =>
      isStoredPlace(x) ? cellPlace(e, x, values) : namePlace(e, x)
    );
    // In a swap both indices have already passed the write bounds
    // check. Read each row at its checked slot, before either write.
    const swap =
      places.length === 2 &&
      places.every((p, k) => {
        const q = places[1 - k];
        const lhs = targets.ops[1 - k];
        const rhs = values.ops[k];
        return (
          'binding' in p &&
          'binding' in q &&
          p.binding === q.binding &&
          isFunction(lhs, 'At') &&
          (isSymbol(lhs.op2) || isNumber(lhs.op2)) &&
          isFunction(rhs, 'At') &&
          cx.isLibrary(rhs) &&
          rhs.isSame(lhs)
        );
      });
    const vs = values.ops.map((x, k) => {
      const q = places[1 - k];
      return swap && 'binding' in q
        ? lists.listSource(q.binding.v).at(q.index)
        : places[k].read(x);
    });
    for (let k = 0; k < places.length; k++) {
      const place = places[k];
      if ('write' in place) {
        place.write(vs[k]);
        continue;
      }
      // A row exchange copies the matrix once. Gather adjacent writes
      // to this binding only after every right-hand side has been read.
      const { binding, index } = place;
      const updates = [{ index, row: vs[k] }];
      const next = places[k + 1];
      if (next && 'binding' in next && next.binding === binding) {
        k++;
        updates.push({ index: next.index, row: vs[k] });
      }
      writeRows(e, binding, withRows(e, binding.v, updates, swap));
    }
    if (want) decline(e, 'the value of a parallel assignment');
    return undefined;
  };

  /** A target of a parallel assignment, whose place is evaluated: the
   *  lowering of the value written to it, and the write of that value. */
  type Place = { read: (x: Expression) => V } & (
    { write: (v: V) => void } | { binding: Binding; index: V }
  );

  /** The target `x` of the parallel assignment `e`, a local. */
  const namePlace = (e: Fn, x: Expression): Place => {
    const binding = writable(e, x);
    const name = isSymbol(x) ? `\`${x.symbol}\`` : 'a local';
    // Only assign() checks the literal appended to a list of pairs.
    // writeRows() checks the lane of a list of lists of run-time length.
    if (binding.whole?.element)
      decline(
        e,
        binding.whole.element.variant
          ? 'a parallel write to a list of variants'
          : 'a parallel write to a list of records'
      );
    if (binding.record !== undefined)
      decline(e, `a parallel write of ${name}, a local that holds a record`);
    if (binding.lane === 'rows')
      decline(
        e,
        `a parallel write of ${name}, a local that holds a list of lists of run-time length`
      );
    if (binding.sum !== undefined) sumWrite(e);
    return {
      read: (r) => {
        if (binding.whole && binding.lane === 'string')
          decline(e, 'a parallel write to a string list');
        if (!binding.whole) return writtenScalar(e, scalar(r), binding);
        // Snapshot a list name before any target changes. A computed
        // replacement (notably a polynomial remainder) still declines.
        if (!isSymbol(r))
          decline(e, 'a computed list in a parallel assignment');
        return fitWhole(e, value(r), binding.whole, binding.lane!);
      },
      write: (v) => {
        binding.v = v;
        stageWrite(x, binding);
      },
    };
  };

  /** The target `x` of the parallel assignment `e` of the values `values`,
   *  a cell or a field (`isStoredPlace()`): an element of a list local
   *  written in place, a matrix row, an array cell or a numeric field,
   *  the targets that the single store `x = v` writes. Another one
   *  declines. */
  const cellPlace = (e: Fn, x: Expression, values: Fn): Place => {
    if (isFunction(x, 'At') && x.nops === 2 && isSymbol(x.op1)) {
      const owned = lookup(x.op1.symbol);
      if (sums && owned?.binding.rows) {
        const binding = writable(e, x.op1);
        const name = x.op1.symbol;
        if (writesList(values, name) || writesList(e.op1, name))
          decline(
            e,
            'a parallel row replacement whose operands write its target'
          );
        return {
          binding,
          index: rowIndex(e, binding.v, x.op2),
          read: numericRow,
        };
      }
      if (owned?.binding.role === 'list') {
        const name = x.op1.symbol;
        if (owned.outer)
          decline(e, 'a write in a loop to a local declared outside it');
        // As in `listWrite()`: a write of the list in a value would be lost.
        if (values.ops.some((r) => writesList(r, name)))
          decline(
            e,
            `a parallel assignment to an element of \`${name}\` whose value writes it`
          );
        const index = x.op2;
        const i =
          isFunction(index, '_IndexSpan') || isFunction(index, 'Function')
            ? undefined
            : value(index);
        if (i === undefined || type(i).shape.length > 0)
          decline(e, 'a parallel write to a selection of a list local');
        const l = owned.binding.v;
        const k = slot(e, type(l).shape[0], index, i);
        return {
          read: (r) => scalar(r),
          write: (v) => store(e, l, k, () => v, false),
        };
      }
    }
    if (isFunction(x, 'At')) {
      const put = arrays.place(e, x);
      if (put !== undefined)
        return { read: (r) => value(r)!, write: (v) => void put(v) };
    }
    if (isFunction(x, 'Field')) {
      const put = context.fieldPlace(e, x);
      return { read: (r) => value(r)!, write: (v) => void put(v) };
    }
    return decline(
      e,
      'a parallel write to a place other than a local, an element of a list local written in place, a cell of an array or a numeric field of an object'
    );
  };

  /** `AddTo(s, e)` of a local `s` is `Assign(s, Add(s, e))`; `AddTo(At(L,
   *  i), e)` of a list local written in place adds `e` to its element `i`,
   *  `i` evaluated once, before `e`. */
  const addTo = (e: Fn, want: boolean): V | undefined => {
    if (e.nops !== 2) decline(e, `AddTo with ${e.nops} operands`);
    const [target, increment] = e.ops;
    if (isFunction(target, 'At')) {
      const owned = isSymbol(target.ops[0])
        ? lookup(target.ops[0].symbol)
        : undefined;
      // A cell of an array (`lower-arrays.ts`).
      if (
        owned?.binding.whole === undefined &&
        owned?.binding.role !== 'list'
      ) {
        const stored = arrays.addTo(e);
        if (stored !== undefined) return stored;
      }
      // A list local written whole (a list variable of the engine that the
      // function assigns, CE-1662): `Assign(L, ReplaceAt(L, i, L[i] + v))`,
      // `i` evaluated once, before `v`, as the interpreter does. A write
      // of `L` in `v` would be lost: it declines.
      if (owned?.binding.whole !== undefined && target.nops === 2) {
        const name = (target.ops[0] as Expression & { symbol: string }).symbol;
        if (writesList(increment, name))
          decline(
            e,
            `\`AddTo\` of an element of \`${name}\` whose value writes it`
          );
        const binding = writable(e, target.ops[0]);
        const v = replaced(e, binding.v, target.ops[1], (old) =>
          apply(e, 'Add', [old(), scalar(increment)])
        );
        binding.v = fitWhole(e, v, binding.whole!, binding.lane!);
        return binding.v;
      }
      if (owned?.binding.role !== 'list' || target.nops !== 2)
        decline(
          e,
          '`AddTo` of an element of a list that is not a list local written in place'
        );
      return listWrite(e, owned, target.ops[1], increment, true, want);
    }
    const binding = writable(e, target);
    if (binding.sum !== undefined) sumWrite(e);
    const before = binding.v;
    const v = writtenScalar(
      e,
      apply(e, 'Add', [before, scalar(increment)]),
      binding
    );
    binding.v = v;
    stageWrite(target, binding);
    return v;
  };

  /** The array of each list local of integer elements whose lane comes from
   *  its value, and its declaration (`listLocal()`). */
  const widenable = new Map<V, Expression>();

  const sums = !!options.javascript && !bigint && !cx.interval;

  /** `ReplaceAt(L, i, v)` copies the list of numbers or booleans, replacing
   *  element `i` (from 1, from the end when negative) with `v`. A real `v`
   *  widens an integer list to reals. JavaScript outside bigint and interval
   *  modes also copies lists of numeric tuples for a replacement tuple
   *  of the same width. It accepts sum elements and can introduce a sum
   *  by replacing one element with a numeric list literal. See `assign()`
   *  for writes to list locals. The interpreter leaves an index that is 0
   *  or out of range unevaluated and gives an error for one that is not an
   *  integer: a constant index declines, one known at run time throws
   *  (`wix`, JavaScript only). */
  const replaceAt = (e: Fn): V => {
    if (sums && e.nops === 4)
      return replaceRow(e, wholeRows(e.op1), e.ops[1], e.ops[2], e.ops[3]);
    if (e.nops !== 3) decline(e, '`ReplaceAt` with an index for each level');
    const l = sums ? wholeRows(moved(e.op1)) : value(e.op1)!;
    if (
      sums &&
      (type(l).lane === 'rows' ||
        (type(l).shape.length === 2 && !tuples.has(l)))
    )
      return replaceRow(e, l, e.op2, undefined, e.ops[2]);
    return replaced(e, l, e.ops[1], () =>
      sums ? value(moved(e.ops[2]))! : scalar(e.ops[2])
    );
  };

  /** Check each index against the length it selects. Build the replacement
   *  row once, whether supplied whole or computed by a cell update. */
  const replaceRow = (
    e: Fn,
    l: V,
    row: Expression,
    column: Expression | undefined,
    rhs: Expression
  ): V => {
    const t = type(l);
    if (
      t.lane === 'rows'
        ? !rowsElements.has(l)
        : t.shape.length !== 2 || tuples.has(l) || !isSubLane(t.lane, 'real')
    )
      decline(e, 'a cell write outside a numeric matrix');
    const i = rowIndex(e, l, row);
    const updated =
      column === undefined
        ? numericRow(rhs)
        : replaced(e, lists.listSource(l).at(i), column, () => {
            const x = scalar(rhs);
            if (!isSubLane(type(x).lane, 'real'))
              decline(rhs, 'a nonnumeric replacement for a matrix cell');
            return x;
          });
    return withRows(e, l, [{ index: i, row: updated }], column !== undefined);
  };

  // Copy an input row too. It can be the caller's array or a view.
  const numericRow = (x: Expression): V => {
    const v = value(x);
    if (
      v === undefined ||
      type(v).shape.length !== 1 ||
      tuples.has(v) ||
      !isSubLane(type(v).lane, 'real')
    )
      decline(x, 'a replacement row that is not a flat numeric list');
    const cells = lists.listSource(v);
    return lists.built(x, cells.length, cells.at);
  };

  const rowIndex = (e: Fn, l: V, row: Expression): V => {
    const t = type(l);
    const index = scalar(row);
    const c = constant(index);
    if (c !== undefined && (c === 0 || !Number.isInteger(c)))
      decline(
        e,
        `the index ${c} of a matrix row (the interpreter gives no list)`
      );
    const n = t.shape[0] ?? { v: lists.listSource(l).length };
    return slot(e, n, row, index);
  };

  const withRows = (
    e: Fn,
    l: V,
    updates: { index: V; row: V }[],
    preserves: boolean
  ): V => {
    const t = type(l);
    const source = lists.listSource(l);
    // The last write to a repeated position wins. Read the old row
    // only when no target selects it.
    const select = (k: V, j: number): V => {
      if (j < 0) {
        const x = source.at(k);
        if (t.lane === 'rows') return x;
        const cells = lists.listSource(x);
        return lists.built(e, cells.length, cells.at);
      }
      return branch(
        e,
        apply(e, 'Equal', [k, updates[j].index]),
        () => updates[j].row,
        () => select(k, j - 1),
        true
      )!;
    };
    const result = lists.over(
      e,
      { length: source.length, at: (k) => k },
      '',
      (k) => select(k, updates.length - 1),
      false,
      e
    );
    // Unrolling can turn a rows build into a fixed-size matrix.
    const out =
      t.lane === 'rows' && type(result).shape.length === 2
        ? cx.rowsOfMatrix(result)
        : result;
    if (preserves && t.lane === 'rows') cx.preserveRows(l, out);
    return out;
  };

  /** Whether `x` is a list of no element, whatever builds it: the array
   *  `[]`, as the interpreter's `List()` (the replacement `List()` of
   *  `ReplaceAt` is a build of no element, not a `list`). */
  const hasNoElements = (x: V): boolean => {
    const [n] = type(x).shape;
    return (
      type(x).shape.length === 1 &&
      n !== undefined &&
      (typeof n === 'number' ? n : constant(n.v)) === 0
    );
  };

  /** The list `l` with its element at the index `index` replaced by the
   *  value `make(old)`, where `old()` reads the element that it replaces
   *  (`replaceAt()`; `AddTo(At(L, i), v)` of a list local written whole,
   *  `addTo()`). The index is evaluated once, before the value. */
  const replaced = (
    e: Fn,
    l: V,
    index: Expression,
    make: (old: () => V) => V
  ): V => {
    const t = type(l);
    const points =
      sums &&
      e.operator === 'ReplaceAt' &&
      tuples.get(l) === 1 &&
      t.shape.length === 2 &&
      typeof t.shape[1] === 'number' &&
      isSubLane(t.lane, 'real');
    if (
      !points &&
      (t.shape.length !== 1 ||
        tuples.has(l) ||
        !(
          isSubLane(t.lane, 'real') ||
          t.lane === 'boolean' ||
          t.lane === 'sum'
        ))
    )
      decline(
        e,
        '`ReplaceAt` of a value that is not a list of reals, integers or booleans' +
          (sums ? ', numeric tuples or sums' : '')
      );
    const i = scalar(index);
    if (!isSubLane(type(i).lane, 'real'))
      decline(index, 'an index that is not a number');
    const n = t.shape[0];
    const c = constant(i);
    const source = lists.listSource(l);
    // The value, after the index is checked: a constant index of a list of
    // a stated length is the position `at`.
    const element = (k: V): V => {
      const x = make(() => source.at(k));
      if (points) {
        const u = type(x);
        if (
          tuples.get(x) !== 0 ||
          u.shape.length !== 1 ||
          u.shape[0] !== t.shape[1] ||
          !isSubLane(u.lane, 'real')
        )
          decline(
            e,
            'a replacement that is not a numeric tuple of the same length'
          );
        return x;
      }
      if (
        type(x).shape.length > 0 ||
        type(x).lane === 'sum' ||
        t.lane === 'sum'
      ) {
        if (
          e.operator !== 'ReplaceAt' ||
          tuples.has(x) ||
          (type(x).shape.length > 0 &&
            b.producers.get(x)?.k !== 'list' &&
            !hasNoElements(x))
        )
          decline(e, 'a replacement of unknown representation');
        return x;
      }
      if ((type(x).lane === 'boolean') !== (t.lane === 'boolean'))
        decline(
          e,
          `\`ReplaceAt\` of a ${type(x).lane} value in a list of ${t.lane} elements`
        );
      if (!isSubLane(type(x).lane, 'real') && type(x).lane !== 'boolean')
        decline(e, `ReplaceAt of a ${type(x).lane} value`);
      return x;
    };
    let k: V;
    // A constant index 0 or not an integer: the interpreter leaves the form
    // unevaluated or gives an error, whatever the length.
    if (c !== undefined && (c === 0 || !Number.isInteger(c)))
      decline(
        e,
        `the index ${c} of \`ReplaceAt\` (the interpreter gives no list)`
      );
    if (c !== undefined && typeof n === 'number') {
      const at = elementIndex(n, c);
      if (at === undefined)
        decline(
          e,
          `the index ${c} of \`ReplaceAt\` of a list of ${n} elements (the interpreter leaves it unevaluated)`
        );
      k = b.constant(at, 'integer');
      // A target with no run-time lengths (GLSL) builds no list: the list
      // of the elements.
      if (options.runtimeLengths === false) {
        const x = element(k);
        return list(
          e,
          Array.from({ length: n }, (_, j) =>
            j === at ? x : source.at(b.constant(j, 'integer'))
          )
        );
      }
    } else {
      if (!options.javascript)
        decline(
          e,
          c !== undefined
            ? '`ReplaceAt` at a constant index of a list of a length known at run time (JavaScript only)'
            : '`ReplaceAt` at an index known at run time (JavaScript only)'
        );
      k = b.op(
        'wix',
        [typeof n === 'number' ? b.constant(n, 'integer') : n.v, i],
        scalarType('integer')
      );
    }
    const x = element(k);
    return lists.built(e, source.length, (j) =>
      branch(
        e,
        apply(e, 'Equal', [j, k]),
        () => x,
        () => source.at(j),
        true,
        e.operator === 'ReplaceAt' && sums
      )!
    );
  };

  /** A copy of the array `v` on the lane `lane` (effectful: it keeps its
   *  place among the writes of `v`). */
  const listCopy = (v: V, lane: Lane): V =>
    b.op(
      lane === 'integer'
        ? 'copy.int'
        : lane === 'boolean'
          ? 'copy.bool'
          : 'copy',
      [v],
      { lane, shape: type(v).shape }
    );

  // A copy in the IR can represent a lazy collection in the interpreter.
  // Scalar writes can update one, but selection writes need a materialized
  // list. Keep the original value for that check.
  const initialLists = new Map<V, V>();

  // Select and validate every position before changing the owned list.
  // Masks and predicates generate distinct zero-based positions directly.
  // A span has already resolved negative endpoints, so an underflow is
  // zero (invalid), never a second index from the end.
  const positions = (e: Fn, l: V, index: Expression, i?: V): Source => {
    const base = lists.listSource(l);
    const n = base.length;
    const int = (x: number) => b.constant(x, 'integer');
    if (
      isFunction(index, '_IndexSpan') &&
      index.nops === 3 &&
      cx.isLibrary(index)
    ) {
      const walk = context.spanWalk(e, index, n);
      return lists.listSource(
        lists.built(e, walk.length, (k) =>
          b.op('wix', [n, walk.at(k)], scalarType('integer'))
        )
      );
    }
    if (i === undefined && !isFunction(index, '_IndexSpan')) {
      const snapshot = lists.listSource(listCopy(l, type(l).lane));
      return lists.listSource(lists.where(e, snapshot, index));
    }
    if (i === undefined || tuples.has(i) || type(i).shape.length !== 1)
      decline(index, 'expected a flat selection');
    const indices = lists.listSource(i);
    if (type(i).lane === 'boolean') {
      const length = lists.shortest(e, [base, indices]);
      return lists.listSource(
        lists.over(e, { length, at: (k) => k }, '', indices.at, true, e)
      );
    }
    if (!isSubLane(type(i).lane, 'real'))
      decline(index, 'expected numeric positions or a boolean mask');
    const size = constant(n);
    const fixed = knownElements.get(i)?.map(constant);
    if (size !== undefined && fixed?.every((x) => x !== undefined)) {
      const keys = fixed.map(
        (x) =>
          elementIndex(size, x) ??
          decline(index, 'out-of-range selection position')
      );
      if (new Set(keys).size !== keys.length)
        decline(index, 'duplicate selection position');
      if (keys.length > 0) return lists.listSource(list(e, keys.map(int)));
    }
    return lists.listSource(
      b.op('wixs', [n, i], {
        lane: 'integer',
        shape: type(i).shape,
      })
    );
  };

  const listWrite = (
    e: Fn,
    owned: { binding: Binding; outer: boolean },
    index: Expression,
    rhs: Expression,
    add: boolean,
    want: boolean
  ): undefined => {
    if (want) decline(e, 'the value of a write to a list local');
    if (owned.outer)
      decline(e, 'a write in a loop to a local declared outside it');
    const l = owned.binding.v;
    const t = type(l);
    const predicate =
      isFunction(index, 'Function') ||
      (isSymbol(index) &&
        !lookup(index.symbol) &&
        !options.vars?.includes(index.symbol) &&
        index.type.matches('function'));
    const i =
      isFunction(index, '_IndexSpan') || predicate ? undefined : value(index)!;
    if (i === undefined || type(i).shape.length) {
      if (!lists.agreements || !isSubLane(t.lane, 'real'))
        decline(
          e,
          'selection writes require a numeric list local on JavaScript'
        );
      context.requireListed(e, initialLists.get(l)!);
      const name = context.accumulator(l);
      if (name && (predicate || mentions(index, name) || mentions(rhs, name)))
        decline(
          e,
          'a selection reads its parallel accumulator (parallel-accumulator-read)'
        );
      const keys = positions(e, l, index, i);
      // Reading a mutable local takes a snapshot. Lower the entire right
      // side once, before the first get/add/set of the commit loop.
      const x = value(rhs)!;
      if (
        tuples.has(x) ||
        type(x).shape.length > 1 ||
        !isSubLane(type(x).lane, 'real')
      )
        decline(rhs, 'expected a number or a flat numeric replacement');
      const values = type(x).shape.length ? lists.listSource(x) : undefined;
      const length = values
        ? lists.broadcastLength(e, [keys, values])
        : keys.length;
      const k = b.newValue(scalarType('integer'));
      const hi = lists.int(e, 'Subtract', length, b.constant(1, 'integer'));
      const body = b.region([k], () => {
        store(e, l, keys.at(k), () => (values ? values.at(k) : x), add);
        return [];
      });
      b.emit({
        k: 'loop',
        lo: b.constant(0, 'integer'),
        hi,
        init: [],
        outs: [],
        body,
      });
      return undefined;
    }
    store(e, l, slot(e, type(l).shape[0], index, i), () => scalar(rhs), add);
    return undefined;
  };

  /** The position (from 0) in a list of length `n` of the scalar index `i`,
   *  the value of `index`, for the write `e`: a constant index of a list of
   *  a stated length is checked when the code is emitted, another one when
   *  it runs (`wix`). */
  const slot = (e: Fn, n: Length, index: Expression, i: V): V => {
    if (!isSubLane(type(i).lane, 'real'))
      decline(index, 'an index that is not a number');
    const c = constant(i);
    if (c !== undefined && typeof n === 'number') {
      const at = elementIndex(n, c);
      if (at === undefined)
        decline(
          e,
          `the index ${c} of a write to a list of ${n} elements (the interpreter gives an error)`
        );
      return b.constant(at, 'integer');
    }
    return b.op(
      'wix',
      [typeof n === 'number' ? b.constant(n, 'integer') : n.v, i],
      scalarType('integer')
    );
  };

  const store = (e: Fn, l: V, k: V, read: () => V, add: boolean) => {
    const t = type(l);
    const element = elementType(t);
    const x = add
      ? apply(e, 'Add', [b.op('get', [l, k], element), read()])
      : read();
    if (type(x).shape.length > 0 || !isSubLane(type(x).lane, t.lane)) {
      const mismatch = () =>
        decline(
          e,
          `a ${type(x).lane} value written to a list of ${t.lane} elements (the interpreter changes the type of the list)`,
          typeMismatch(
            typeToString(element, -1),
            typeToString(type(x), tuples.get(x) ?? -1),
            type(x).shape.length === 0 ? LANE_MISMATCH : OUTSIDE_PROFILE
          )
        );
      // A real written to a list of integers of no declared type: the
      // interpreter widens the list to reals, and the lowering again puts
      // the local on the real lane from its declaration (`WidenList`).
      const s = widenable.get(l);
      if (
        s !== undefined &&
        type(x).shape.length === 0 &&
        type(x).lane === 'real'
      )
        try {
          mismatch();
        } catch (d) {
          throw new WidenList(d as Decline, s);
        }
      mismatch();
    }
    b.op(t.lane === 'boolean' ? 'set.bool' : 'set', [l, k, x], element);
  };

  /** The binding of the list local `name` of the value `v`, which the
   *  statements of its scope (`scope`, in its block after the declaration)
   *  write in place: a copy of `v` that the local owns, of the lane that
   *  its declared type (`typeName`, `listType`) or `v` gives. JavaScript
   *  only. */
  const listLocal = (
    s: Fn,
    scope: readonly Expression[],
    name: string,
    v: V,
    [typeName, listType]: [string, ReturnType<typeof inputType>]
  ): Binding => {
    const misuse = scope.reduce<Misuse>(
      (m, x) => worse(m, inPlace(x, name)),
      undefined
    );
    if (misuse === 'write')
      decline(
        s,
        'a write to a constant (the interpreter refuses it) or to a list local other than `ReplaceAt` or `AddTo` of an element'
      );
    if (!options.javascript)
      decline(s, 'a list local that its block writes (JavaScript only)');
    const t = type(v);
    if (
      t.shape.length !== 1 ||
      tuples.has(v) ||
      !(isSubLane(t.lane, 'real') || t.lane === 'boolean')
    )
      decline(
        s,
        'a list local written in place that is not a list of reals, integers or booleans'
      );
    let lane = t.lane;
    if (listType !== undefined) {
      const [m, n] = [listType.shape[0], t.shape[0]];
      if (
        listType.shape.length !== 1 ||
        !['real', 'integer', 'boolean'].includes(listType.lane) ||
        !isSubLane(t.lane, listType.lane) ||
        (typeof m === 'number' && typeof n === 'number' && m !== n)
      )
        decline(
          s,
          `a value of type \`${typeToString(t, -1)}\` for a list local of type \`${typeName}\``
        );
      lane = listType.lane;
    } else if (lane === 'integer' && typeName === 'unknown' && wide.has(s))
      lane = 'real';
    if (misuse === 'read')
      decline(
        s,
        `the list local \`${name}\`, written in place, read in a function literal (a capture)`
      );
    const copy = listCopy(v, lane);
    initialLists.set(copy, v);
    if (listType === undefined && typeName === 'unknown' && lane === 'integer')
      widenable.set(copy, s);
    return { v: copy, lane, role: 'list' };
  };

  /** The worst use of the list local `name` in `x` (a `write` is worse than
   *  a `read`), or `undefined` when each write is the target of
   *  `Assign(name, ReplaceAt(name, i, v))`, `Assign(At(name, i), v)` or
   *  `AddTo(At(name, i), e)` and no function literal reads `name`.
   *  A `read` is a read in a function
   *  literal (a capture), which can run after a later write; a `write` any
   *  other write. Any other read is a copy of the array (`symbol()`), or
   *  `At(name, i)` and `Length(name)`, in order with the writes. For a
   *  matrix only two-index stores qualify. A row replacement, a parallel
   *  assignment or a capture keeps the copying path. */
  const inPlace = (x: Expression, name: string, matrix = false): Misuse => {
    if (isSymbol(x)) return undefined;
    const all = (ys: readonly Expression[]) =>
      ys.reduce<Misuse>(
        (m, y) => worse(m, inPlace(y, name, matrix)),
        undefined
      );
    if (isDictionary(x)) return all(x.values);
    if (!isFunction(x)) return undefined;
    const own = (y: Expression | undefined) => isSymbol(y, name);
    switch (x.operator) {
      case 'At':
        // The interpreter reads the list before the index, so a write to
        // it in the index is not seen by the read.
        if (matrix && own(x.op1)) {
          const indices = x.ops.slice(1);
          return indices.some((i) => writesList(i, name))
            ? 'write'
            : all(indices);
        }
        if (x.nops === 2 && own(x.ops[0]))
          return writesList(x.ops[1], name) ? 'write' : inPlace(x.ops[1], name);
        break;
      case 'AddTo':
      case 'Assign': {
        const [t, r] = x.ops;
        if (isFunction(t, 'At') && own(t.ops[0])) {
          // Both read the list before the value. Reject a write to it
          // there or in the index, as for ReplaceAt below.
          if (
            t.nops !== (matrix ? 3 : 2) ||
            (matrix && x.operator !== 'Assign')
          )
            return 'write';
          const ys = [...t.ops.slice(1), ...x.ops.slice(1)];
          return ys.some((y) => writesList(y, name)) ? 'write' : all(ys);
        }
        if (x.operator === 'AddTo') return own(t) ? 'write' : all(x.ops);
        if (
          own(t) &&
          isFunction(r, 'ReplaceAt') &&
          r.nops === (matrix ? 4 : 3) &&
          own(r.ops[0])
        )
          // The interpreter reads the list before the index and the value:
          // a write to it there would be lost, not made in place.
          return r.ops.slice(1).some((y) => writesList(y, name))
            ? 'write'
            : all(r.ops.slice(1));
        if (matrix && isFunction(t, 'Tuple') && mentions(t, name))
          return 'write';
        if (own(t) || (isFunction(t, 'Tuple') && t.ops.some(own)))
          return 'write';
        break;
      }
      case 'Declare':
        if (own(x.ops[0])) return 'write';
        break;
      case 'Function':
        // A capture: the function can read the array after a write.
        return worse(all(x.ops), mentions(x, name) ? 'read' : undefined);
    }
    return all(x.ops);
  };
  const mentions = (x: Expression, name: string): boolean =>
    isSymbol(x, name) ||
    (isDictionary(x) && x.values.some((y) => mentions(y, name))) ||
    (isFunction(x) && x.ops.some((y) => mentions(y, name)));

  /** Choose the representation of an untyped [] local with whole writes.
   *  A literal with nonnumeric elements may need its elements known when
   *  code is emitted (CE-1925). Without such evidence keep the usual list
   *  representation, as for a spread of another list. */
  const emptyListKind = (
    scope: readonly Expression[],
    name: string,
    init: Expression
  ): EmptyListKind | undefined => {
    if (!options.javascript || bigint || !isEmptyList(init)) return;
    // A character and a string are distinct for comparisons and sorting.
    // Keep only their text when every use is a prepend or a final join.
    let prepends = false;
    let joined = false;
    const fragments = (x: Expression): boolean => {
      if (isSymbol(x)) return x.symbol !== name;
      if (isDictionary(x)) return x.values.every(fragments);
      if (!isFunction(x)) return true;
      if (x.operator === 'Function') return !mentions(x, name);
      if (
        x.operator === 'StringJoin' &&
        x.nops === 1 &&
        isSymbol(x.op1, name)
      ) {
        joined = true;
        return cx.isLibrary(x);
      }
      if (x.operator === 'Assign' && isSymbol(x.op1, name)) {
        const r = x.op2;
        prepends = true;
        return (
          isFunction(r, 'ListJoin') &&
          cx.isLibrary(r) &&
          r.nops === 2 &&
          isSymbol(r.op2, name) &&
          isFunction(r.op1, 'List') &&
          r.op1.nops === 1 &&
          isSubtype(r.op1.type.type, 'list<string | character>') &&
          !mentions(r.op1, name)
        );
      }
      return x.ops.every(fragments);
    };
    if (scope.every(fragments) && prepends && joined) return 'fragments';
    const unheld = (t: Type): boolean =>
      isSubtype(t, 'string') ||
      isSubtype(t, 'dictionary') ||
      isSubtype(t, 'record') ||
      (typeof t === 'object' &&
        t.kind === 'tuple' &&
        t.elements.some((x) => !isSubtype(x.type, 'number')));
    // A `List` literal written, or joined to the local.
    const literal = (y: Expression): boolean =>
      isFunction(y, 'List') && y.ops.some((x) => unheld(x.type.type));
    const written = (v: Expression): boolean =>
      isFunction(v, 'ListJoin') ? v.ops.some(literal) : literal(v);
    // A counted loop can carry strings and their list length. Keep
    // known elements for unrolled dictionary keys. assign() checks every
    // write, including writes outside the loop, for string-only joins.
    let kind: EmptyListKind | undefined;
    const visit = (x: Expression, loop: boolean): boolean => {
      if (!isFunction(x)) return false;
      const [target, rhs] = x.ops;
      if (x.operator === 'Assign' && isSymbol(target, name)) {
        const appended = appendedList(rhs, name);
        // A literal point suggests its width. fitWhole checks the actual
        // lowered tuples on every write and can widen integers to reals.
        if (
          appended?.nops === 1 &&
          isFunction(appended.op1, 'Tuple') &&
          appended.op1.nops > 0 &&
          appended.op1.ops.every((a) => isSubtype(a.type.type, 'number'))
        ) {
          kind = { width: appended.op1.nops };
          return true;
        }
        if (written(rhs)) {
          // The literal suggests a layout. fitWhole() checks the lowered
          // fields on every write, including the list lane and tuple marks.
          if (loop && appended?.nops === 1) {
            const row = appended.op1;
            if (
              isDictionary(row) &&
              row.values.every((x) => isSubtype(x.type.type, 'number'))
            ) {
              kind = {
                names: row.keys,
                lanes: row.values.map((x) =>
                  isSubtype(x.type.type, 'integer') ? 'integer' : 'real'
                ),
              };
              return true;
            }
            if (
              isFunction(row, 'Tuple') &&
              row.nops === 2 &&
              isSubtype(row.op1.type.type, 'integer') &&
              isSubtype(row.op2.type.type, 'list')
            ) {
              kind = { lanes: ['integer', 'list'] };
              return true;
            }
          }
          kind =
            loop && appended && isSubtype(appended.type.type, 'list<string>')
              ? 'strings'
              : 'known';
          return true;
        }
      }
      const counted =
        x.operator === 'Loop' &&
        x.ops
          .slice(1)
          .some((c) => isFunction(c, 'Element') && !isFunction(c.op2, 'Keys'));
      return x.ops.some((op) => visit(op, loop || counted));
    };
    scope.some((op) => visit(op, false));
    return kind;
  };

  /** Lists of points and numeric rows use copying indexed writes.
   *  Flat lists reserve that form for `listLocal()`. */
  const rebuiltOnly = (
    scope: readonly Expression[],
    name: string,
    copying: boolean | 'rows' = false
  ): boolean => {
    const own = (y: Expression) => isSymbol(y, name);
    const ok = (x: Expression): boolean => {
      if (!isFunction(x) || !writesList(x, name)) return true;
      if (x.operator === 'Function') return false;
      const [t, r] = x.ops;
      // An element written by a destructuring assignment (CE-3602).
      if (
        x.operator === 'Assign' &&
        isFunction(t, 'Tuple') &&
        tuplePatternCellRoots(t).includes(name)
      )
        return copying === 'rows' && ok(t) && ok(r);
      if (
        copying === 'rows' &&
        x.operator === 'Assign' &&
        isFunction(t, 'At') &&
        own(t.op1)
      )
        return ok(t) && ok(r);
      if (x.operator === 'Assign' && own(t))
        return (
          (copying || !(isFunction(r, 'ReplaceAt') && own(r.ops[0]))) && ok(r)
        );
      if (x.operator === 'Assign' && isFunction(t, 'Tuple') && t.ops.some(own))
        return isFunction(r, 'Tuple') && ok(r);
      if (
        (x.operator === 'AddTo' || x.operator === 'Assign') &&
        (own(t) || (isFunction(t, 'At') && own(t.ops[0])))
      )
        return false;
      return x.ops.every(ok);
    };
    return scope.every(
      (x) => !(isFunction(x, 'Declare') && own(x.ops[0])) && ok(x)
    );
  };

  /** Each whole assignment replaces the local's value. A numeric tuple
   *  keeps its length. A list of numbers, booleans or points can change
   *  length, so a loop carries that length and an `if` joins two lengths.
   *  Reads can share the array because no write changes it in place. */
  const wholeLocal = (
    s: Fn,
    v: V | undefined,
    declared: ReturnType<typeof inputType>,
    typeName: string,
    declaredPoints = false,
    strings = false
  ): Binding => {
    if (!options.javascript || !options.runtimeLengths)
      decline(s, 'a list local that its block writes whole (JavaScript only)');
    const t = declared ?? type(v!);
    const points =
      declared !== undefined ? declaredPoints : tuples.get(v!) === 1;
    const [n, ...inner] = t.shape;
    const point = declared === undefined && tuples.get(v!) === 0;
    if (
      (declared === undefined && typeName !== 'unknown') ||
      (declared !== undefined && n !== 'run-time') ||
      (point && typeof n !== 'number') ||
      // Tuples of vectors carry two fixed inner widths. Each write
      // must preserve both widths and the tuple axis (fitWhole).
      (t.shape.length !== (points ? 2 : 1) &&
        !(points && declared === undefined && t.shape.length === 3)) ||
      !inner.every((x): x is number => typeof x === 'number') ||
      !(
        t.lane === 'real' ||
        t.lane === 'integer' ||
        ((t.lane === 'boolean' || (strings && t.lane === 'string')) &&
          !points &&
          !point)
      )
    )
      decline(
        s,
        `a list local written whole of type \`${typeName === 'unknown' ? typeToString(type(v!), tuples.get(v!) ?? -1) : typeName}\`: only a list of reals, integers or booleans, or of points of reals, of a run-time length`
      );
    // A real written to a list of integers of no stated type: the
    // interpreter widens the list, and the lowering again puts the local on
    // the real lane (`WidenList`, as for a list local written in place).
    const lane =
      declared === undefined && t.lane === 'integer' && wide.has(s)
        ? 'real'
        : t.lane;
    const whole = {
      tupleLength: point && typeof n === 'number' ? n : undefined,
      inner,
      points,
      widen: declared === undefined && lane === 'integer' ? s : undefined,
    };
    return { v: fitWhole(s, v, whole, lane), lane, role: 'local', whole };
  };

  /** The value `x` written to a list local written whole of the lane `lane`
   *  (`wholeLocal()`): a list of the rank, the lengths after the first and
   *  the tuple mark of the local, of a sub-lane; an empty list (`undefined`
   *  for `List()`) is the empty list of that type. Another value declines:
   *  the interpreter changes the type of the local or gives an error. */
  const fitWhole = (
    e: Fn,
    x: V | undefined,
    whole: NonNullable<Binding['whole']>,
    lane: Lane
  ): V => {
    const t = x === undefined ? { lane, shape: [0] } : type(x);
    if (whole.element) {
      // As at declaration, [] takes the element type of the local.
      if (x === undefined && whole.element.variant)
        return b.emptyListOf(whole.element);
      if (
        x === undefined ||
        t.shape.length !== 1 ||
        tuples.has(x) ||
        !isSubType(elementType(t), whole.element)
      )
        decline(
          e,
          whole.element.variant
            ? 'a write to a list of variants with a different layout'
            : 'a write to a list of records with a different layout'
        );
      return x;
    }
    const size = whole.tupleLength;
    if (whole.inner.length === 2 && (x === undefined || t.shape[0] === 0))
      decline(e, 'an empty replacement of a list of tuples of vectors');
    if (
      size === undefined &&
      (x === undefined || (t.shape.length === 1 && t.shape[0] === 0))
    )
      return emptyList(e, lane, (zero) =>
        whole.points ? tuple(e, Array<V>(whole.inner[0]).fill(zero)) : zero
      );
    const axis = size !== undefined ? 0 : whole.points ? 1 : undefined;
    const mark = x === undefined ? undefined : tuples.get(x);
    const shaped =
      mark === axis &&
      (size === undefined || t.shape[0] === size) &&
      t.shape.length === 1 + whole.inner.length &&
      whole.inner.every((n, k) => t.shape[k + 1] === n);
    if (x !== undefined && shaped && isSubLane(t.lane, lane)) return x;
    const mismatch = () => {
      const actual = typeToString(t, mark ?? -1);
      const expected = typeToString(
        { lane, shape: [size ?? { v: 0 }, ...whole.inner] },
        axis ?? -1
      );
      return decline(
        e,
        `a value of type \`${actual}\` written to a ${size === undefined ? 'list' : 'tuple'} local of type \`${expected}\``,
        typeMismatch(expected, actual, OUTSIDE_PROFILE)
      );
    };
    if (shaped && whole.widen !== undefined && t.lane === 'real')
      try {
        mismatch();
      } catch (d) {
        throw new WidenList(d as Decline, whole.widen);
      }
    return mismatch();
  };

  return {
    local,
    asRecordType,
    assign,
    addTo,
    replaceAt,
    listCopy,
    copyRows,
    ownsRows: (scope: readonly Expression[], name: string) =>
      scope.some((x) => writesList(x, name)) &&
      scope.every((x) => inPlace(x, name, true) === undefined),
    listLocal,
    emptyListKind,
    rebuiltOnly,
    wholeLocal,
  };
}
