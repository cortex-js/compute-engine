/**
 * The intermediate representation of the slice compiler.
 *
 * A program is a list of functions; the entry function's parameters are the
 * inputs. Every value is defined once and has one type: a scalar lane
 * (`real`, `integer`, `boolean`, `complex`, `color`, `string`; `rows`, the
 * opaque list of lists of rows of different lengths that is the result of
 * a program only, `README.md`, "The rows lane") and a shape
 * (the lengths of the nested lists around the scalars: `[]` for a scalar,
 * `[3]` for a list of three). A length is a number, or an integer VALUE of the program that holds a
 * length known only at run time (`{ v }`): the length parameter of an input,
 * the length operand of a build, the count of a filter. Two lists have one
 * length when their lengths are the same value; the length value dominates
 * every value whose type names it.
 *
 * An `op` applies the IR operation of a row of `operators.ts` to its
 * operands; a row states, per operand, a scalar lane (applied to each
 * element of a list operand when the row threads) or a whole list. A
 * `region` instruction runs the regions that its row in `REGION_ROWS`
 * states (a build, a random frame). Control flow is structured: an `if` has
 * two regions and one result per value that leaves it; a `loop` counts an
 * integer index from `lo` to `hi` and carries values. A value is visible
 * after its definition in its region and in the regions nested there.
 *
 * The representation names no target.
 */

import { isSubtype } from '../../../common/type/subtype.js';
import type { Type, TypeReference } from '../../../common/type/types.js';
import type {
  BoxedOperatorDefinition,
  BoxedValueDefinition,
  Expression,
} from '../../global-types.js';
import type { TrigPlan } from '../../numerics/oscillatory-quadrature.js';

export type Effect = 'pure' | 'may-fail' | 'effectful';

export type Lane =
  | 'real'
  | 'integer'
  | 'boolean'
  | 'complex'
  | 'color'
  | 'string'
  | 'rows'
  | 'record'
  | 'nothing'
  | 'array'
  | 'object'
  // Boxed collections held only between a field read and its consumer.
  | 'stringList'
  | 'boxedList'
  | 'characterList'
  | 'boxedDictionary'
  // Immutable values that the program moves without inspecting their
  // representation. The CE alias identifies the elements of the stack.
  | 'held'
  | 'callable'
  | 'variant'
  | 'sum';

/** The space of a value of the lane `color` (`IRType.space`). */
export type ColorSpace = 'rgb' | 'hsl' | 'hsv' | 'oklab' | 'oklch';

/** The space of the colour that the operation `op` makes (`color.<space>`
 *  and the kernels of `lower-colors.ts`), or `undefined`. */
/** What a decline says of a colour whose head the code does not know
 *  (`IRType.mixed`), with the remedy: an explicit conversion has a known
 *  head. */
export const SEVERAL_SPACES =
  'a colour that can be of several spaces at run time (an `If` or a loop of colours of two spaces, or a colour input, whose space the host chooses): convert it first, as in `AsRgb(tint)`';

export function colorSpaceOfOp(op: string): ColorSpace | undefined {
  const m = /^color\.(?:to\.|via\.)?(rgb|hsl|hsv|oklab|oklch)\b/.exec(op);
  if (m !== null) return m[1] as ColorSpace;
  if (
    op.startsWith('color.gamut.') ||
    op === 'color.in' ||
    op.startsWith('arr.getcolor')
  )
    return 'rgb';
  if (op === 'colormap') return 'oklch';
  return undefined;
}

/** The cells of a value of the lane `array`, a mutable array of the engine
 *  of machine cells, boxed numbers or booleans (`lower-arrays.ts`):
 *  `cell`, its cell type spelled (`typeToString()` of the engine); `type`, that cell
 *  type; `layout`, the ordered fields and ranges of a tuple cell; `lane`, the lane of a
 *  scalar cell or of each byte of a tuple cell; `tuple`, for the
 *  tuple cell of four bytes, the head of the value of a cell (the name of
 *  its nominal type, or `Tuple`) and its field names; `color`, for the
 *  cell of the type `color`, four bytes R, G, B, A of sRGB whose read is a
 *  colour of the space `rgb`. */
export type ArrayCells = {
  readonly cell: string;
  readonly type: Type;
  readonly lane: 'integer' | 'real' | 'boolean';
  readonly layout?: string;
  readonly tuple?: { readonly tag: string; readonly names?: readonly string[] };
  readonly color?: true;
};

export function sameArrayCells(a?: ArrayCells, b?: ArrayCells): boolean {
  return a?.cell === b?.cell && a?.layout === b?.layout;
}

/** The value of a constant of the `complex` lane. */
export type Cx = { readonly re: number; readonly im: number };

/** A value: an index in `Program.types`. */
export type V = number;

/** A static length, or the integer value that holds a run-time length. */
export type Length = number | { readonly v: V };

/** A list in a record field or a sum arm can carry its first length
 *  in the array itself. Reading that list first reads the length
 *  (`field.len` or `sum.length`) to give the value its shape. */
export type FieldLength = Length | 'carried';

/** The IR type of a record field or sum arm: the first axis of a list can
 *  be carried (`FieldLength`). An `IRType` is a `FieldType`.
 *
 *  `opaque`: a field declared with a union type (`string | color |
 *  nothing`; `README.md`, "Records"), which holds a value of any of a few
 *  lanes whose JavaScript value is the engine's value (`opaqueLane()`).
 *  `exact`: its lane and shape are those of its value, as for any field.
 *  `mixed`: the record is one of several whose values there differ (the
 *  join of the arms of an `if`, a record local that statements replace),
 *  and its lane and shape are those of one of them: the code only copies
 *  such a field into another record, and any other read
 *  declines (`field()` of `lower-records.ts`). Two records whose opaque
 *  fields differ join to the record whose fields are `mixed`
 *  (`sameFields()`, `joinType()`). */
export type FieldType = Omit<IRType, 'shape'> & {
  readonly shape: readonly FieldLength[];
};

/** A value of the type `t` can be held by an `opaque` field (`FieldType`):
 *  a string, `Nothing`, a number or a boolean, or a list of numbers or
 *  booleans of rank 1, whose JavaScript value is the value of the engine
 *  (`boxValue()` of `print-js.ts` boxes it by its run-time value), or a
 *  colour of a known space, whose object carries the space of the
 *  interpreter's value (`CompiledColor`; CE-2084). A colour that can be of
 *  several spaces (`IRType.mixed`), a list of colours, a complex number, a
 *  record and an array are not. */
export function opaqueLane(t: FieldType, marked: boolean): boolean {
  if (marked || t.fields !== undefined || t.array !== undefined) return false;
  if (t.shape.length === 0)
    return (
      ['string', 'nothing', 'integer', 'real', 'boolean'].includes(t.lane) ||
      (t.lane === 'color' && t.space !== undefined && t.mixed !== true)
    );
  return (
    t.shape.length === 1 && ['integer', 'real', 'boolean'].includes(t.lane)
  );
}

/** A closed declared sum. Only a constructor instruction needs its layout.
 *  Recursive fields refer to a family by key, never by an expanded type. */
export type Variant = {
  owner: string;
  args: readonly string[];
  tags: readonly string[];
  layout?: {
    kind: 'tagged' | 'nothing' | 'tuple' | 'value';
    keys: readonly string[];
    operands: readonly FieldType[];
  };
};

/** `storage`: a list that the host holds in a storage of that kind (the
 *  option `storage` of `compile()`), set after the passes; it is read only
 *  by `elem` and `at` and passed to calls (`holdStorage()` of `index.ts`).
 *  On GLSL, an array whose texture is not the one of its cells by default
 *  (`holdArrays()` of `index.ts`): `isampler2D` for signed integer cells,
 *  `sampler2D` for cells of `Uint8Array` in a normalized texture.
 *
 *  A value of the lane `record` (shape `[]`) is a record of settled fields
 *  (`README.md`, "Records"): `fields` is the IR type of each field, in
 *  order, `marks` the tuple mark of each (`Lowering.tuples`), `nominal` the
 *  name of the nominal tuple type of the value and `names` its field names
 *  (none for a `Tuple` or a `List` literal of mixed lanes). A field of the
 *  lane `nothing` holds `Nothing`. */
export type IRType = {
  readonly variant?: Variant;
  readonly lane: Lane;
  readonly shape: readonly Length[];
  /** A field declared with a union type, or a copy of one (`FieldType`):
   *  `exact` when its lane and shape are those of the value it holds,
   *  `mixed` when they are those of one of the values it can hold. */
  readonly opaque?: 'exact' | 'mixed';
  /** Of the lane `color`: the space of the four parts of the value (three
   *  channels and the alpha; `lower-colors.ts`), the head of the
   *  interpreter's value. `mixed`: the head of the interpreter's value is
   *  not known when the code is compiled, and this value is the same colour
   *  in `space`: a colour that can be of several spaces (an `If` of an
   *  `Rgb` and an `Oklch`), held in OKLCh, or a colour input, which the
   *  host gives in a space of its choice, held in sRGB (also its join with
   *  an sRGB colour). An operator whose
   *  value depends on the head (`AsHsv`, `ColorToString`, `GamutMap`, a
   *  function of the host) declines such a value. */
  readonly space?: ColorSpace;
  readonly mixed?: true;
  readonly storage?: 'sampler2D' | 'isampler2D';
  readonly fields?: readonly FieldType[];
  readonly marks?: readonly (number | undefined)[];
  readonly nominal?: string;
  readonly names?: readonly string[];
  /** A field of the lane `string` whose value is known when the code is
   *  emitted (CE-1652, step 4c; `README.md`, "Records"): two records whose
   *  constant fields differ are two record types. Only in `fields`: the
   *  type of a value never holds it, the lowering keeps the constant of a
   *  value aside (`Lowering.known()`). */
  readonly constant?: string;
  /** The static type of the expression that made a flat list of numbers
   *  (`list<finite_integer>` of `[5, 4]`), which the lane of its elements
   *  does not prove (a real can be `~oo` or `NaN` in the interpreter). Of
   *  a field of a dictionary literal, and of a parameter of type `any`
   *  that holds such a list (`held()` of `lower-functions.ts`), where `x is
   *  T` reads it (`engineTypeOf()` of `lower-match.ts`; CE-1923). Also of
   *  a point at such a parameter (`tuple<real, integer>` of `(t, 1)`;
   *  CE-1968). For a sum, the static type of its producer or argument.
   *  For a boxed list it identifies the declared element type.
   *  For the held lane it is required, either the folded reference T
   *  or list<T>. The stack length lives only in shape.
   *  A test can use this evidence even when the type of a local holding
   *  the sum has widened (`integer | boolean` to `number | boolean`). */
  readonly proven?: Type;
  /** A record of no names whose value in the engine is the application of
   *  `head` to its fields (`boxValue()` of `print-js.ts`; CE-1652, step 5):
   *  the arguments of a call of a function with a rest parameter
   *  (`...args`), which the interpreter binds to a `List` (decision D7 of
   *  `docs/plans/2026-11-29-tuple-as-value.md`), and `ListFrom` of them. A record of no names made by a `Tuple` or a `List`
   *  literal has none: its type does not say which one made it. A record
   *  of the head `Dictionary` is a dictionary literal (CE-1771): its
   *  `names` are the keys, and it is read by its keys only. */
  readonly head?: 'Tuple' | 'List' | 'Dictionary';
  /** The cells of one array (shape `[]`) or each row in a local list
   *  of arrays (shape `[n]`). */
  readonly array?: ArrayCells;
  /** An engine object with a fixed layout and mutable fields. */
  readonly object?: {
    readonly key: string;
    readonly names: readonly string[];
    readonly fields: readonly IRType[];
    /** Direct object fields, expanded one level at each read. */
    readonly children?: ReadonlyMap<string, TypeReference>;
  };
  /** A value of the engine that the code does not hold (lane `nothing`,
   *  shape `[]`; CE-1911): the index of a function expression in the
   *  lowering. Each value specializes the receiving function separately,
   *  also when held in a record field. Only a call can use the value
   *  (`engineArgument()` and `closedLiteral()` of `lower.ts`). */
  readonly engine?: number;
  /** A field of the lane `integer` that holds the index (`engine`) of one of
   *  these functions, in increasing order: the records of a list whose
   *  functions differ (`withFunctions()` of `lower-records.ts`; CE-3496).
   *  Only a call reads it, as a branch on the index (`applyCall()` of
   *  `lower.ts`). */
  readonly functions?: readonly number[];
  /** A value of the lane `sum` (scalar or flat list; CE-2563, `README.md`, "Sum
   *  values"): the types of which its value is one, known only when the
   *  code runs. Two or more, in the order of `sumOf()`, each an arm that
   *  JavaScript tells apart from the others in constant time (`sumArm()`).
   *  The value is the value of its arm, unchanged. */
  readonly arms?: readonly FieldType[];
  /** An optional named tuple, or a sum or held value selected at an
   *  index that can be out of range.
   *  A type test cannot discharge absence. On a list this describes its
   *  elements. */
  readonly mayMiss?: true;
};

