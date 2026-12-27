/**
 * The lowering of `N`, `MatchesType`, `Match`, and `Element` of a number
 * set (README, "Match, x is T and N"; CE-1652, step 1; CE-1738). A type
 * test is decided from the static type of its subject, and a `Tuple`
 * pattern from the shape of the subject. One test of a type is emitted:
 * `x is T` of a name that holds a sum (README, "Sum values"; CE-2563).
 */

import { variantLayout } from './lower-variants.js';
import { recordOfKey } from '../../scoped-registry.js';
import type { Expression, IComputeEngine } from '../../global-types.js';
import {
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import { buildCaseClosure } from '../../boxed-expression/match-dispatch.js';
import { domainToType } from '../../boxed-expression/number-set-types.js';
import { isSubtype } from '../../../common/type/subtype.js';
import { typesOverlap } from '../../../common/type/reduce.js';
import { typeToString } from '../../../common/type/serialize.js';
import {
  isPolytype,
  settleTypeText,
  typeValueBindings,
} from '../../library/type-value-utils.js';
import {
  decline,
  isDictionaryType,
  isUntyped,
  provenInteger,
  STATIC_TYPE_ERROR,
  tupleArmTest,
  type Fn,
  type Lowering,
} from './lower-context.js';
import {
  isRecord,
  isSubLane,
  scalarType,
  sumArm,
  treeCell,
  typeToString as irTypeToString,
  type FieldType,
  type IRType,
  type SumKind,
  type V,
} from './ir.js';
import type { Type } from '../../../common/type/types.js';

/** The engine type of the values of the IR type `t` of a parameter that
 *  holds the type of its argument (`Lowering.heldParams`): a scalar of the
 *  lane `string`, `color`, `boolean`, `integer`, `real` or `nothing`, by
 *  that type (a number on such a lane has a static type that proves it,
 *  `held()`); a dictionary literal as a dictionary; a list of a proven
 *  static type (`IRType.proven`) by that type; a record, a point or a
 *  list by `valueTypeOf()`. Otherwise
 *  `undefined`. */
function engineTypeOf(
  e: Expression,
  t: IRType,
  mark: number | undefined
): Type | undefined {
  // A dictionary literal (CE-1771): a dictionary.
  if (isRecord(t) && t.head === 'Dictionary' && t.nominal === undefined)
    return 'dictionary';
  // A flat list or a point of numbers of a static type that proves more
  // than its lane (`IRType.proven`, `held()` of `lower-functions.ts`;
  // CE-1923, CE-1968).
  if (t.proven !== undefined) return t.proven;
  if (t.lane === 'record' || t.shape.length > 0) return valueTypeOf(e, t, mark);
  return ['string', 'color', 'boolean', 'integer', 'real', 'nothing'].includes(
    t.lane
  )
    ? (t.lane as Type)
    : undefined;
}

/** An engine type that holds the interpreter's type of every value of the
 *  IR type `t` with the tuple mark `mark` (CE-1652, step 4b), so that `x is
 *  T` is `True` when it is a subtype of `T` and `False` when the two do not
 *  overlap:
 *
 *  - a record of a named tuple type that is not parameterized: that type;
 *  - a record of no names, which a `Tuple` or a `List` literal makes when
 *    its elements do not make a list: the union of the tuple of its fields
 *    and the list of them, because the IR type does not say which literal
 *    made it (a box `((x0, y0), (x1, y1))`: `is nothing` and `is string`
 *    are `False`, `is tuple` and `is list` are not decided);
 *  - an axis of a list (`list<…>`, of no length) or the axis of the tuple
 *    mark (`tuple<…>` of its length);
 *  - an element: `number` for a number of any lane (the interpreter's
 *    value can be `NaN`, `~oo` or imaginary where the target's is a
 *    double), `string`, `boolean`, `color` or `nothing`.
 *
 *  Otherwise `undefined`. */
function valueTypeOf(
  e: Expression,
  t: FieldType,
  mark: number | undefined
): Type | undefined {
  if (isRecord(t)) {
    if (t.nominal !== undefined) {
      const ce = e.engine as unknown as IComputeEngine;
      const r = recordOfKey(ce._typeRegistry, t.nominal);
      return r === undefined || (r.typeParams?.length ?? 0) > 0 ? undefined : r;
    }
    // A dictionary (CE-1771): no test is decided by its IR type.
    if (t.head === 'Dictionary') return undefined;
    const fields = t.fields ?? [];
    const types = fields.map((f, k) => valueTypeOf(e, f, t.marks?.[k]));
    if (fields.length === 0 || !types.every((x) => x !== undefined))
      return undefined;
    const tuple: Type = {
      kind: 'tuple',
      elements: types.map((type) => ({ type })),
    };
    if (t.head === 'Tuple') return tuple;
    // An unmarked record of no names does not say whether a `Tuple`
    // or a `List` literal made it (`make()` of `lower-records.ts` resolves
    // the lengths that `fitsList()` reads): both readings, and a test is
    // decided only when they agree.
    return {
      kind: 'union',
      types: [tuple, { kind: 'list', elements: { kind: 'union', types } }],
    };
  }
  if (t.shape.length > 0) {
    const [n, ...rest] = t.shape;
    const inner = valueTypeOf(
      e,
      // A list of records: of the record type of its elements.
      { ...t, shape: rest },
      mark === undefined || mark === 0 ? undefined : mark - 1
    );
    if (inner === undefined) return undefined;
    if (mark !== 0) return { kind: 'list', elements: inner };
    return typeof n === 'number'
      ? {
          kind: 'tuple',
          elements: Array.from({ length: n }, () => ({ type: inner })),
        }
      : undefined;
  }
  if (['real', 'integer', 'complex'].includes(t.lane)) return 'number';
  return ['string', 'color', 'boolean', 'nothing'].includes(t.lane)
    ? (t.lane as Type)
    : undefined;
}

/** The fewest digits of `N(x, p)` whose value the double of `x` gives
 *  within the agreement of the targets (`N(1/3, 15)` is
 *  `0.333333333333333`, 1e-15 from the double). */
const DOUBLE_DIGITS = 15;

export function machinePrecision(p: Expression): boolean {
  return (
    isNumber(p) && p.im === 0 && Number.isInteger(p.re) && p.re >= DOUBLE_DIGITS
  );
}

/** A case of a `Match` that the compiler reads: one or more literals,
 *  a binding, `_`, or a `Tuple` of names (`undefined` for `_`). */
type Arm =
  | {
      kind: 'constant';
      literals: readonly Expression[];
      body: Expression;
    }
  | { kind: 'default'; body: Expression }
  | { kind: 'binding'; name: string; guard?: Expression; body: Expression }
  | {
      kind: 'tuple';
      guard?: Expression;
      names: (string | undefined)[];
      body: Expression;
    };

/** The reads of a record that `MatchesType` of a field needs: the `named`
 *  and `at` of `recordLowering()` (`lower-records.ts`). Declared here, not
 *  imported, because `lower-records.ts` imports this module. */
type RecordReads = {
  named(e: Fn, r: V, name: string | undefined): V;
  at(e: Expression, r: V, i: V): V;
};

export function matchLowering(cx: Lowering, records: RecordReads) {
  const { b } = cx;

  /** `f` run in the innermost local scope of the walk (`Lowering.scopes`),
   *  or `scope` when given. */
  const inScope = <T>(e: Expression, f: () => T, scope = cx.scopes.at(-1)) =>
    scope === undefined ? f() : e.engine._inScope(scope, f);

  /** `N(x)` or `N(x, p)`: the value of `x` when it is a number, a string or
   *  a boolean. `p`, when given, must prove a literal of at least
   *  `DOUBLE_DIGITS`: the interpreter rounds to `p` digits. */
  const numeric = (e: Fn, want: boolean): V | undefined => {
    if (e.nops < 1 || e.nops > 2)
      decline(e, '`N` of other than one or two operands');
    const [operand, p] = e.ops;
    // Compiled code computes with machine numbers, so the exact evaluation that
    // `N(Evaluate(x))` requests is that of `x`.
    const x =
      isFunction(operand, 'Evaluate') && operand.nops === 1
        ? operand.op1
        : operand;
    if (p !== undefined && !machinePrecision(p)) {
      const parameter =
        cx.can.fullRuntime && isSymbol(p)
          ? cx.frames[0].names.get(p.symbol)
          : undefined;
      const proof = parameter?.precision;
      if (
        !proof?.valid ||
        p.valueDefinition !== proof.definition ||
        !isSymbol(p) ||
        cx.bound(p.symbol) !== parameter?.v
      )
        decline(
          e,
          `\`N\` of a precision that is not a literal integer of at least ${DOUBLE_DIGITS} digits`
        );
      proof.used = true;
    }
    const t = x.type.type;
    const number = isSubtype(t, 'number');
    if (number || isSubtype(t, 'string') || isSubtype(t, 'boolean')) {
      // The interpreter rounds to `p` digits: the enclosure of the exact
      // value need not hold that number, and a bigint is not a machine
      // number.
      if (number && cx.can.numbers === 'interval')
        decline(e, '`N` of a number in the interval mode');
      if (cx.can.numbers === 'bigint') decline(e, '`N` in the bigint mode');
      return cx.value(x, want);
    }
    // A list or a tuple of reals, or of lists and tuples of reals (a pair
    // of points; CE-2088), whose `N` is the list of the `N` of its
    // elements (README, "Match, x is T and N"); and a value of no stated
    // type or of type `any` (a parameter that holds the type of its
    // argument, `held()` of `lower-functions.ts`) by its IR type: a real,
    // an integer, a string, a boolean, a colour or `Nothing` (whose `N` is
    // itself), or a list or a tuple of reals (CE-1652, step 4b).
    const ofReals = (u: Type): boolean =>
      isSubtype(u, 'real') ||
      (typeof u === 'object' &&
        ((u.kind === 'list' && ofReals(u.elements)) ||
          (u.kind === 'tuple' && u.elements.every((w) => ofReals(w.type)))));
    const list =
      typeof t === 'object' &&
      (t.kind === 'list' || t.kind === 'tuple') &&
      ofReals(t);
    // A dictionary or a record: its record, by the IR type below. The bare
    // `dictionary` states no key, as `any` (CE-2580).
    const dictionary =
      isDictionaryType(t) || (typeof t === 'object' && t.kind === 'record');
    // A product such as h * f(h) may broadcast. With a known callback
    // and argument the IR can settle the shape at this call.
    const numericUnion =
      cx.can.fullRuntime &&
      typeof t === 'object' &&
      t.kind === 'union' &&
      t.types.some((arm) => isSubtype(arm, 'number'));
    // IdentityMatrix(n) has type matrix<number> when n is dynamic.
    // Its lowered value can still prove both axes and the element lane.
    // A whole matrix bound to an open parameter can have only a
    // collection type in the body. The call proves the common width.
    const bound =
      cx.can.fullRuntime && isSymbol(x) ? cx.bound(x.symbol) : undefined;
    const matrix =
      (bound !== undefined &&
        (cx.rowWidths.has(bound) ||
          (cx.heldParams.has(bound) &&
            cx.type(bound).shape.length === 2 &&
            !cx.tuples.has(bound) &&
            isSubLane(cx.type(bound).lane, 'real')))) ||
      (cx.can.fullRuntime &&
        typeof t === 'object' &&
        t.kind === 'list' &&
        t.dimensions?.length === 2 &&
        t.elements === 'number');
    // A broadcast such as sin(pi * xs) can leave the element type
    // at number. Only its lowered operand can settle the numeric lane.
    const vector =
      cx.can.fullRuntime &&
      typeof t === 'object' &&
      t.kind === 'list' &&
      t.elements === 'number' &&
      t.dimensions === undefined;
    if (
      !list &&
      !dictionary &&
      !isUntyped(t) &&
      !numericUnion &&
      !matrix &&
      !vector
    )
      decline(
        e,
        `\`N\` of a value of type \`${typeToString(t)}\` (only a number, a string, a boolean, or a list or a tuple of real numbers or of such lists and tuples)`
      );
    if (cx.can.numbers === 'interval')
      decline(
        e,
        '`N` of a list or of a value of type `any` in the interval mode'
      );
    if (cx.can.numbers === 'bigint') decline(e, '`N` in the bigint mode');
    const v = cx.value(x, true)!;
    const vt = cx.type(v);
    if (vector && (vt.shape.length !== 1 || cx.tuples.has(v)))
      decline(e, '`N` of a list without a proven vector');
    if (matrix && (vt.shape.length !== 2 || cx.tuples.has(v)))
      decline(e, '`N` of a matrix without a proven rank-two list');
    // The IR must settle both shape and numeric lane.
    // A mixed record or an opaque field cannot supply that proof.
    if (
      (numericUnion || matrix || vector) &&
      (vt.opaque !== undefined || vt.mayMiss || !isSubLane(vt.lane, 'real'))
    )
      decline(
        e,
        matrix
          ? '`N` of a matrix without proven real elements'
          : vector
            ? '`N` of a list without proven real elements'
            : '`N` of a union without a proven real number or array of reals'
      );
    // A value whose `N` is the value itself: a scalar string, boolean,
    // `Nothing` or number, a list or a tuple of numbers of any depth (a
    // list of points, a pair of points; CE-2088), or a record of no
    // nominal type of such values: a `Tuple` or a `List` literal of mixed
    // lanes, whose head the record holds when the value goes to a function
    // of the host (`literal()` of `lower-records.ts`), or a dictionary
    // literal (CE-1771, CE-1970: `{bounds -> ((0, 0), (t, 1)), grid ->
    // true}`). Its numbers are doubles already.
    const isOwnN = (f: FieldType, mark: number | undefined): boolean => {
      if (f.shape.length === 0 && mark === undefined && f.lane !== 'record')
        return ['string', 'boolean', 'nothing', 'integer', 'real'].includes(
          f.lane
        );
      if (f.opaque !== undefined) return false;
      if (f.shape.length > 0) return f.lane === 'integer' || f.lane === 'real';
      return (
        isRecord(f) &&
        f.nominal === undefined &&
        (f.fields ?? []).every((g, k) => isOwnN(g, f.marks?.[k]))
      );
    };
    // A colour is its own `N` too, but not as an element of a list or of a
    // record; and a flat list of numbers also when it is opaque.
    const mark = cx.tuples.get(v);
    const ok =
      vt.shape.length === 0 && !isRecord(vt) && mark === undefined
        ? isOwnN(vt, undefined) || vt.lane === 'color'
        : isOwnN(vt, mark) ||
          (vt.shape.length === 1 &&
            (vt.lane === 'real' || vt.lane === 'integer') &&
            (mark ?? 0) === 0);
    if (!ok)
      decline(
        e,
        `\`N\` of a value of type \`${typeToString(t)}\`, here \`${irTypeToString(vt, mark ?? -1)}\` (only a number, a string, a boolean, a colour, Nothing, a list or a tuple of real numbers or of such lists and tuples, or a dictionary or a record of no type name of such values)`
      );
    return v;
  };

  /** `x is T` (`e`) of the name `name` whose value `v` is a sum
   *  (`IRType.arms`; CE-2563), of the static type `s`. The type of the
   *  value at each arm is the members of `s` of the kind of the arm (of
   *  `integer | boolean`: `integer` at the number arm), or the widest type
   *  of the kind when `s` is not a union of such members (`number`,
   *  `boolean`, `string`). The test is decided at each arm as the static
   *  type decides it: decided the same at every arm, it is a constant;
   *  otherwise it is the test that the value is of an arm where it holds
   *  (`sum.is.<kind>`).
   *  An arm that neither proves nor excludes `T` (`x is integer` at an arm
   *  `real`) declines. */
  const sumTest = (
    e: Fn,
    name: string,
    v: V,
    s: Type,
    settled: { readonly type: Type; readonly canonicalText: string }
  ): V => {
    if (cx.type(v).shape.length > 0)
      decline(e, 'a type test of a list of sums');
    if (cx.type(v).mayMiss)
      decline(
        e,
        'a type test of a possibly absent element: use AssertPresent or Coalesce first'
      );
    const top: Partial<Record<SumKind, Type>> = {
      number: 'number',
      boolean: 'boolean',
      string: 'string',
      list: 'list',
      dictionary: 'dictionary',
    };
    const kindOf = (m: Type): SumKind | undefined =>
      typeof m === 'object' && m.kind === 'tuple'
        ? `tuple:${m.elements.length}`
        : (Object.keys(top) as SumKind[]).find((k) => isSubtype(m, top[k]!));
    // Follow a residual sum back to the producer or parameter whose
    // static type describes all the original arms.
    const proven = (u: V): Type | undefined => {
      const d = b.defs.get(u);
      return (
        cx.type(u).proven ??
        (d?.op === 'sum.rest' ? proven(d.args[0]) : undefined)
      );
    };
    const splits = (u: Type | undefined): readonly Type[] | undefined =>
      typeof u === 'object' &&
      u.kind === 'union' &&
      !u.types.some((m) => !kindOf(m))
        ? u.types
        : undefined;
    const members = splits(proven(v)) ?? splits(s);
    const split = members !== undefined;
    const armType = (k: SumKind, arm: FieldType): Type | undefined => {
      const of = split ? members.filter((m) => kindOf(m) === k) : [];
      if (of.length === 0) return top[k] ?? valueTypeOf(e, arm, undefined);
      return of.length === 1 ? of[0] : { kind: 'union', types: of };
    };
    const arms = cx.type(v).arms!;
    const kinds = arms.map((a) => sumArm(a)!);
    const verdicts = kinds.map((k, i) => {
      const arm = arms[i];
      const t =
        arm.nominal !== undefined
          ? valueTypeOf(e, arm, undefined)
          : armType(k, arm);
      if (t === undefined) return undefined;
      return isSubtype(t, settled.type)
        ? true
        : !typesOverlap(t, settled.type)
          ? false
          : undefined;
    });
    if (verdicts.includes(undefined))
      decline(
        e,
        `\`MatchesType\` of a value of type \`${typeToString(s)}\`, here \`${irTypeToString(cx.type(v), -1)}\`, of which an arm neither proves nor excludes \`${settled.canonicalText}\``
      );
    if (verdicts.every((x) => x === verdicts[0])) {
      cx.typeTests.set(e, verdicts[0]!);
      return b.constant(verdicts[0]!, 'boolean');
    }
    const yes = kinds.filter((_, i) => verdicts[i] === true);
    cx.sumTests.set(e, { name, v, kinds: yes });
    const tuples = kinds.filter((k) => k.startsWith('tuple:'));
    if (
      tuples.length > 1 &&
      yes.length === tuples.length &&
      tuples.every((k) => yes.includes(k))
    )
      return tupleArmTest(b, v);
    const objects = arms.filter((a) => a.names).length;
    const test = (k: SumKind) => {
      const arm = arms[kinds.indexOf(k)];
      const bool = scalarType('boolean');
      if (arm.names) {
        if (objects === 1) return b.op('sum.is.object', [v], bool);
        if (arm.nominal === undefined)
          return b.op('sum.is.dictionary', [v], bool);
        const key = b.constant(arm.nominal, 'string');
        return b.op('sum.is.nominal', [v, key], bool);
      }
      if (k.startsWith('tuple:'))
        return tupleArmTest(
          b,
          v,
          tuples.length > 1 ? arm.fields!.length : undefined
        );
      if (k === 'list' && tuples.length)
        return b.op('sum.is.untagged', [v], bool);
      return b.op(`sum.is.${k}`, [v], bool);
    };
    return yes
      .map(test)
      .reduce((x, y) => b.op('or', [x, y], scalarType('boolean')));
  };

  /** `MatchesType(x, T)` (`x is T`): `True` when the static type of `x` is
   *  a subtype of `T`, `False` when the two types do not overlap; the
   *  subject is lowered only for its effect. When the static type does not
   *  decide, a subject that is a field of
   *  a record (`Field`, `At`) is decided by the lane of the field: a value
   *  of the lane `nothing`, `string`, `boolean` or `color` is of that
   *  engine type, settled by the operand of the record's constructor; a
   *  field that holds the static type of the value that made it (a field
   *  of a dictionary literal), by that type (`IRType.proven`; CE-2036).
   *  A name that holds a sum is tested when the code runs (`sumTest()`),
   *  the one test of a type that is emitted. Otherwise it declines. */
  const matchesType = (e: Fn): V => {
    // The node is lowered again in each function lowered for other types:
    // its entry in `typeTests` is that lowering's.
    cx.typeTests.delete(e);
    const [x, t] = e.ops;
    const text =
      e.nops === 2 && isFunction(t, 'TypeFrom') && isString(t.ops[0])
        ? t.ops[0].string
        : undefined;
    if (text === undefined)
      decline(e, '`MatchesType` of a type that is not a literal');
    const settled = settleTypeText(e.engine, text, typeValueBindings(t));
    if ('error' in settled || isPolytype(settled.type))
      decline(e, '`MatchesType` of an invalid or a quantified type');
    // The subject is held raw: its type is the type of its canonical form
    // in the scope of the walk.
    const subject = inScope(e, () => x.canonical);
    const s = subject.type.type;
    if (s === 'error')
      decline(
        e,
        '`MatchesType` of a subject of the static type error',
        STATIC_TYPE_ERROR
      );
    const decide = (t: Type) =>
      isSubtype(t, settled.type)
        ? true
        : !typesOverlap(t, settled.type)
          ? false
          : undefined;
    cx.sumTests.delete(e);
    // A callback parameter can have a provisional scalar type (number)
    // even when the list supplies a sum. Its arms decide the test.
    if (isSymbol(subject)) {
      const v = cx.bound(subject.symbol);
      if (v !== undefined && cx.type(v).lane === 'sum')
        return sumTest(e, subject.symbol, v, s, settled);
      if (v !== undefined && cx.type(v).lane === 'held') {
        if (!treeCell(cx.type(v)) || settled.type !== 'list')
          decline(e, 'expected a list test of a present recursive tree');
        cx.sumTests.set(e, { name: subject.symbol, v, kinds: ['list'] });
        return b.op('sum.is.list', [v], scalarType('boolean'));
      }
    }
    const verdict = decide(s);
    if (verdict !== undefined) {
      if (subject.isPure !== true) cx.value(cx.moved(subject), false);
      return b.constant(verdict, 'boolean');
    }
    // A parameter of no stated type, of type `any` or of a union type
    // (CE-2544) that holds the IR type of its argument (`held()` of
    // `lower-functions.ts`): in the function lowered for that type, the
    // type of its value is the engine type of that IR type (CE-1652,
    // step 4b).
    if (
      isSymbol(subject) &&
      (isUntyped(s) || (typeof s === 'object' && s.kind === 'union'))
    ) {
      const p = cx.value(cx.moved(subject))!;
      // A parameter of a stated union type of a function literal that
      // `Apply` applies (CE-2876): the static type of its argument, which
      // proves the union.
      const applied = subject.valueDefinition
        ? cx.appliedParams.get(subject.valueDefinition)
        : undefined;
      const held =
        applied ??
        (cx.heldParams.has(p)
          ? engineTypeOf(e, cx.type(p), cx.tuples.get(p))
          : undefined);
      const known = held === undefined ? undefined : decide(held);
      if (known !== undefined) {
        cx.typeTests.set(e, known);
        return b.constant(known, 'boolean');
      }
    }
    // The first or the last element of a list, of no stated type or of
    // type `any`, whose value is a record (`last(parts)` of a list of
    // figures): a record of a named tuple type is a value of that type
    // (`valueTypeOf()`), and a dictionary literal (CE-1771) a dictionary.
    if (
      (isFunction(subject, 'First') || isFunction(subject, 'Last')) &&
      subject.nops === 1 &&
      cx.isLibrary(subject) &&
      isUntyped(s) &&
      subject.isPure === true
    ) {
      const v = cx.value(subject)!;
      const t = cx.type(v);
      const held =
        t.lane !== 'record'
          ? undefined
          : isRecord(t) && t.nominal === undefined && t.head === 'Dictionary'
            ? ('dictionary' as Type)
            : t.nominal !== undefined
              ? valueTypeOf(e, t, cx.tuples.get(v))
              : undefined;
      const known = held === undefined ? undefined : decide(held);
      if (known !== undefined) {
        cx.typeTests.set(e, known);
        return b.constant(known, 'boolean');
      }
    }
    // The lane of a field of a record, which the passes remove when nothing
    // else reads it. The record is lowered once, and the field read from it.
    const read =
      (isFunction(subject, 'Field') || isFunction(subject, 'At')) &&
      subject.nops === 2 &&
      cx.isLibrary(subject)
        ? subject
        : undefined;
    const r = read === undefined ? undefined : cx.value(read.ops[0])!;
    const rt = r === undefined ? undefined : cx.type(r);
    const index =
      read === undefined || rt === undefined || !isRecord(rt)
        ? undefined
        : read.operator === 'Field'
          ? undefined
          : cx.value(read.ops[1])!;
    // The name of the field that the read selects: the name of `Field`, or
    // the key of `At` of a dictionary.
    const name =
      read === undefined
        ? undefined
        : read.operator === 'Field'
          ? isString(read.ops[1])
            ? read.ops[1].string
            : undefined
          : rt?.head === 'Dictionary' && index !== undefined
            ? b.constants.get(index)
            : undefined;
    const v =
      read === undefined || r === undefined || !isRecord(rt!)
        ? undefined
        : read.operator === 'Field'
          ? records.named(read, r, name as string | undefined)
          : records.at(read, r, index!);
    const lane = v === undefined ? undefined : cx.type(v);
    // The static type of the value that made the field (`IRType.proven`: of
    // a number or a list of numbers of a dictionary literal, CE-1923,
    // CE-1924; or of an argument held at a parameter of type `any` and
    // stored in the field of a dictionary or of a declared record type,
    // CE-2044), which the read of the field does not
    // carry: it proves more than the lane of a number (`opts["opacity"] is
    // real` of `{opacity -> t}`; CE-2036). It is a part of the lane key of a
    // function lowered for the record (`lower-functions.ts`), so a function
    // where it is proven is not called where it is not, and a join keeps it
    // only when both sides have it (`commonConstants()` of `ir.ts`).
    const k =
      v === undefined || typeof name !== 'string'
        ? -1
        : (rt!.names?.indexOf(name) ?? -1);
    const proven = k < 0 ? undefined : rt!.fields?.[k]?.proven;
    // A list or a record held by the field: its value's type
    // (`valueTypeOf()`), as for a parameter.
    const value =
      lane !== undefined && (lane.shape.length > 0 || lane.lane === 'record')
        ? valueTypeOf(e, lane, cx.tuples.get(v!))
        : undefined;
    const known =
      lane !== undefined &&
      lane.shape.length === 0 &&
      ['nothing', 'string', 'boolean', 'color'].includes(lane.lane)
        ? decide(lane.lane as Type)
        : proven !== undefined
          ? decide(proven)
          : value === undefined
            ? undefined
            : decide(value);
    if (known === undefined)
      decline(
        e,
        `\`MatchesType\` of a value of type \`${typeToString(s)}\`, which neither proves nor excludes \`${settled.canonicalText}\``
      );
    cx.typeTests.set(e, known);
    return b.constant(known, 'boolean');
  };

  /** `Element(x, S)` of a number set `S` that `domainToType()` maps to a
   *  type (`Integers`, `RealNumbers`, `ComplexNumbers`, ...): `True` when
   *  the static type of `x` is a subtype of that type, `False` when the two
   *  types do not overlap, as `MatchesType` decides; the subject is lowered
   *  only for its effect. The interpreter maps the set to the same type
   *  (`membershipKleene()`, `library/sets.ts`), and the host supplies a
   *  value of the declared type. `NotElement(x, S)` is the negation.
   *  `undefined` when the static type does not decide or is `nothing` or
   *  `never`, or when `S` is not such a set:
   *  `Element` then goes to the list operators, which lower the call or
   *  decline, and `NotElement` declines. */
  const element = (e: Fn): V | undefined => {
    if (e.nops !== 2) return undefined;
    const [x, set] = e.ops;
    const t = domainToType(set);
    if (t === 'unknown') return undefined;
    const s = x.type.type;
    if (s === 'error')
      decline(
        e,
        `\`${e.operator}\` of a value of the static type error`,
        STATIC_TYPE_ERROR
      );
    // `nothing` is the type of an absent value, and `never` is a subtype
    // of every type: neither is decided here.
    if (s === 'nothing' || s === 'never') return undefined;
    const verdict = isSubtype(s, t)
      ? true
      : !typesOverlap(s, t)
        ? false
        : undefined;
    if (verdict === undefined) return undefined;
    if (x.isPure !== true) cx.value(x, false);
    return b.constant(
      e.operator === 'NotElement' ? !verdict : verdict,
      'boolean'
    );
  };

  /** The case `c` of a `Match`, or a decline for a case that the compiler
   *  does not read. */
  const arm = (c: Expression): Arm => {
    if (!isFunction(c, 'MatchCase') || c.nops < 2 || c.nops > 3)
      decline(c, 'a case of a `Match` that is not a `MatchCase`');
    const p = c.ops[0];
    const body = c.ops[c.nops - 1];
    const guard = c.nops === 3 ? c.ops[1] : undefined;
    if (cx.can.fullRuntime && isSymbol(p) && /^_[^_]/.test(p.symbol))
      return { kind: 'binding', name: p.symbol.slice(1), guard, body };
    if (guard && (!cx.can.fullRuntime || !isFunction(p, 'Tuple')))
      decline(c, 'a case of a `Match` with a guard');
    if (isSymbol(p, '_')) return { kind: 'default', body };
    const alternatives = cx.can.fullRuntime && isFunction(p, 'Alternatives');
    const literals = alternatives ? p.ops : [p];
    // Match the interpreter's integerKey test for alternatives. Other
    // numbers can require a tolerance that Equal does not implement.
    if (
      literals.length > 0 &&
      literals.every(
        (x) =>
          isString(x) ||
          (isNumber(x) &&
            x.im === 0 &&
            (alternatives
              ? x.isExact && x.isInteger === true && Number.isSafeInteger(x.re)
              : Number.isFinite(x.re)))
      )
    )
      return { kind: 'constant', literals, body };
    if (alternatives)
      decline(c, 'a `Match` alternative other than a string or a safe integer');
    if (isFunction(p, 'Tuple')) {
      const names = p.ops.map((q) =>
        isSymbol(q) && /^_[^_]/.test(q.symbol)
          ? q.symbol.slice(1)
          : isSymbol(q, '_')
            ? undefined
            : null
      );
      const named = names.filter((n) => typeof n === 'string');
      if (!names.includes(null) && new Set(named).size === named.length)
        return {
          kind: 'tuple',
          guard,
          names: names as (string | undefined)[],
          body,
        };
    }
    decline(
      c,
      'a pattern of a `Match` that is not a string, a real number, _ or a `Tuple` of distinct names'
    );
  };

  /** The body of the case `body`, with each name of `names` bound to the
   *  value at its position in `values`. The body is held raw: it is the
   *  body of the function literal of the case (`buildCaseClosure()`), made
   *  in the scope of the walk, and lowered in the scope of that literal. */
  const caseBody = (
    e: Fn,
    body: Expression,
    names: (string | undefined)[],
    values: V[],
    want: boolean,
    inferred?: ReadonlyMap<string, Type>,
    present?: { dictionary: V; position: number }
  ): V | undefined => {
    const bound = names.filter((n): n is string => n !== undefined);
    const closure = inScope(e, () =>
      buildCaseClosure(e.engine, body, bound, inferred)
    );
    if (!isFunction(closure, 'Function'))
      decline(e, 'a case of a `Match` whose body is not valid');
    return cx.withFrame(false, (frame) => {
      names.forEach((n, k) => {
        if (n === undefined) return;
        const v = values[k];
        frame.names.set(n, { v, lane: cx.type(v).lane, role: 'constant' });
      });
      if (present)
        frame.presentEntry = {
          dictionary: present.dictionary,
          key: values[present.position],
        };
      const scope = closure.localScope;
      if (scope !== undefined) cx.scopes.push(scope);
      try {
        return cx.value(closure.ops[0], want);
      } finally {
        if (scope !== undefined) cx.scopes.pop();
      }
    });
  };

  // Remember the first projection that relies on the constructor proof.
  let numberField: Expression | undefined;

  // A number field can contain an exact fraction or radical. Formatting
  // its double would lose that spelling. Check every constructor site,
  // including ones lowered after the function that formats the field.
  const numbers = new Map<V, [string, number]>();
  const constructors = new Map<string, Fn[]>();
  const noteConstructor = (e: Fn) => {
    const sites = constructors.get(e.operator);
    if (sites) sites.push(e);
    else constructors.set(e.operator, [e]);
  };
  const printed = new Map<V, Expression>();
  const integerField = (v: V, use: Expression): boolean => {
    if (provenInteger(cx, v)) return true;
    if (!numbers.has(v)) return false;
    printed.set(v, use);
    return true;
  };

  // Each test runs inside the preceding success branch. A failed nested
  // pattern or guard has one continuation, the rest of the cases.
  const constructorMatch = (
    e: Fn,
    subject: V,
    want: boolean
  ): V | undefined => {
    const t = cx.type(subject);
    if (t.shape.length || t.mayMiss)
      decline(e, 'a constructor pattern requires one present variant');
    const left = new Set(t.variant?.tags);
    // Each position has its own possible constructors. Falling through
    // (empty(), _) rules out empty only in the first position.
    const remaining = t.fields?.map(
      (f) => f.variant && new Set(f.variant.tags)
    );
    const bool = scalarType('boolean');
    const chain = (index: number): V | undefined => {
      const c = e.ops[index];
      if (!c || !isFunction(c, 'MatchCase') || c.nops < 2 || c.nops > 3)
        decline(e, 'a match without an unconditional case for every variant');
      const pattern = c.ops[0];
      const guard = c.nops === 3 ? c.ops[1] : undefined;
      let inferred: Map<string, Type> | undefined;
      const bindings = new Map<string, () => V>();
      const tests: (() => V)[] = [];
      const visit = (
        p: Expression,
        type: FieldType,
        read: () => V,
        possible?: ReadonlySet<string>
      ) => {
        if (isSymbol(p, '_')) return;
        if (isSymbol(p) && /^_[^_]/.test(p.symbol)) {
          const name = p.symbol.slice(1);
          if (bindings.has(name)) decline(p, 'a repeated pattern binding');
          bindings.set(name, read);
          return;
        }
        if (
          !type.shape.length &&
          ((isNumber(p) &&
            p.im === 0 &&
            Number.isFinite(p.re) &&
            isSubLane(type.lane, 'real')) ||
            (isString(p) && type.lane === 'string'))
        ) {
          tests.push(() => cx.apply(e, 'Equal', [read(), cx.value(p)!]));
          return;
        }
        // A nominal tuple has no run-time tag. Its declaration fixes
        // both the constructor name and the order of its fields.
        if (
          !t.variant &&
          isFunction(p) &&
          isRecord(type) &&
          type.nominal &&
          !type.mayMiss
        ) {
          const ce = e.engine as unknown as IComputeEngine;
          const d = recordOfKey(ce._typeRegistry, type.nominal);
          const def = d?.def;
          if (
            !d ||
            typeof def !== 'object' ||
            def.kind !== 'tuple' ||
            d.name !== p.operator ||
            p.nops !== type.fields!.length
          )
            decline(p, 'a pattern outside the declared tuple');
          p.ops.forEach((q, k) => {
            if (!isSymbol(q)) decline(q, 'a nested nominal tuple pattern');
            // Arithmetic on untyped names can infer number, too wide
            // to build a new tuple whose fields must be real.
            if (def.elements[k]?.type === 'real' && q.symbol !== '_') {
              inferred ??= new Map();
              inferred.set(q.symbol.slice(1), 'real');
            }
            visit(q, type.fields![k], () =>
              records.at(e, read(), b.constant(k + 1, 'integer'))
            );
          });
          return;
        }
        if (
          !isFunction(p) ||
          !type.variant ||
          type.shape.length ||
          type.mayMiss
        )
          decline(p, 'an unsupported variant pattern');
        const tag = p.operator;
        const layout = variantLayout(e.engine, type.variant, tag);
        if (!layout || layout.keys.length !== p.nops)
          decline(p, 'a pattern outside the declared sum');
        const tagValue = () => b.constant(tag, 'string');
        if (
          layout.kind !== 'tagged' &&
          (!layout.bucket ||
            (layout.bucket === 'number' && !layout.operands[0]))
        )
          decline(p, 'a variant without a unique machine representation');
        const choices = possible?.size ?? type.variant.tags.length;
        if (!(possible?.has(tag) ?? type.variant.tags.includes(tag)))
          decline(p, 'a pattern outside the possible variants');
        if (choices > 1) {
          const test = layout.kind === 'tagged' ? 'tag' : layout.bucket;
          tests.push(() => b.op('variant.' + test, [read(), tagValue()], bool));
        }
        p.ops.forEach((q, k) => {
          if (isSymbol(q, '_')) return;
          let field = layout.operands[k];
          if (!field) {
            // For number and list<number>, use the representation that
            // constructVariant checks. Verify after lowering that the
            // host could not supply a variant of its own.
            numberField ??= q;
            field = variantLayout(e.engine, type.variant!, tag, true)?.operands[
              k
            ];
          }
          if (!field) decline(q, 'a pattern field without a settled type');
          visit(q, field, () => {
            const key = layout.kind === 'tagged' ? layout.keys[k] : String(k);
            const args = [read(), tagValue(), b.constant(key, 'string')];
            const shape = field.shape.length
              ? [
                  {
                    v: b.op(
                      layout.kind === 'value'
                        ? 'variant.size'
                        : 'variant.length',
                      args,
                      scalarType('integer')
                    ),
                  },
                ]
              : [];
            const v = b.op(
              layout.kind === 'value' ? 'variant.value' : 'variant.field',
              args,
              { ...field, shape }
            );
            if (layout.fields[k].type === 'number') numbers.set(v, [tag, k]);
            return v;
          });
        });
      };
      if (t.variant && isFunction(pattern) && !left.has(pattern.operator)) {
        if (!variantLayout(e.engine, t.variant, pattern.operator))
          decline(pattern, 'an unsupported pattern on a declared sum');
        return chain(index + 1);
      }
      if (!t.variant && isFunction(pattern, 'Tuple')) {
        if (pattern.nops !== t.fields!.length)
          decline(pattern, 'a constructor tuple of another length');
        pattern.ops.forEach((p, k) => {
          const tags = remaining![k];
          visit(
            p,
            t.fields![k],
            () => records.at(e, subject, b.constant(k + 1, 'integer')),
            tags
          );
          // A guard, a nested test or a second constructor can also
          // cause failure. None of those cases rules out this tag.
          if (
            !guard &&
            tags &&
            isFunction(p) &&
            p.ops.every((q) => isSymbol(q)) &&
            pattern.ops.every((q, j) => j === k || isSymbol(q))
          )
            tags.delete(p.operator);
        });
      } else visit(pattern, t, () => subject, left);
      // The guard and the body project the same immutable constructor
      // fields separately. Match the checked key by its binding position.
      let present: { dictionary: V; position: number } | undefined;
      const evaluate = (body: Expression, needed: boolean) => {
        const values = [...bindings.values()].map((read) => read());
        const v = caseBody(
          e,
          body,
          [...bindings.keys()],
          values,
          needed,
          inferred,
          present
        );
        if (body === guard && v !== undefined) {
          const neg = b.defs.get(v);
          const absent = neg?.op === 'not' && b.defs.get(neg.args[0]);
          const get =
            absent &&
            absent.op === 'variant.absent' &&
            b.defs.get(absent.args[0]);
          if (get && get.op === 'lookup.variant') {
            const position = values.indexOf(get.args[1]);
            if (position >= 0) present = { dictionary: get.args[0], position };
          }
        }
        return v;
      };
      if (guard)
        tests.push(() => {
          const before = b.changes();
          const v = evaluate(guard, true)!;
          if (
            cx.type(v).lane !== 'boolean' ||
            cx.type(v).shape.length ||
            b.changes() !== before
          )
            decline(e, 'a Match guard that is not a pure boolean');
          return v;
        });
      else if (
        isFunction(pattern) &&
        pattern.ops.every((p) => isSymbol(p) && p.symbol.startsWith('_'))
      )
        left.delete(pattern.operator);
      const body = () => evaluate(c.ops[c.nops - 1], want);
      const test = (i: number): V =>
        i === tests.length - 1
          ? tests[i]()
          : cx.branch(
              e,
              tests[i](),
              () => test(i + 1),
              () => b.constant(false, 'boolean'),
              true
            )!;
      return tests.length
        ? cx.branch(e, test(0), body, () => chain(index + 1), want)
        : body();
    };
    return chain(1);
  };

  /** `Match(subject, case…)`: the subject is evaluated once. A case of a
   *  constant is a clause of a `Which` on the subject (decided at compile
   *  time when the subject is a constant or of another kind); a `Tuple`
   *  pattern is selected by the shape of the subject and binds its names
   *  to the elements; `_` takes every value. A `Match` with no case that
   *  takes every value declines. */
  const match = (e: Fn, want: boolean): V | undefined => {
    const s = cx.value(e.ops[0])!;
    const t = cx.type(s);
    // A positional record alone could also be a heterogeneous List.
    const constructors =
      cx.can.fullRuntime &&
      isFunction(e.ops[0], 'Tuple') &&
      cx.isLibrary(e.ops[0]) &&
      isRecord(t) &&
      t.names === undefined &&
      t.nominal === undefined &&
      t.fields!.every(
        (f) => !f.shape.length && !f.mayMiss && (f.variant || f.nominal)
      ) &&
      e.ops
        .slice(1)
        .some(
          (c) =>
            isFunction(c, 'MatchCase') &&
            isFunction(c.ops[0], 'Tuple') &&
            c.ops[0].ops.some((p) => isFunction(p))
        );
    if (t.variant || constructors) return constructorMatch(e, s, want);
    const arms = e.ops.slice(1).map(arm);
    const point = cx.tuples.get(s) === 0 && t.shape.length === 1;
    // A string of a known value (`Lowering.known()`; CE-1652, step 4c) is
    // decided as a constant.
    const text = cx.known(s);
    if (text !== undefined) cx.readKnown(s);
    const known = text ?? b.constants.get(s);
    // Each case that can be taken: its condition (`undefined` when it takes
    // every value that reaches it) and its body. The cases after one that
    // takes every value are not read.
    // Lower a guard inside the preceding false branch. Even a pure guard
    // can throw, and must not run after a successful case (CE-3260).
    type Test = V | (() => V) | undefined;
    const live: [Test, () => V | undefined][] = [];
    const capture = (
      a: Extract<Arm, { kind: 'binding' | 'tuple' }>,
      names: (string | undefined)[],
      values: V[]
    ) => {
      const guard = a.guard;
      const condition = () => {
        const before = b.changes();
        const v = caseBody(e, guard!, names, values, true)!;
        if (
          cx.type(v).lane !== 'boolean' ||
          cx.type(v).shape.length ||
          b.changes() !== before
        )
          decline(e, 'a Match guard that is not a pure boolean');
        return v;
      };
      live.push([
        guard ? condition : undefined,
        () => caseBody(e, a.body, names, values, want),
      ]);
    };
    for (const a of arms) {
      let test: V | undefined;
      if (a.kind === 'binding') {
        if (t.shape.length || !isSubLane(t.lane, 'real'))
          decline(e, 'a name pattern requires a real number');
        capture(a, [a.name], [s]);
        if (!a.guard) break;
        continue;
      }
      if (a.kind === 'tuple') {
        // A written pair of points is a positional record in the IR.
        // The literal itself proves the tuple head even when unmarked.
        if (
          cx.can.fullRuntime &&
          isRecord(t) &&
          isFunction(e.ops[0], 'Tuple') &&
          cx.isLibrary(e.ops[0]) &&
          t.names === undefined
        ) {
          if (t.fields!.length !== a.names.length) continue;
          capture(
            a,
            a.names,
            a.names.map((_, k) =>
              records.at(e, s, b.constant(k + 1, 'integer'))
            )
          );
          if (a.guard) continue;
          break;
        }
        if (t.shape.length > 0 && !point)
          decline(e, 'a `Tuple` pattern of a `Match` on a list');
        // A value of a named tuple type is not taken by a `Tuple` pattern
        // (the interpreter's); a record of a `Tuple` or a `List` literal of
        // several lanes is not told apart here.
        if (t.lane === 'record' && t.names === undefined)
          decline(
            e,
            'a `Tuple` pattern of a `Match` on a record with no names'
          );
        if (t.lane === 'record' && t.shape.length > 0)
          decline(e, 'a `Tuple` pattern of a `Match` on a list of records');
        if (!point || t.shape[0] !== a.names.length) continue;
        const values = a.names.map((_, k) =>
          b.op('elem', [s, b.constant(k, 'integer')], scalarType(t.lane))
        );
        capture(a, a.names, values);
        if (a.guard) continue;
        break;
      }
      if (a.kind === 'constant') {
        if (t.shape.length > 0) continue;
        if (t.lane === 'complex')
          decline(e, 'a number pattern of a `Match` on a complex value');
        // Share the subject and the case body across all comparisons.
        // Bigint constants still need Equal against the lowered numeral.
        for (const literal of a.literals) {
          if (
            isString(literal) ? t.lane !== 'string' : !isSubLane(t.lane, 'real')
          )
            continue;
          if (known !== undefined && typeof known !== 'bigint') {
            if (known !== (isString(literal) ? literal.string : literal.re))
              continue;
            test = b.constant(true, 'boolean');
            break;
          }
          const eq = cx.apply(e, 'Equal', [s, cx.value(literal)!]);
          test = test === undefined ? eq : cx.apply(e, 'Or', [test, eq]);
        }
        if (test === undefined) continue;
        const decided = b.constants.get(test);
        if (decided === false) continue;
        if (decided === true) test = undefined;
      }
      live.push([test, () => caseBody(e, a.body, [], [], want)]);
      if (test === undefined) break;
    }
    if (live.length === 0 || live[live.length - 1][0] !== undefined)
      decline(e, 'a `Match` with no case that takes every value (_)');
    const chain = (i: number): V | undefined => {
      const [test, body] = live[i];
      if (test === undefined) return body();
      return cx.branch(
        e,
        typeof test === 'function' ? test() : test,
        body,
        () => chain(i + 1),
        want
      );
    };
    return chain(0);
  };

  const checkFields = (closed: boolean, numeric: boolean) => {
    if (numberField && !closed && (!numeric || printed.size > 0))
      decline(numberField, 'a pattern field without a settled type');
    for (const [v, use] of printed) {
      const [tag, k] = numbers.get(v)!;
      const sites = constructors.get(tag);
      if (
        !sites ||
        !sites.every((site) => {
          const x = site.ops[k];
          return isNumber(x) && isSubtype(x.type.type, 'integer');
        })
      )
        decline(use, 'String of a number field without an integer proof');
    }
  };
  return {
    numeric,
    matchesType,
    element,
    match,
    checkFields,
    noteConstructor,
    integerField,
  };
}