/** The kinds a JavaScript sum can distinguish. A structured arm keeps
 *  its field layout. Only fields with their public representation can
 *  cross a sum boundary without a conversion at the return site. */
export type SumKind =
  | 'number'
  | 'boolean'
  | 'string'
  | 'list'
  | `tuple:${number}`
  | 'dictionary'
  | `nominal:${string}`;

export function sumArm(t: FieldType): SumKind | undefined {
  if (t.opaque !== undefined || t.engine !== undefined || holdsFunction(t))
    return undefined;
  if (t.fields !== undefined) {
    if (
      !isRecord(t) ||
      !t.fields.every(
        (f) =>
          f.opaque === undefined &&
          f.shape.length === 0 &&
          ['integer', 'real', 'boolean', 'string'].includes(f.lane)
      )
    )
      return undefined;
    if (t.nominal !== undefined && t.names) return `nominal:${t.nominal}`;
    if (t.head === 'Dictionary') return 'dictionary';
    return t.head === 'Tuple' || t.nominal !== undefined
      ? `tuple:${t.fields.length}`
      : undefined;
  }
  if (t.shape.length > 0)
    return t.shape.length === 1 &&
      (isSubLane(t.lane, 'real') || t.lane === 'boolean' || t.lane === 'string')
      ? 'list'
      : undefined;
  if (t.lane === 'real' || t.lane === 'integer') return 'number';
  return t.lane === 'boolean' || t.lane === 'string' ? t.lane : undefined;
}

/** A record, or a list of records, with a field that names a function. */
export function holdsFunction(t: FieldType): boolean {
  return (t.fields ?? []).some(
    (f) =>
      f.engine !== undefined || f.functions !== undefined || holdsFunction(f)
  );
}

/** Every possible value is a present positional tuple or flat list. */
export function indexedSum(t: IRType): boolean {
  return (
    t.lane === 'sum' &&
    t.shape.length === 0 &&
    !t.mayMiss &&
    t.arms!.every((a) => a.head === 'Tuple' || sumArm(a) === 'list')
  );
}

/** A scalar field shared by all the arms, by name or by position
 *  (zero-based, from the end for a negative index). A pass can replace
 *  the sum with one record. */
export function commonSumField(
  t: IRType,
  key: number | string
): IRType | undefined {
  if (t.mayMiss || t.shape.length) return undefined;
  if (typeof key === 'number' && !Number.isInteger(key)) return undefined;
  let result: IRType | undefined;
  for (const arm of t.arms ?? [t]) {
    let scalar: IRType;
    if (typeof key === 'number' && sumArm(arm) === 'list') {
      const n = arm.shape[0];
      if (typeof n !== 'number' || key >= n || key < -n) return undefined;
      scalar = scalarType(arm.lane);
    } else {
      if (!isRecord(arm) || !arm.fields) return undefined;
      const field =
        typeof key === 'string'
          ? arm.fields[arm.names?.indexOf(key) ?? -1]
          : arm.head === 'Tuple'
            ? arm.fields.at(key)
            : undefined;
      if (!field || field.shape.length || field.opaque) return undefined;
      scalar = scalarType(field.lane);
    }
    result = result ? joinType(result, scalar) : scalar;
    if (!result) return undefined;
  }
  return result;
}

const SUM_ORDER: readonly SumKind[] = [
  'number',
  'boolean',
  'string',
  'list',
  'dictionary',
];

/** The arms of the type `t`: those of a sum, or `t` when it is an arm
 *  itself; `undefined` for any other type. */
function armsOf(t: IRType): readonly FieldType[] | undefined {
  if (t.lane === 'sum') return t.shape.length === 0 ? t.arms : undefined;
  const kind = sumArm(t);
  if (kind === undefined) return undefined;
  if (isRecord(t)) return [t];
  if (kind !== 'list') return [scalarType(t.lane)];
  // A length value local to the branch cannot escape into the sum.
  const n = t.shape[0];
  return [{ lane: t.lane, shape: [typeof n === 'number' ? n : 'carried'] }];
}

/** The sum of the types `a` and `b`, each an arm (`sumArm()`) or a sum: one
 *  arm per kind, an integer and a real being one real arm. `undefined` when
 *  one of them is not, or when they are one arm (which `joinType()` joins). */
export function sumOf(a: IRType, b: IRType): IRType | undefined {
  const [x, y] = [armsOf(a), armsOf(b)];
  if (x === undefined || y === undefined) return undefined;
  // A list test cannot tell element types apart (even an empty list
  // has to select one arm). Only integer and real share a representation.
  const l = x.find((r) => sumArm(r) === 'list');
  const m = y.find((r) => sumArm(r) === 'list');
  if (l && m && !isSubLane(l.lane, m.lane) && !isSubLane(m.lane, l.lane))
    return undefined;
  // Positional tuples are distinguished by arity, named ones by the
  // constructor key. Keep the order independent of branch order.
  const all = [...x, ...y];
  const tuples = new Set<SumKind>();
  for (const r of all) {
    if (!isRecord(r)) continue;
    const kind = sumArm(r)!;
    if (kind !== 'dictionary') tuples.add(kind);
  }
  for (const r of x) {
    if (!isRecord(r)) continue;
    const s = y.find((a) => sumArm(a) === sumArm(r));
    if (s && !sameFields(r, s)) return undefined;
  }
  const order = tuples.size ? [...SUM_ORDER, ...[...tuples].sort()] : SUM_ORDER;
  const arms = order.flatMap<FieldType>((kind) => {
    const of = all.filter((t) => sumArm(t) === kind);
    if (of.length === 0) return [];
    const arm = of.find((t) => t.lane === 'real') ?? of[0];
    // A list test selects the kind. The array carries its length when
    // the alternatives do not all promise the same width.
    if (
      kind === 'list' &&
      of.length === 2 &&
      !sameShape(of[0].shape, of[1].shape)
    )
      return [{ lane: arm.lane, shape: ['carried'] }];
    return [arm];
  });
  if (arms.length < 2) return undefined;
  return {
    lane: 'sum',
    shape: [],
    arms,
    ...(a.mayMiss || b.mayMiss ? { mayMiss: true } : {}),
  };
}

/** A typed literal. An integer beyond the safe integers is a `bigint`
 *  (`mode: 'bigint'` only); a safe one is always a number. `inexact`
 *  (`mode: 'interval'` only): the value is not the double, which is within
 *  that many ulps of it. `plain` (`mode: 'interval'` only, after the pass
 *  `plain`): the integer is a number of the target, not an interval. */
export type Literal =
  | { readonly lane: 'real'; readonly value: number; readonly inexact?: number }
  | {
      readonly lane: 'integer';
      readonly value: number | bigint;
      readonly plain?: boolean;
    }
  | { readonly lane: 'boolean'; readonly value: boolean }
  | { readonly lane: 'complex'; readonly value: Cx }
  | { readonly lane: 'string'; readonly value: string };

/** The value of a constant. */
export type Constant = number | bigint | boolean | Cx | string;

/** The key of a constant: equal keys are one value (`-0` is not `0`, a
 *  literal marked `inexact` is not the double). */
export function literalKey({
  lane,
  value,
  inexact,
}: {
  lane: Lane;
  value: Constant;
  inexact?: number;
}): string {
  const n = (x: number | bigint | boolean) =>
    Object.is(x, -0) ? '-0' : String(x);
  const key =
    typeof value === 'string'
      ? `c string ${JSON.stringify(value)}`
      : typeof value === 'object'
        ? `c ${lane} ${n(value.re)} ${n(value.im)}`
        : `c ${lane} ${n(value)}`;
  return inexact === undefined ? key : `${key} ~${inexact}`;
}

export type Region = {
  /** The parameters of a function, the index and the carried values of a
   *  loop body, the index of a build; none for an arm or a frame. */
  readonly params: V[];
  body: Instr[];
  yields: V[];
};

export type Instr =
  | { k: 'const'; out: V; value: Literal }
  | {
      k: 'op';
      out: V;
      op: string;
      args: V[];
      /** A field proved across every declared constructor of the receiver.
       *  Inlining may narrow the set of constructors, never widen it. */
      common?: { receiver: IRType; key: string; cell: IRType; list: boolean };
    }
  | { k: 'list'; out: V; args: V[] }
  /** A list of number literals, held whole (`PACKED_LIST`): its type is a
   *  list of `values.length` reals or integers. It reads no value, and is
   *  printed as the `list` of the constants of `values` would be. */
  | { k: 'numbers'; out: V; values: readonly number[] }
  | { k: 'if'; outs: V[]; cond: V; then: Region; else: Region }
  /** `passes`: each pass is a pass of a `Loop`, which the iteration
   *  budget counts. `exit`: the position of a boolean carried value (the
   *  `Break` flag of a `Loop`); no pass runs once it is true. `parallel`:
   *  the loop of a `ParallelLoop`, which `runAsync()` can send to the
   *  worker pool (`outline.ts`). `window`: the loop runs only the passes
   *  `i0 <= i < i1` of its count, the index of pass `i` being `lo + i`, and
   *  `hi` is not read (the loop of a worker program, `outline.ts`). */
  | {
      k: 'loop';
      outs: V[];
      lo: V;
      hi: V;
      init: V[];
      body: Region;
      passes?: boolean;
      exit?: number;
      parallel?: boolean;
      window?: [V, V];
    }
  | { k: 'call'; outs: V[]; fn: string; args: V[] }
  /** The region row `op`; `site` is the source text, for a warning.
   *  `pieces`: the interval mode, the partition of an `integrate`.
   *  `trig`: the plan of the sum of cosines `P` of the integrand
   *  `P(t)·g(t)` of an `integrate.trig`, which reads the operands after
   *  the bounds. */
  | {
      k: 'region';
      outs: V[];
      op: string;
      args: V[];
      regions: Region[];
      site?: string;
      pieces?: number;
      trig?: TrigPlan;
    };

export type IRFunction = {
  readonly name: string;
  /** The user function name, absent for the entry and callback literals. */
  readonly source?: string;
  /** The name of each parameter, for the host (the inputs of the entry). A
   *  `lengthOf` parameter is the length of the input of that name. */
  readonly paramNames: string[];
  readonly lengthOf: boolean[];
  /** The entry: a `lengthOf` parameter that is `widthOf` too is the length
   *  of the first row of the input of that name, a matrix of run-time size
   *  (0 for a matrix of no row), whose number of rows is the `lengthOf`
   *  parameter before it. */
  readonly widthOf?: boolean[];
  /** The entry: a parameter with a `partOf` index is the part of that index
   *  of the input of its name, a tuple whose parts have different lanes
   *  (`tupleParts()`, JavaScript only). */
  readonly partOf?: (number | undefined)[];
  /** The first `positional` parameters of the entry are passed by position
   *  (the parameters of a root function literal, with the length of a list
   *  of run-time length before it); the others are inputs. */
  readonly positional?: number;
  /** The entry is a root function literal (also one of no parameter). */
  readonly literal?: boolean;
  /** A user function: its parameters from this index are the inputs that
   *  its body reads (`capture()`). */
  lifted?: number;
  /** The entry returns the array of its results: a root `Tuple` whose
   *  elements are not of one shape, which is no value of the program. */
  readonly tuple?: boolean;
  /** `params` are the parameters, `yields` the results. */
  readonly body: Region;
  readonly results: IRType[];
};

export type Program = {
  types: IRType[];
  readonly functions: IRFunction[];
  readonly entry: string;
  /** The names whose engine value the program holds as a literal. */
  readonly captures?: readonly string[];
  /** The names read as inputs (of the entry, lifted into a function,
   *  `vars`), in the order the entry first reads them (a name read in a
   *  function body: at the call), each with its engine type: the declared
   *  type of its binding at the entry when it has one
   *  (`declared`), else the type that the lowering gives the input. The
   *  report of the adapters (`inputReport()`) reads it. */
  readonly inputs?: ReadonlyMap<
    string,
    { readonly type: Type; readonly declared: boolean }
  >;
  /** The option `sampled` of `compile()`: the names of the inputs that
   *  change at each call (`sampled.ts`). */
  readonly sampled?: ReadonlySet<string>;
  /** The value kind types that the program reads or makes (the interval
   *  mode: `['enclosure']`, `lower-enclosure.ts`). */
  readonly valueKinds?: readonly string[];
  /** The sign of each input that the range of its declared type bounds
   *  below by 0 (`real<0..5>`, `integer<1..>`): `positive` when the bound
   *  excludes 0. A value outside its declared type gives an unspecified
   *  result, so the printers may read it (`print.ts`, `nonnegative()`). */
  readonly signs?: ReadonlyMap<V, Sign>;
  /** Finite declared scalar input bounds for the shader lowerings. */
  readonly inputBounds?: ReadonlyMap<V, readonly [number, number]>;
  /** The variables of the engine that a root function literal assigns, in
   *  the order of their parameters: the entry takes the value of each one
   *  after the arguments, and returns the value of the body followed by the
   *  value of each one after the body (`assignedNames()` of `lower.ts`). */
  readonly assigns?: readonly Assigned[];
  /** Actual engine writes are published around host calls and at return. */
  readonly stagedAssignments?: true;
  /** The functions of the host that the program calls, by index: the
   *  operation `hostCallOp(k)` of `lower.ts` calls the entry `k`
   *  (`hostCall()` of `lower.ts`). */
  readonly hosts?: readonly HostCall[];
  /** The record of the locals that the function literals given to a
   *  function of the host read (CE-1988, `engineArgument()` of `lower.ts`);
   *  absent when no such literal reads a local of the code. */
  readonly record?: RecordPlan;
  /** The mutable arrays that the program reads or writes
   *  (`lower-arrays.ts`); absent when it touches none. */
  readonly arrays?: ArrayUse;
  /** GLSL: each record input whose fields are numbers and arrays
   *  (`fieldRecordInput()` of `lower-records.ts`), by its name, with the
   *  entry parameter of each field, in declared order (`splitRecords()` of
   *  `index.ts`). */
  readonly fieldInputs?: ReadonlyMap<
    string,
    readonly { readonly field: string; readonly param: string }[]
  >;
};

/** The arrays of a program: `names`, the names of the engine whose value is
 *  an array, inputs of the entry that `run()` reads from the definition of
 *  each name at each call (`Program.arrays` is not in `captures`); `refs`,
 *  the arrays that a value of a name holds (a field of a named tuple),
 *  which the operation `arr.ref` of index `k` reads (`_SYS.arrays.refs`);
 *  `makers`, the constructions `ArrayFrom(xs, type)` that the code asks the
 *  engine for (`_SYS.arrays.make`); `stores`, the program writes a machine cell
 *  or exchanges two arrays, so the code advances the store epoch of the
 *  engine and registers one state event before each call of a function of
 *  the host and when `run()` returns or throws (boxed integer stores report
 *  their own state events through `_store()`); `cellAccess`, the program
 *  reads or stores a cell or exchanges two arrays, so the JavaScript code
 *  runs the fetch of a stale array (`markStale()`) that it can reach, at
 *  the points of `arraySync()` of `print-js.ts`. A program that does
 *  neither runs no fetch: the engine runs it at the next access of the
 *  cells outside the code. The flag is of the whole program: one cell
 *  access anywhere, also before the last call of the host, makes each of
 *  those points fetch. */
export type ArrayUse = {
  readonly names: readonly {
    readonly name: string;
    readonly definition: BoxedValueDefinition;
    readonly cells: ArrayCells;
  }[];
  readonly refs: readonly Expression[];
  readonly makers: readonly ArrayMaker[];
  /** Local objects share the same engine and callback restrictions. */
  readonly objects?: readonly ObjectMaker[];
  /** Pinned named tuple layouts for dictionary and list fields. */
  readonly collectionRecords?: readonly IRType[];
  /** How to restore the declared constructors before a list field store. */
  readonly variantLists?: readonly VariantListPlan[];
  /** Engine objects supplied directly as operands. Only the reference
   *  and its pinned layout are fixed across calls. */
  readonly objectRefs?: readonly {
    value: Expression;
    layout: NonNullable<IRType['object']>;
  }[];
  readonly stores: boolean;
  readonly cellAccess: boolean;
};

export type VariantListPlan = {
  readonly owner: string;
  readonly constructors: readonly {
    readonly record: TypeReference;
    readonly layout: NonNullable<Variant['layout']>;
    /** Constructor name when tagged, JavaScript representation otherwise. */
    readonly key: string;
  }[];
};

export type ObjectMaker = {
  readonly name: string;
  readonly pinned: Expression['type'];
  readonly layout: NonNullable<IRType['object']>;
};

/** A construction `ArrayFrom(xs, type)` of the program (`call`): the source
 *  that the code gives (a list of numbers, the value and the count of a
 *  `Repeat`, or an array) and the IR type of the value of a `Repeat`. */
export type ArrayMaker = {
  readonly call: Expression;
  readonly source: 'list' | 'fill' | 'copy';
  readonly value?: IRType;
};

/** A call of a function that the host declared with an `evaluate`
 *  function (CE-1621): its name, a call of the program (which the code
 *  rebuilds over the values of the arguments, bound to the same
 *  definition), that definition, the lane of each argument, and the lane
 *  of its value, or `nothing` for a value that the code does not read.
 *  `types` and `marks`: the IR type and the tuple mark of each argument,
 *  from which the code makes the engine's value of a record, a list or a
 *  tuple before the call (`boxValue()` of `print-js.ts`; CE-1652, step 5);
 *  a run-time length is `-1` there. */
export type HostCall = {
  readonly name: string;
  readonly call: Expression;
  readonly definition: BoxedOperatorDefinition;
  readonly args: readonly Lane[];
  readonly types: readonly IRType[];
  readonly marks: readonly (number | undefined)[];
  /** For an argument that is a value of the engine (`IRType.engine`), the
   *  expression that the call evaluates in its place, as the interpreter
   *  evaluates the argument (CE-1911). */
  readonly values?: readonly (Expression | undefined)[];
  readonly result: Lane | 'nothing';
};

/** The record of compiled code (CE-1988; `docs/COMPILATION-MODEL.md`,
 *  "Function values"): one slot for each local or parameter of the code
 *  that a function literal given to a function of the host reads, at a
 *  position declared `keeps: false`. The code stores each one in its slot
 *  before the call (`slots.store`) and reads the slot of each one that a
 *  literal writes after it (`slots.read`). `literals`: the literals whose
 *  function value is made over the record, once when the code is loaded
 *  (`recordRuntime()` of `print-js.ts`). */
export type RecordPlan = {
  readonly slots: readonly RecordSlot[];
  readonly literals: readonly Expression[];
};

/** A slot of a record of compiled code: the name of the local, its
 *  definition, the IR type of its value (a run-time length is `-1`) and its
 *  tuple mark, from which the engine's value is made when the interpreter
 *  reads it (`boxValue()` of `print-js.ts`), and `written`, the lane of a
 *  local that a literal writes, which the code reads back. */
export type RecordSlot = {
  readonly name: string;
  readonly definition: BoxedValueDefinition;
  readonly type: IRType;
  readonly mark: number | undefined;
  readonly written?: 'real' | 'integer' | 'boolean';
};

/** A variable of the engine that a root function literal assigns: its name,
 *  the definition that the body reads and writes, and its lane. With
 *  `list`, a list of that lane of a length known at run time, which can
 *  change at each call: the entry takes its length, then the list, and
 *  returns the list. With `rows`, a list of lists of elements of that lane
 *  (CE-1721): the entry takes the host's array of arrays (the lane `rows`)
 *  and returns the list of rank 2 that the body writes. With `array`, of
 *  the lane `array`, an array of the engine of those cells: the entry takes
 *  and returns the reference. With `read`, an array that the program only
 *  reads, in a program that calls the host: the code reads it again after
 *  each call of the host (`hostCall()`), and `run()` writes nothing back. */
export type Assigned = {
  readonly name: string;
  readonly definition: BoxedValueDefinition;
  readonly lane: Lane;
  readonly list?: true;
  readonly rows?: true;
  readonly array?: ArrayCells;
  readonly read?: true;
};

/** A sign that the declared type of an input proves. */
export type Sign = 'positive' | 'nonnegative';

export const scalarType = (lane: Lane): IRType => ({ lane, shape: [] });

/** Numeric component-wise operations that GLSL can spell with its native
 *  vector operators. Keep the arithmetic order and the existing float lane. */
export function nativeVectorArithmetic(p: Program, i: Instr): boolean {
  if (
    i.k !== 'op' ||
    ![
      'add',
      'add.int',
      'sub',
      'sub.int',
      'mul',
      'mul.int',
      'neg',
      'neg.int',
    ].includes(i.op)
  )
    return false;
  const result = p.types[i.out];
  const n = result.shape[0];
  const numeric = (t: IRType) => t.lane === 'real' || t.lane === 'integer';
  if (
    !numeric(result) ||
    result.shape.length !== 1 ||
    typeof n !== 'number' ||
    n < 2 ||
    n > 4
  )
    return false;
  const args = i.args.map((v) => p.types[v]);
  if (args.some((t) => !numeric(t) || t.storage !== undefined)) return false;
  const vector = (t: IRType) => t.shape.length === 1 && t.shape[0] === n;
  if (i.op === 'mul' || i.op === 'mul.int')
    return (
      args.filter(vector).length === 1 &&
      args.every((t) => vector(t) || t.shape.length === 0)
    );
  return args.every(vector);
}

export function entryOf(p: Program): IRFunction {
  return p.functions.find((f) => f.name === p.entry)!;
}

/** The argument that the positional parameter `k` of `f` reads: a length
 *  parameter reads the list argument after it. */
export function argumentIndex(f: IRFunction, k: number): number {
  return f.lengthOf.slice(0, k).filter((l) => !l).length;
}

export function outsOf(i: Instr): V[] {
  return 'outs' in i ? i.outs : [i.out];
}

/** The values that `i` reads directly (not in its regions). */
export function argsOf(i: Instr): V[] {
  switch (i.k) {
    case 'const':
    case 'numbers':
      return [];
    case 'if':
      return [i.cond];
    case 'loop':
      return [i.lo, i.hi, ...i.init, ...(i.window ?? [])];
    default:
      return i.args;
  }
}

export function regionsOf(i: Instr): Region[] {
  if (i.k === 'if') return [i.then, i.else];
  if (i.k === 'loop') return [i.body];
  return i.k === 'region' ? i.regions : [];
}

/** SSA reads at one instruction for code motion. In addition to its
 *  operands, keep the lengths its results name and the values its child
 *  regions yield (even an empty arm can return a capture). The caller
 *  visits child instructions separately. Only argsOf gives call positions
 *  or the ordered operands of a recipe. */
export function motionInputs(p: Program, i: Instr): readonly V[] {
  const args = argsOf(i);
  if ('out' in i && p.types[i.out].shape.length === 0) return args;
  let inputs: V[] | undefined;
  for (const out of outsOf(i)) {
    const type = p.types[out];
    if (type.shape.length)
      for (const v of lengthValues(type)) (inputs ??= args.slice()).push(v);
  }
  for (const r of regionsOf(i))
    for (const v of r.yields) (inputs ??= args.slice()).push(v);
  return inputs ?? args;
}

/** Replace each value that `i` reads directly with `f(value)`. */
export function mapDirectArgs(i: Instr, f: (v: V) => V): void {
  if (i.k === 'if') i.cond = f(i.cond);
  else if (i.k === 'loop') {
    i.lo = f(i.lo);
    i.hi = f(i.hi);
    i.init = i.init.map(f);
    if (i.window !== undefined) i.window = [f(i.window[0]), f(i.window[1])];
  } else if (i.k !== 'const' && i.k !== 'numbers') i.args = i.args.map(f);
}

/** Only fields and arms can carry lengths. `lengthValues()` and
 *  `mapLengths()` read a value's own shape. */
function notCarried(n: Length): { readonly v: V } {
  if (typeof n !== 'object')
    throw new Error('IR: a carried length in a value shape');
  return n;
}

/** The field type `f` as the type of a value: a field whose first axis
 *  is not carried (a carried length is read with `field.len` first,
 *  `field()` of `lower-records.ts`). */
export function fieldValueType(f: FieldType): IRType {
  if (f.shape[0] === 'carried')
    throw new Error('IR: a field of a carried length read as a value');
  return f as IRType;
}

/** The length values that the type `t` names (its own shape, not its
 *  fields: `notCarried()`). */
export function lengthValues(t: IRType): V[] {
  return t.shape.flatMap((n) =>
    typeof n === 'number' ? [] : [notCarried(n).v]
  );
}

/** `t` with each length value `v` of its own shape replaced with `f(v)`
 *  (`notCarried()`). */
export function mapLengths(t: IRType, f: (v: V) => V): IRType {
  if (t.shape.every((n) => typeof n === 'number')) return t;
  return withShape(
    t,
    t.shape.map((n) => (typeof n === 'number' ? n : { v: f(notCarried(n).v) }))
  );
}

/** Identity of the folded alias, independent of the current stack length. */
export function heldCell(t: FieldType): TypeReference | undefined {
  if (t.lane !== 'held') return undefined;
  const p = t.proven;
  const cell =
    t.shape.length === 0
      ? p
      : t.shape.length === 1 && typeof p === 'object' && p.kind === 'list'
        ? p.elements
        : undefined;
  return typeof cell === 'object' && cell.kind === 'reference' && cell.alias
    ? cell
    : undefined;
}

/** One unfolding of a validated alias. Only the list arm can expose
 *  children, and each child must carry the very same reference. */
export function treeCell(t: IRType): TypeReference | undefined {
  if (t.mayMiss || t.shape.length !== 0) return undefined;
  const cell = heldCell(t);
  const def = cell?.def;
  if (!cell || typeof def !== 'object' || def.kind !== 'union')
    return undefined;
  const children: Type = { kind: 'list', elements: cell };
  return def.types.some(
    (a) => typeof a === 'object' && a.kind === 'list' && a.elements === cell
  ) &&
    isSubtype(children, cell) &&
    isSubtype(cell, { kind: 'union', types: ['integer', children] })
    ? cell
    : undefined;
}

/** Evidence for a child of a recursive value. An integer lane alone
 *  cannot prove a refinement such as integer<0..0>. */
export function fitsHeldCell(
  cell: TypeReference,
  t: IRType,
  n: number | undefined
): boolean {
  if (t.mayMiss) return false;
  if (t.lane === 'held')
    return heldCell(t) === cell && isSubtype(t.proven!, cell);
  if (
    t.lane !== 'integer' ||
    t.shape.length !== 0 ||
    n === undefined ||
    !Number.isSafeInteger(n)
  )
    return false;
  return isSubtype(
    { kind: 'numeric', type: 'integer', lower: n, upper: n },
    cell
  );
}

/** The type `t` with the shape `shape`: of the lane `record`, with the
 *  record type of its elements (`fields`, `marks`, `nominal`, `names`,
 *  `head`), so that a list of records and its element are of one record
 *  type (README, "Records"). */
export function withShape(t: IRType, shape: readonly Length[]): IRType {
  if (t.lane === 'array') return { lane: 'array', shape, array: t.array };
  if (t.variant) {
    const { layout: _, ...variant } = t.variant;
    return { lane: 'variant', variant, shape };
  }
  if (t.lane === 'held') {
    const cell = heldCell(t)!;
    return {
      lane: 'held',
      shape,
      proven: shape.length === 0 ? cell : { kind: 'list', elements: cell },
      ...(t.mayMiss ? { mayMiss: true } : {}),
    };
  }
  if (t.lane === 'color')
    return {
      lane: t.lane,
      shape,
      ...(t.space === undefined ? {} : { space: t.space }),
      ...(t.mixed === undefined ? {} : { mixed: t.mixed }),
    };
  if (t.lane === 'sum')
    return {
      lane: t.lane,
      shape,
      arms: t.arms,
      ...(t.mayMiss ? { mayMiss: true } : {}),
    };
  if (t.lane !== 'record')
    return t.proven === undefined || shape.length !== t.shape.length
      ? { lane: t.lane, shape }
      : { lane: t.lane, shape, proven: t.proven };
  const { fields, marks, nominal, names, head } = t;
  return {
    lane: t.lane,
    shape,
    ...(fields === undefined ? {} : { fields }),
    ...(marks === undefined ? {} : { marks }),
    ...(nominal === undefined ? {} : { nominal }),
    ...(names === undefined ? {} : { names }),
    ...(head === undefined ? {} : { head }),
    ...(t.mayMiss ? { mayMiss: true } : {}),
  };
}

/** A value of the type `t` is one record: of the lane `record` and of no
 *  list axis. A value of the lane `record` and the shape `[n]` is a list of
 *  records of one record type (README, "Records"). */
export function isRecord(t: FieldType): boolean {
  return t.lane === 'record' && t.shape.length === 0;
}

/** A computed key can select any field. Do not carry a field's constant,
 *  tuple mark or other evidence through a run-time choice. */
export function dictionaryLane(
  t: FieldType
): 'integer' | 'real' | 'string' | undefined {
  if (
    !isRecord(t) ||
    t.head !== 'Dictionary' ||
    !t.fields?.length ||
    t.nominal !== undefined ||
    t.fields.some(
      (f) =>
        f.shape.length ||
        f.opaque ||
        f.engine !== undefined ||
        f.functions !== undefined
    )
  )
    return undefined;
  if (t.fields.every((f) => f.lane === 'string')) return 'string';
  if (t.fields.every((f) => f.lane === 'integer')) return 'integer';
  if (t.fields.every((f) => isSubLane(f.lane, 'real'))) return 'real';
  return undefined;
}

/** A dynamic key can select any constructor in the dictionary or miss.
 *  An empty dictionary has only the miss, with the expected sum type. */
export function lookupVariant(
  t: FieldType,
  empty?: IRType
): IRType | undefined {
  if (
    !isRecord(t) ||
    t.head !== 'Dictionary' ||
    t.nominal !== undefined ||
    t.mayMiss ||
    !t.fields
  )
    return undefined;
  if (!t.fields.length)
    return empty?.variant && !empty.shape.length
      ? { ...empty, mayMiss: true }
      : undefined;
  const owner = t.fields[0].variant?.owner;
  if (
    !owner ||
    t.fields.some(
      (f) =>
        f.shape.length ||
        f.opaque ||
        f.mayMiss ||
        f.variant?.owner !== owner ||
        f.variant.args.length ||
        f.variant.layout?.kind !== 'tagged'
    )
  )
    return undefined;
  const tags = [...new Set(t.fields.flatMap((f) => f.variant!.tags))].sort();
  return {
    lane: 'variant',
    shape: [],
    mayMiss: true,
    variant: { owner, args: [], tags },
  };
}

/** Two string keys select a numeric cell. Each row can have its own keys. */
export function numericTable(t: FieldType): boolean {
  return (
    isRecord(t) &&
    t.head === 'Dictionary' &&
    t.nominal === undefined &&
    !t.mayMiss &&
    !!t.fields?.length &&
    t.fields.every((f) => {
      if (f.opaque || f.engine !== undefined || f.functions || f.mayMiss)
        return false;
      const lane = dictionaryLane(f);
      return lane === 'real' || lane === 'integer';
    })
  );
}

/** A value of the lane `a` is read as is where `b` is read. A real read
 *  as a complex is converted (`widensTo`): the two have other
 *  representations. */
export function isSubLane(a: Lane, b: Lane): boolean {
  return a === b || (a === 'integer' && b === 'real');
}

/** A value of the lane `a` stands where `b` is read, converted to the
 *  complex lane when `b` is complex. */
export function widensTo(a: Lane, b: Lane): boolean {
  return isSubLane(a, b) || (b === 'complex' && isSubLane(a, 'real'));
}

/** Two shapes are one shape: the same numbers, the same length values
 *  (`constant` reads a length value that is a constant as its number) and
 *  carried lengths at the same axes. */
export function sameShape(
  a: readonly FieldLength[],
  b: readonly FieldLength[],
  constant: (v: V) => number | undefined = () => undefined
): boolean {
  const n = (x: FieldLength) =>
    typeof x === 'number' || x === 'carried' ? x : (constant(x.v) ?? `v${x.v}`);
  return a.length === b.length && a.every((x, i) => n(x) === n(b[i]));
}

/** A value of the shape `a` can stand where `b` is read: one shape, or `b`
 *  carries a length where `a` has any (the array holds it). */
function subShape(
  a: readonly FieldLength[],
  b: readonly FieldLength[],
  constant?: (v: V) => number | undefined
): boolean {
  if (!b.includes('carried')) return sameShape(a, b, constant);
  return (
    a.length === b.length &&
    a.every((x, i) => b[i] === 'carried' || sameShape([x], [b[i]], constant))
  );
}

/** A value of type `a` can stand where `b` is read: the same shape (or a
 *  carried length in `b`, `subShape()`), and a sub-lane; two records are
 *  one record type, or `b` the type of `a` with fewer constant fields or
 *  with carried lengths for some of its field lengths (`sameFields()`). */
export function isSubType(
  a: FieldType,
  b: FieldType,
  constant?: (v: V) => number | undefined
): boolean {
  if (a.variant || b.variant) {
    const x = a.variant,
      y = b.variant;
    return (
      !!x &&
      !!y &&
      x.owner === y.owner &&
      (!x.args.length || x.args.join() === y.args.join()) &&
      x.tags.every((tag) => y.tags.includes(tag)) &&
      (!a.mayMiss || !!b.mayMiss) &&
      subShape(a.shape, b.shape, constant)
    );
  }
  if (a.lane === 'held' || b.lane === 'held')
    return (
      heldCell(a) !== undefined &&
      heldCell(a) === heldCell(b) &&
      (!a.mayMiss || b.mayMiss === true) &&
      subShape(a.shape, b.shape, constant)
    );
  // A sum (`IRType.arms`): a value of one of its arms, or of a sum of some
  // of them. A sum stands only where a sum is read.
  if (b.lane === 'sum' || a.lane === 'sum') {
    if (b.lane !== 'sum') return false;
    // A list arm occupies one position. A list of sums has its own length.
    if (
      a.lane === 'sum'
        ? !subShape(a.shape, b.shape, constant)
        : b.shape.length > 0
    )
      return false;
    const arms = a.lane === 'sum' ? (a.arms ?? []) : [a];
    return arms.every((x) =>
      (b.arms ?? []).some(
        (y) => sumArm(x) !== undefined && isSubType(x, y, constant)
      )
    );
  }
  return (
    subShape(a.shape, b.shape, constant) &&
    isSubLane(a.lane, b.lane) &&
    // A colour of one space is no colour of another (`IRType.space`).
    (b.space === undefined || a.space === b.space) &&
    sameFields(a, b, 'sub')
  );
}

/** The fields `x` and `y` of records join with a carried first axis
 *  (D2 of `docs/plans/2026-11-27-records-objects-and-held-lengths.md`):
 *  a list (no tuple mark at the first axis, `mark`) of one rank whose
 *  inner axes are equal. */
function widens(x: FieldType, y: FieldType, mark: number | undefined): boolean {
  return (
    mark !== 0 &&
    x.shape.length > 0 &&
    x.shape.length === y.shape.length &&
    sameShape(x.shape.slice(1), y.shape.slice(1))
  );
}

/** `a` and `b` are records of one nominal type and the same fields (types,
 *  tuple marks and names), compared field by field, or neither is a
 *  record. The constant of a string field (`IRType.constant`; CE-1652,
 *  step 4c): the same in `a` and `b` (`same`), the same or absent in `b`
 *  (`sub`: a value of type `a` stands where `b` is read), or not compared
 *  (`loose`, and `join`). The first-axis length of a list field: the same
 *  in `a` and `b`, or carried in `b` (`sub`), or any where the two fields
 *  widen to a carried length (`join`, `widens()`). */
export function sameFields(
  a: FieldType,
  b: FieldType,
  constants: 'same' | 'sub' | 'loose' | 'join' = 'same'
): boolean {
  if (a.lane === 'object' || b.lane === 'object')
    return !!a.object && a.object.key === b.object?.key;
  // Two arrays are one type when their cell types are (an array type is
  // invariant in its cell type).
  if (a.lane === 'array' || b.lane === 'array')
    return a.lane === b.lane && sameArrayCells(a.array, b.array);
  if (a.variant || b.variant) return isSubType(a, b) && isSubType(b, a);
  // A folded field keeps the same alias and presence across every arm
  // or assignment, including two aliases with identical definitions.
  if (a.lane === 'held' || b.lane === 'held')
    return (
      heldCell(a) !== undefined &&
      heldCell(a) === heldCell(b) &&
      a.mayMiss === b.mayMiss
    );
  if (a.lane !== 'record' && b.lane !== 'record') return true;
  if (constants === 'sub' && a.mayMiss && !b.mayMiss) return false;
  const [f, g] = [a.fields ?? [], b.fields ?? []];
  const [m, n] = [a.marks ?? [], b.marks ?? []];
  return (
    a.lane === b.lane &&
    a.nominal === b.nominal &&
    a.head === b.head &&
    f.length === g.length &&
    a.names?.join('\u0000') === b.names?.join('\u0000') &&
    f.every(
      (x, k) =>
        m[k] === n[k] &&
        x.engine === g[k].engine &&
        x.functions?.join() === g[k].functions?.join() &&
        (x.opaque || g[k].opaque
          ? sameOpaque(x, g[k], constants)
          : x.lane === g[k].lane &&
            (x.lane !== 'sum' || sameAlternatives(x, g[k])) &&
            // A colour field of one space is no colour field of another: a
            // read of the field converts from the space of its type. A
            // field declared `color` states no space and takes a colour of
            // any space (`sub`), as `isSubType()` does for a value; a read
            // of such a field declines.
            (constants === 'sub'
              ? g[k].space === undefined ||
                (x.space === g[k].space &&
                  (g[k].mixed === true || x.mixed !== true))
              : x.space === g[k].space && x.mixed === g[k].mixed) &&
            (constants === 'sub'
              ? subShape(x.shape, g[k].shape)
              : sameShape(x.shape, g[k].shape) ||
                (constants === 'join' && widens(x, g[k], m[k]))) &&
            (constants === 'loose' ||
              constants === 'join' ||
              x.constant === g[k].constant ||
              (constants === 'sub' && g[k].constant === undefined)) &&
            sameFields(x, g[k], constants))
    )
  );
}

/** A sum field keeps its exact layout through a record join. sumOf()
 *  orders the arms by kind, including tuple arity and nominal identity. */
function sameAlternatives(a: FieldType, b: FieldType): boolean {
  return (
    a.mayMiss === b.mayMiss &&
    a.arms!.length === b.arms!.length &&
    a.arms!.every((x, k) => {
      const y = b.arms![k];
      return (
        x.lane === y.lane && sameShape(x.shape, y.shape) && sameFields(x, y)
      );
    })
  );
}

/** The opaque fields `x` and `y` (`FieldType`) compare as `sameFields()`
 *  says: two `exact` fields as any two fields (their lanes and shapes);
 *  any value stands where a `mixed` field is read (`sub`), and any two
 *  join (`join`, `loose`), to a `mixed` field where they differ
 *  (`commonConstants()`). */
function sameOpaque(
  x: FieldType,
  y: FieldType,
  constants: 'same' | 'sub' | 'loose' | 'join'
): boolean {
  if (x.opaque === undefined || y.opaque === undefined) return false;
  if (constants === 'join' || constants === 'loose') return true;
  if (y.opaque === 'mixed') return constants === 'sub' || x.opaque === 'mixed';
  if (x.opaque === 'mixed') return false;
  return (
    x.lane === y.lane &&
    // A colour of one space is no colour of another (CE-2084).
    x.space === y.space &&
    x.mixed === y.mixed &&
    (constants === 'sub'
      ? subShape(x.shape, y.shape)
      : sameShape(x.shape, y.shape)) &&
    (x.constant === y.constant ||
      (constants === 'sub' && y.constant === undefined))
  );
}

/** The record type `t` with each field of the lane `integer` that is not
 *  opaque on the lane `real`, at every depth (CE-1953): the type at which
 *  a record local widened by `looseRecord()` reads a value of type `t`. A
 *  type that is not a record is `t`. */
export function integerAsReal(t: FieldType): FieldType {
  if (t.fields === undefined) return t;
  return {
    ...t,
    fields: t.fields.map((f) =>
      f.opaque !== undefined
        ? f
        : f.fields !== undefined
          ? integerAsReal(f)
          : f.lane === 'integer'
            ? { ...f, lane: 'real' }
            : f
    ),
  };
}

/** The type of a record local that statements write with whole values
 *  (CE-1919): `t`, the type of its first value, with a carried first axis
 *  for each list field that can carry one (no tuple mark at that axis,
 *  `widens()` of `ir.ts`), at every depth. A value written is of a subtype
 *  of it (`isSubType()`), whose list fields can have other lengths. The
 *  constant of a string field (the `kind` of a figure, which each write
 *  copies) and the lane `integer` of a field stay, unless `wide` is set: a
 *  write of another string, or of a real where the first value holds an
 *  integer (a figure made of `[0, 1]` and written with the result of a
 *  function whose parameter is a `list`, CE-1953), then lowers the program
 *  again with it set (`WidenList`). With `wide`, every integer field that
 *  is not opaque is on the real lane, at every depth: the first value and
 *  each value written with an integer there are read at the real lane
 *  (`integerAsReal()`), which on JavaScript, the one target of record
 *  locals, holds the same number. */
export function looseRecord(t: FieldType, wide: boolean): FieldType {
  // For a tree, proven identifies the lane's alias even after a write.
  if (t.lane === 'held') return t;
  // A statement can write a value of another type there; a value of
  // another static type too (`IRType.proven`, CE-1924).
  if (t.opaque !== undefined) return mixedField(t);
  const { constant: _, proven: _q, ...rest } = t;
  if (t.fields === undefined) {
    if (wide && rest.lane === 'integer') return { ...rest, lane: 'real' };
    return wide || t.constant === undefined
      ? rest
      : { ...rest, constant: t.constant };
  }
  return {
    ...rest,
    fields: t.fields.map((f, k) => {
      const g = looseRecord(f, wide);
      return f.shape.length > 0 && t.marks?.[k] !== 0 && g.opaque !== 'mixed'
        ? { ...g, shape: ['carried', ...f.shape.slice(1)] }
        : g;
    }),
  };
}

/** The record type `a` (of the fields of `b`, `sameFields(a, b, 'join')`)
 *  without the constant of each string field that `b` does not have, and
 *  with a carried first axis of each list field whose length differs in
 *  `b`. */
/** The `mixed` opaque field (`FieldType`): one type whatever values made
 *  it, of the lane `nothing` and no shape, as the code never reads its
 *  lane or its shape, only copies its value (`boxOpaque()` boxes it by its
 *  run-time value). */
export function mixedField<T extends FieldType>(_a: T): T {
  return { lane: 'nothing', shape: [], opaque: 'mixed' } as unknown as T;
}

function commonConstants<T extends FieldType>(a: T, b: FieldType): T {
  // Two opaque fields of one exact value type stay exact; else `mixed`
  // (two colours of different spaces too, CE-2084). A proven static type
  // (`IRType.proven`) stays only when both have it (CE-2036).
  if (a.opaque !== undefined) {
    if (!(
      a.opaque === 'exact' &&
      b.opaque === 'exact' &&
      a.lane === b.lane &&
      a.space === b.space &&
      a.mixed === b.mixed &&
      sameShape(a.shape, b.shape)
    ))
      return mixedField(a);
    if (a.proven === undefined || a.proven === b.proven) return a;
    const { proven: _, ...rest } = a;
    return rest as T;
  }
  if (a.lane === 'sum') {
    // An arm can itself be a record with evidence specific to one path.
    return {
      ...a,
      proven: a.proven === b.proven ? a.proven : undefined,
      arms: a.arms!.map((arm, k) => commonConstants(arm, b.arms![k])),
    };
  }
  if (a.lane !== 'record') {
    const shape =
      a.shape.length > 0 && !sameShape(a.shape, b.shape)
        ? (['carried', ...a.shape.slice(1)] as const)
        : a.shape;
    if (
      shape === a.shape &&
      (a.constant === undefined || a.constant === b.constant) &&
      (a.proven === undefined || a.proven === b.proven)
    )
      return a;
    const { constant, proven, ...rest } = a;
    return {
      ...rest,
      shape,
      ...(constant === undefined || constant !== b.constant
        ? {}
        : { constant }),
      ...(proven === undefined || proven !== b.proven ? {} : { proven }),
    } as T;
  }
  // A list of records: its first axis widens as for any list field.
  const shape =
    a.shape.length > 0 && !sameShape(a.shape, b.shape)
      ? (['carried', ...a.shape.slice(1)] as const)
      : a.shape;
  // A proven static type (`IRType.proven`, of a `Tuple` literal of points
  // at a parameter of type `any`, CE-2044) holds for the join only when
  // both have it (CE-2036).
  const { proven, ...rest } = a;
  return {
    ...rest,
    shape,
    ...(proven === undefined || proven !== b.proven ? {} : { proven }),
    ...(b.mayMiss ? { mayMiss: true } : {}),
    fields: a.fields?.map((f, k) => commonConstants(f, b.fields![k])),
  } as T;
}

/** The type of a value that is either `a` or `b` (converted to the
 *  complex lane when the other is complex), or `undefined`. Two records
 *  join only when they are one record type, but for their constant
 *  fields, a field whose constants differ is a string (CE-1652, step 4c),
 *  and for the first-axis lengths of their list fields, which widen to a
 *  carried length where they differ (`widens()`). */
export function joinType(a: IRType, b: IRType): IRType | undefined {
  if (!sameShape(a.shape, b.shape)) return undefined;
  if (a.variant || b.variant) {
    const x = a.variant,
      y = b.variant;
    if (
      !x ||
      !y ||
      x.owner !== y.owner ||
      (x.args.length && y.args.length && x.args.join() !== y.args.join())
    )
      return undefined;
    const tags = [...new Set([...x.tags, ...y.tags])].sort();
    return {
      lane: 'variant',
      shape: a.shape,
      variant: { owner: x.owner, args: x.args.length ? x.args : y.args, tags },
      ...(a.mayMiss || b.mayMiss ? { mayMiss: true } : {}),
    };
  }
  if (a.lane === 'held' || b.lane === 'held')
    return isSubType(a, b) ? b : isSubType(b, a) ? a : undefined;
  // A sum and a value of one of its arms, or two sums of which one holds
  // the arms of the other. Two types that do not join make a sum only
  // where the lowering says so (`sumOf()`, `branch()` of `lower.ts`).
  // The static type that a sum holds (`IRType.proven`, `heldOf()` of
  // `lower-functions.ts`) stays only when both have the same one (the same
  // object: two equal types lose it, and a test that it would decide
  // declines).
  if (a.lane === 'sum' || b.lane === 'sum') {
    let t = isSubType(a, b) ? b : isSubType(b, a) ? a : undefined;
    if (t && !t.mayMiss && (a.mayMiss || b.mayMiss))
      t = { ...t, mayMiss: true };
    if (t === undefined || t.proven === undefined || a.proven === b.proven)
      return t;
    const { proven: _, ...rest } = t;
    return rest;
  }
  if (
    a.lane === 'object' ||
    b.lane === 'object' ||
    a.lane === 'array' ||
    b.lane === 'array'
  )
    return sameFields(a, b) ? a : undefined;
  if (a.lane === 'record' || b.lane === 'record')
    return sameFields(a, b, 'join') ? commonConstants(a, b) : undefined;
  // Two colours of one space; the lowering converts the others to OKLCh
  // first (`lower-colors.ts`, `join()`).
  if (a.lane === 'color' || b.lane === 'color')
    return a.lane === b.lane && a.space === b.space
      ? a.mixed === true
        ? a
        : b
      : undefined;
  if (widensTo(a.lane, b.lane)) return b;
  return widensTo(b.lane, a.lane) ? a : undefined;
}

/** The number of fields of a record of the type `t` that GLSL holds as a
 *  vector (`vec2` to `vec4`): a record of a nominal type of two to four
 *  scalar real or integer numbers, with no tuple mark (the constructor of
 *  such a type, or the read of a tuple cell of four bytes;
 *  `lower-records.ts`). `undefined` for any other type. */
export function vectorRecord(t: IRType): number | undefined {
  const f = t.fields ?? [];
  return t.lane === 'record' &&
    t.nominal !== undefined &&
    t.head === undefined &&
    f.length >= 2 &&
    f.length <= 4 &&
    f.every(
      (x, k) =>
        (x.lane === 'integer' || x.lane === 'real') &&
        x.shape.length === 0 &&
        x.fields === undefined &&
        t.marks?.[k] === undefined
    )
    ? f.length
    : undefined;
}

/** The index from 0 of the element `k` (from 1, or from the end when
 *  negative) of a list of the length `n`, when `n` is stated and `k` is an
 *  integer in range; else `undefined`. */
export function elementIndex(
  n: Length | undefined,
  k: Constant | undefined
): number | undefined {
  if (
    typeof n !== 'number' ||
    typeof k !== 'number' ||
    !Number.isInteger(k) ||
    k === 0 ||
    Math.abs(k) > n
  )
    return undefined;
  return k > 0 ? k - 1 : n + k;
}

/** The type of an element of a list of type `t`. */
export function elementType(t: IRType): IRType {
  return withShape(t, t.shape.slice(1));
}

export function typeToString(
  t: FieldType,
  /** For a message to the user: the axis of the tuple mark of the value
   *  (`tuple<real, real>`) or -1, and a run-time length without its value. */
  axis: number | false = false
): string {
  if (t.variant) {
    const { owner, args, tags } = t.variant;
    const name = owner + (args.length ? '<' + args.join() + '>' : '');
    const key = axis === false ? name + ':' + tags.join('|') : name;
    return t.shape.length === 0 ? key : 'list<' + key + '>';
  }
  if (t.lane === 'held') {
    const name = heldCell(t)?.name ?? 'held';
    return t.shape.length === 0 ? name : `list<${name}>`;
  }
  if (t.object) return `object<${t.object.key}>`;
  // An opaque field that can hold values of several types (`FieldType`).
  if (t.opaque === 'mixed') return 'mixed';
  // A string field of a known value (CE-1652, step 4c).
  if (t.constant !== undefined) return JSON.stringify(t.constant);
  if (t.array !== undefined) return `array<${t.array.cell}>`;
  if (t.engine !== undefined) return `function value ${t.engine}`;
  if (t.functions !== undefined)
    return `function values ${t.functions.join(', ')}`;
  if (t.lane === 'sum') {
    const arms = (t.arms ?? []).map((a) => typeToString(a, axis)).join(' | ');
    return t.shape.length === 0 ? arms : `list<${arms}>`;
  }
  // A record: its fields, named or not; a list of records, the record
  // and its lengths (`Fig[3]`).
  if (t.lane === 'record')
    return `${t.nominal ?? t.head ?? 'record'}(${(t.fields ?? [])
      .map(
        (f, j) =>
          `${t.names === undefined ? '' : `${t.names[j]}: `}${typeToString(f, t.marks?.[j] ?? (axis === false ? false : -1))}`
      )
      .join(', ')})${t.shape
      .map(
        (n) =>
          `[${typeof n === 'number' ? n : axis !== false ? '' : n === 'carried' ? '*' : `v${n.v}`}]`
      )
      .join('')}`;
  // The tuple mark's axis is the number of list axes outside the tuple.
  const k = axis === false ? -1 : axis;
  return t.shape.reduceRight<string>(
    (s, n, i) =>
      i === k && typeof n === 'number'
        ? `tuple<${Array(n).fill(s).join(', ')}>`
        : `list<${s}${typeof n === 'number' ? `^${n}` : axis !== false ? '' : n === 'carried' ? '^*' : `^v${n.v}`}>`,
    t.lane === 'color' && t.space !== undefined
      ? `color<${t.space}${t.mixed === true ? ', mixed' : ''}>`
      : t.lane
  );
}

/** A bound of the passes of every loop (`Loop`, `Sum`, `Product`, a
 *  reduction) of one evaluation of the program, at compile time: a
 *  constant count is itself, a run-time count is `budget` (JavaScript: the
 *  count of a `Sum` or a `Product`, which the lowering tests against it;
 *  GLSL, which counts no pass at run time, passes 1: a run-time count is
 *  not multiplied in), multiplied down the nesting and through the calls
 *  (both arms of an `if` are added). `unbounded`: the run-time count of a
 *  `Loop` (`passes`), which no test bounds on JavaScript. */
export function loopPasses(
  p: Program,
  budget: number,
  def: ReadonlyMap<number, Instr>,
  unbounded = budget
): number {
  const memo = new Map<Region, number>();
  const passes = (r: Region): number => {
    const known = memo.get(r);
    if (known !== undefined) return known;
    const total = r.body.reduce((n, i) => {
      const inner =
        i.k === 'call'
          ? passes(p.functions.find((f) => f.name === i.fn)!.body)
          : regionsOf(i).reduce((m, x) => m + passes(x), 0);
      // A region other than `seeded` runs its body once per element or
      // sample: with a pass in it, the bound of JavaScript is `unbounded`.
      if (
        i.k === 'region' &&
        i.op !== 'seeded' &&
        inner > 0 &&
        unbounded !== budget
      )
        return n + unbounded;
      if (i.k !== 'loop') return n + inner;
      const [lo, hi] = [i.lo, i.hi].map((v) => def.get(v));
      const count =
        lo?.k === 'const' && hi?.k === 'const'
          ? Math.max(0, Number(hi.value.value) - Number(lo.value.value) + 1)
          : i.passes === true
            ? unbounded
            : budget;
      return n + (count === 0 ? 0 : count * (1 + inner));
    }, 0);
    memo.set(r, total);
    return total;
  };
  return passes(entryOf(p).body);
}

/** Cycles among the emitted functions, or among their sources when
 *  specializations of one user function share storage. */
export function recursiveFunctions(
  functions: readonly IRFunction[],
  by: 'name' | 'source' = 'name'
): Set<string> {
  const sources =
    by === 'source'
      ? new Map(functions.map((f) => [f.name, f.source ?? f.name]))
      : undefined;
  const key = (name: string) => sources?.get(name) ?? name;
  const callees = new Map<string, Set<string>>();
  const calls = (r: Region, into: Set<string>): void => {
    for (const i of r.body) {
      if (i.k === 'call') into.add(key(i.fn));
      for (const child of regionsOf(i)) calls(child, into);
    }
  };
  for (const f of functions) {
    const name = key(f.name);
    const edges = callees.get(name) ?? new Set<string>();
    calls(f.body, edges);
    callees.set(name, edges);
  }
  const cyclic = new Set<string>();
  for (const [name, edges] of callees) {
    const seen = new Set<string>();
    const pending = [...edges];
    while (pending.length > 0) {
      const g = pending.pop()!;
      if (g === name) {
        cyclic.add(name);
        break;
      }
      if (seen.has(g)) continue;
      seen.add(g);
      pending.push(...(callees.get(g) ?? []));
    }
  }
  return cyclic;
}

/**
 * Makes a program: the entry, whose parameters are added as the lowering
 * reads the inputs, and the functions of `define()`. A region is open while
 * its instructions are emitted: `emit()` appends to the innermost open
 * region. A constant, and a pure operation on the same operands, is made
 * once while its region is open (`Range(1, n) + Range(1, n)` has one
 * length).
 */
export class Builder {
  readonly types: IRType[] = [];
  /** The value of each constant. */
  readonly constants = new Map<V, Constant>();
  /** The names whose engine value is a literal of the program. */
  readonly captures = new Set<string>();
  /** The instruction of each `op` value. */
  readonly defs = new Map<V, Instr & { k: 'op' }>();
  /** The instruction of each value of an instruction that is not an `op`
   *  (`list`, `if`, `loop`, `call`, `region`, `const`). */
  readonly producers = new Map<V, Instr>();
  /** The sign of each input that its declared type proves (`Program`). */
  readonly signs = new Map<V, Sign>();
  readonly functions: IRFunction[] = [];
  private open: Region[] = [];
  private readonly paramNames: string[] = [];
  private readonly lengthOf: boolean[] = [];
  private readonly widthOf: boolean[] = [];
  private readonly partOf: (number | undefined)[] = [];
  private readonly made = new Map<string, { v: V; region: Region }>();
  /** The number of effectful instructions emitted so far. */
  effects = 0;
  /** The number of those that read the host's text (`compile()`'s `vars`):
   *  `changes()` leaves them out. */
  reads = 0;
  /** The instructions emitted so far that are not pure (that can throw,
   *  not terminate or have an effect), in the order of their emission. */
  readonly impure: Instr[] = [];
  /** The number of positional parameters of the entry. */
  positional = 0;
  /** The entry is a root function literal. */
  literal = false;
  /** Called with each instruction before it is emitted: the lowering
   *  refuses there an instruction that reads a value it must not read (a
   *  sum, `sumGuard()` of `lower.ts`). */
  check?: (i: Instr) => void;

  constructor(
    private readonly pure: (op: string) => boolean,
    private readonly effect: (i: Instr) => Effect,
    private readonly hostRead: (i: Instr) => boolean = () => false
  ) {}

  /** The number of effectful instructions emitted so far that are not a
   *  read of the host's text. A list operator that declines an effect in an
   *  element, because the interpreter evaluates fewer elements, compares
   *  it: such a read gives the same value at each element, as the
   *  interpreter's one value of the name (`lower-lists.ts`). */
  changes(): number {
    return this.effects - this.reads;
  }

  /** The counts `effects` and `reads`, which `restore()` sets back, so
   *  that the instructions of a region that is not emitted are not
   *  counted. */
  mark(): readonly [number, number] {
    return [this.effects, this.reads];
  }

  restore([effects, reads]: readonly [number, number]): void {
    this.effects = effects;
    this.reads = reads;
  }

  newValue(type: IRType): V {
    this.types.push(type);
    return this.types.length - 1;
  }

  typeOf(v: V): IRType {
    return this.types[v];
  }

  current(): Region {
    return this.open[this.open.length - 1];
  }

  isOpen(r: Region): boolean {
    return this.open.includes(r);
  }

  /** `v` is a parameter of an open region (an input that the entry reads
   *  where it is first read is one). */
  isOpenParam(v: V): boolean {
    return this.open.some((r) => r.params.includes(v));
  }

  /** `v` is a parameter of the entry: an input that the host gives. */
  isEntryParam(v: V): boolean {
    return this.open[0]?.params.includes(v) === true;
  }

  /** The program whose entry body is the region made by `f`; when `f`
   *  gives several values, the entry returns the array of them (`tuple`). */
  program(f: () => V | V[]): Program {
    let tuple = false;
    const body = this.region([], () => {
      const v = f();
      tuple = Array.isArray(v);
      return Array.isArray(v) ? v : [v];
    });
    const results = body.yields.map((y) => this.typeOf(y));
    const main: IRFunction = {
      name: 'main',
      paramNames: this.paramNames,
      lengthOf: this.lengthOf,
      ...(this.widthOf.some((w) => w) ? { widthOf: this.widthOf } : {}),
      ...(this.partOf.some((j) => j !== undefined)
        ? { partOf: this.partOf }
        : {}),
      positional: this.positional,
      literal: this.literal,
      ...(tuple ? { tuple } : {}),
      body,
      results,
    };
    return {
      types: this.types,
      functions: [main, ...this.functions],
      entry: 'main',
      captures: [...this.captures],
      ...(this.signs.size > 0 ? { signs: this.signs } : {}),
    };
  }

  /** The function `fn`, whose body `f` makes with no other region open (a
   *  value of the caller is not visible in it). The instructions of the
   *  body are not counted in `effects` and `impure`: they are not the
   *  caller's, which counts the call by the function's effect. */
  define(fn: IRFunction, f: () => V[]): void {
    const [open, counts, impure] = [this.open, this.mark(), this.impure.length];
    this.open = [fn.body];
    try {
      fn.body.yields = f();
    } finally {
      this.open = open;
      this.restore(counts);
      this.impure.length = impure;
    }
    this.functions.push(fn);
  }

  /** Run `f` with a new open region; `f` returns the region's yields. */
  region(params: V[], f: () => V[]): Region {
    const r: Region = { params, body: [], yields: [] };
    this.open.push(r);
    try {
      r.yields = f();
    } finally {
      this.open.pop();
    }
    return r;
  }

  /** Run `f` with the closed region `r` open again, innermost: a join
   *  appends to an arm. */
  reopen<T>(r: Region, f: () => T): T {
    this.open.push(r);
    try {
      return f();
    } finally {
      this.open.pop();
    }
  }

  emit(i: Instr): void {
    this.check?.(i);
    const effect = this.effect(i);
    if (effect === 'effectful') {
      this.effects++;
      if (this.hostRead(i)) this.reads++;
    }
    if (effect !== 'pure') this.impure.push(i);
    if (i.k === 'op') this.defs.set(i.out, i);
    else for (const o of outsOf(i)) this.producers.set(o, i);
    this.current().body.push(i);
  }

  /** A parameter of the entry: the input `name`, its length (with `width`,
   *  the length of its first row), or its part of the index `part`. */
  param(
    name: string,
    type: IRType,
    lengthOf = false,
    part?: number,
    width = false
  ): V {
    const v = this.newValue(type);
    this.open[0].params.push(v);
    this.paramNames.push(name);
    this.lengthOf.push(lengthOf);
    this.widthOf.push(width);
    this.partOf.push(part);
    return v;
  }

  /** The operation `op` in the entry body, before the instruction being
   *  made: the read of an input (`text.in`), which every later read uses,
   *  or a pure fact of an input (`rows.width`), which a later `op()` of
   *  the same operands is. Not counted in `effects` and `impure`. */
  entryOp(op: string, args: V[], type: IRType): V {
    const out = this.newValue(type);
    const i: Instr & { k: 'op' } = { k: 'op', out, op, args };
    this.check?.(i);
    this.defs.set(out, i);
    this.open[0].body.push(i);
    if (this.pure(op))
      this.made.set(`o ${op} ${args}`, { v: out, region: this.open[0] });
    return out;
  }

  /** The value of `key` made by `make()` once while its region is open. */
  private once(key: string, make: () => V): V {
    const m = this.made.get(key);
    if (m !== undefined && this.isOpen(m.region)) return m.v;
    const v = make();
    this.made.set(key, { v, region: this.current() });
    return v;
  }

  /** `inexact`: the mark of a real literal (`Literal`). */
  constant(value: Constant, lane: Lane, inexact?: number): V {
    return this.once(literalKey({ lane, value, inexact }), () => {
      const out = this.newValue(scalarType(lane));
      this.constants.set(out, value);
      const literal = (
        inexact === undefined ? { lane, value } : { lane, value, inexact }
      ) as Literal;
      this.emit({ k: 'const', out, value: literal });
      return out;
    });
  }

  op(op: string, args: V[], type: IRType): V {
    const make = () => {
      const out = this.newValue(type);
      this.emit({ k: 'op', out, op, args });
      return out;
    };
    // Two function values (`IRType.engine`) are two values: the lowering
    // reads the expression from the type of the value.
    const engine = type.engine === undefined ? '' : ` e${type.engine}`;
    return this.pure(op) ? this.once(`o ${op} ${args}${engine}`, make) : make();
  }

  emptyListOf(element: IRType): V {
    return this.list(
      [],
      withShape(element, [{ v: this.constant(0, 'integer') }])
    );
  }

  list(args: V[], type: IRType): V {
    const out = this.newValue(type);
    this.emit({ k: 'list', out, args });
    return out;
  }

  /** The list of the number literals `values` (`Instr` `numbers`), of the
   *  lane `lane`. */
  numbers(values: readonly number[], lane: 'real' | 'integer'): V {
    const out = this.newValue({ lane, shape: [values.length] });
    this.emit({ k: 'numbers', out, values });
    return out;
  }
}

//
// The def-use index, shared by the passes and the printers
//

export type UseIndex = {
  /** The number of reads of each value, yields included. */
  readonly uses: Map<V, number>;
  /** The instruction that defines each value (absent for a parameter). */
  readonly def: Map<V, Instr>;
};

export function useIndex(p: Program): UseIndex {
  const uses = new Map<V, number>();
  const def = new Map<V, Instr>();
  const count = (v: V) => uses.set(v, (uses.get(v) ?? 0) + 1);
  const walk = (r: Region) => {
    for (const i of r.body) {
      for (const o of outsOf(i)) def.set(o, i);
      argsOf(i).forEach(count);
      regionsOf(i).forEach(walk);
    }
    r.yields.forEach(count);
  };
  for (const f of p.functions) walk(f.body);
  return { uses, def };
}

/**
 * Maker indices whose zero-filled real arrays never leave cell operations.
 * Count direct receivers against all uses, including yields, loop arguments
 * and calls. After inlining, every copy of a site must pass the same test.
 */
export function privateZeroFills(p: Program): ReadonlySet<number> {
  const { uses, def } = useIndex(p);
  const receivers = new Map<V, number>();
  for (const i of def.values()) {
    if (i.k !== 'op') continue;
    if (i.op !== 'arr.len' && i.op !== 'arr.get' && i.op !== 'arr.set')
      continue;
    const a = i.args[0];
    receivers.set(a, (receivers.get(a) ?? 0) + 1);
  }

  const sites = new Set<number>();
  const excluded = new Set<number>();
  for (const i of def.values()) {
    if (i.k !== 'op' || i.op !== 'arr.from.fill') continue;
    const fill = def.get(i.args[0]);
    const site = def.get(i.args[2]);
    if (site?.k !== 'const' || typeof site.value.value !== 'number')
      return new Set();
    const k = site.value.value;
    if (
      p.types[i.out].array?.cell === 'real' &&
      fill?.k === 'const' &&
      Object.is(fill.value.value, 0) &&
      receivers.get(i.out) === uses.get(i.out)
    )
      sites.add(k);
    else excluded.add(k);
  }
  for (const k of excluded) sites.delete(k);
  return sites;
}

/** A private array filled from one end, reading the previous cell before
 *  storing the next. The stored values can supply that read on a target
 *  with private, unrounded real cells. Keep the original read in the IR:
 *  a host hook can require visible storage at run time. */
export function cellRecurrences(
  loop: Instr & { k: 'loop' },
  region: Region,
  { def }: UseIndex,
  sites: ReadonlySet<number>
): { array: V; read: V; seed: V; store: V }[] {
  if (
    !sites.size ||
    loop.parallel ||
    loop.window ||
    loop.init.length ||
    !loop.passes ||
    loop.body.body.some((x) => regionsOf(x).length)
  )
    return [];
  const literal = (v: V) => {
    const x = def.get(v);
    return x?.k === 'const' ? x.value.value : undefined;
  };
  const args = (v: V, op: string) => {
    const x = def.get(v);
    return x?.k === 'op' && x.op === op ? x.args : undefined;
  };
  // For a private allocation n is a positive machine count. Traversing
  // 2..n or (n-1)..1 by unit steps visits only valid one-based cells.
  const hi = args(loop.hi, 'sub.int');
  if (literal(loop.lo) !== 0 || !hi || literal(hi[1]) !== 1) return [];
  const range = args(hi[0], 'rangecount');
  if (!range) return [];
  const [start, end, step] = range;
  const forward = literal(step) === 1;
  let n = end;
  if (forward) {
    if (literal(start) !== 2) return [];
  } else {
    const last = args(start, 'add.int');
    if (
      literal(step) !== -1 ||
      literal(end) !== 1 ||
      !last ||
      literal(last[1]) !== -1
    )
      return [];
    n = last[0];
  }
  // A direct write before the loop seeds the first read. Stop at a
  // nested region that could write again. Private receivers never escape.
  const seeds = new Map<V, Instr>();
  for (let j = region.body.indexOf(loop) - 1; j >= 0; j--) {
    const x = region.body[j];
    if (regionsOf(x).length) break;
    if (x.k === 'op' && x.op === 'arr.set' && !seeds.has(x.args[0]))
      seeds.set(x.args[0], x);
  }
  const k = loop.body.params[0];
  const stores = new Map<V, Instr | null>();
  const result = [];
  for (const x of loop.body.body) {
    if (x.k !== 'op' || x.op !== 'arr.set') continue;
    const a = x.args[0];
    stores.set(a, stores.has(a) ? null : x);
  }
  for (const x of loop.body.body) {
    if (x.k !== 'op') continue;
    const a = x.args[0];
    if (x.op === 'arr.set') stores.delete(a);
    if (x.op !== 'arr.get') continue;
    const store = stores.get(a);
    if (store?.k !== 'op') continue;
    const fill = args(a, 'arr.from.fill');
    if (!fill || fill[1] !== n) continue;
    const site = literal(fill[2]);
    if (typeof site !== 'number' || !sites.has(site)) continue;
    const at = args(store.args[1], 'add.int');
    const prev = args(x.args[1], 'add.int');
    if (
      !at ||
      at[0] !== start ||
      !prev ||
      prev[0] !== store.args[1] ||
      literal(prev[1]) !== (forward ? -1 : 1)
    )
      continue;
    if (forward) {
      if (at[1] !== k) continue;
    } else {
      const offset = args(at[1], 'mul.int');
      if (!offset || offset[0] !== k || literal(offset[1]) !== -1) continue;
    }
    const seed = seeds.get(a);
    if (seed?.k !== 'op') continue;
    if (forward ? literal(seed.args[1]) === 1 : seed.args[1] === n)
      result.push({ array: a, read: x.out, seed: seed.out, store: store.out });
  }
  return result;
}

/** A final ListFrom can return the storage of a complete private scan.
 *  The five receiver uses are the seed, the preceding read, the store,
 *  the count and the copy read. Together they rule out observing a hole
 *  or overwriting a cell after the scan. */
export function scanOutput(
  f: IRFunction,
  index: UseIndex,
  sites: ReadonlySet<number>
): { array: V; copy: Instr } | undefined {
  const r = f.body;
  const copy = r.body.at(-1);
  if (
    f.tuple ||
    copy?.k !== 'region' ||
    copy.op !== 'build' ||
    r.yields.length !== 1 ||
    r.yields[0] !== copy.outs[0]
  )
    return undefined;
  const { def, uses } = index;
  const count = def.get(copy.args[0]);
  if (count?.k !== 'op' || count.op !== 'arr.len') return undefined;
  const array = count.args[0];
  if (uses.get(array) !== 5) return undefined;
  const inner = copy.regions[0];
  const [at, read] = inner.body;
  if (
    inner.body.length !== 2 ||
    at.k !== 'op' ||
    at.op !== 'add.int' ||
    at.args[0] !== inner.params[0] ||
    read.k !== 'op' ||
    read.op !== 'arr.get' ||
    read.args[0] !== array ||
    read.args[1] !== at.out ||
    inner.yields[0] !== read.out
  )
    return undefined;
  const one = def.get(at.args[1]);
  if (one?.k !== 'const' || one.value.value !== 1) return undefined;
  for (const i of r.body) {
    if (i.k !== 'loop') continue;
    for (const scan of cellRecurrences(i, r, index, sites)) {
      // Both writes may convert to a machine number at the assignment.
      // No expression may depend on the unconverted assignment result.
      if (scan.array === array && !uses.get(scan.seed) && !uses.get(scan.store))
        return { array, copy };
    }
  }
  return undefined;
}

/** Private buffers of a function called directly in a serial loop.
 *  Each top-level fill runs at most once per call. Its scan must finish
 *  before any read other than the preceding cell in that scan. */
export function scanScratch(
  p: Program,
  index: UseIndex,
  sites: ReadonlySet<number>
): Map<string, V[]> {
  const repeated = new Set<string>();
  for (const f of p.functions)
    for (const i of f.body.body)
      if (i.k === 'loop' && !i.parallel && !i.window)
        for (const call of i.body.body)
          if (call.k === 'call') repeated.add(call.fn);

  const slots = new Map<string, V[]>();
  for (const f of p.functions) {
    if (!f.source || !repeated.has(f.name)) continue;
    const output = scanOutput(f, index, sites)?.array;
    const fills = new Set<V>();
    // Count all reads through the end of the scan, including reads
    // in nested regions. Later reads see only this call's stores.
    const soleRead = new Map<V, V | null>();
    const buffers: V[] = [];
    const reads = (i: Instr) => {
      if (i.k === 'op' && i.op === 'arr.get')
        soleRead.set(i.args[0], soleRead.has(i.args[0]) ? null : i.out);
      for (const r of regionsOf(i)) r.body.forEach(reads);
    };
    for (const i of f.body.body) {
      if (i.k === 'op' && i.op === 'arr.from.fill') fills.add(i.out);
      reads(i);
      if (i.k !== 'loop') continue;
      for (const { array, read } of cellRecurrences(i, f.body, index, sites))
        if (
          fills.has(array) &&
          array !== output &&
          soleRead.get(array) === read
        )
          buffers.push(array);
    }
    if (buffers.length) slots.set(f.name, buffers);
  }
  return slots;
}
