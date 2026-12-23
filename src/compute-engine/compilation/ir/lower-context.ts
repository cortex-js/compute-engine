/**
 * What the three files of the lowering share: the `Decline` of a program
 * out of scope, the frames of names, and the operations of the walk that
 * `lower-lists.ts` and `lower-functions.ts` call (`Lowering`).
 */

import { recordKey } from '../../scoped-registry.js';
import type {
  BoxedValueDefinition,
  Expression,
  FunctionInterface,
  IComputeEngine,
  Scope,
} from '../../global-types.js';
import type {
  ListType,
  RecordType,
  TupleType,
  Type,
  TypeReference,
} from '../../../common/type/types.js';
import { typesOverlap } from '../../../common/type/reduce.js';
import { isSubtype } from '../../../common/type/subtype.js';
import type { CompileDiagnosticKind } from '../types.js';
import {
  isNumericScalarType,
  resolveTypeAlias,
} from '../../../common/type/utils.js';
import {
  isDictionary,
  isExpression,
  isFunction,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import type {
  Assigned,
  Builder,
  FieldType,
  IRType,
  Lane,
  Region,
  SumKind,
  V,
} from './ir.js';
import { scalarType, sumArm, sumOf } from './ir.js';
import type { TrigPlan } from '../../numerics/oscillatory-quadrature.js';
import type { RealLaneFacts } from './dividends.js';
import type { OperatorRow } from './operators.js';
import { STANDARD_LIBRARIES } from '../../library/library.js';
import { isActivatedDefinition } from '../../boxed-expression/ambient-chain.js';
import { referencesInForce } from '../references.js';
import { literalOfBinding, replacedCallee } from '../replaced-callees.js';

/** `fold: false` (the `constantFold: false` option of the profile `ir`):
 *  no closed sub-expression is evaluated with `N()`. `mode: 'complex'`: a
 *  row that can leave the reals takes its complex signature unless its
 *  operands prove a real value (`OperatorRow.leaves`). `mode: 'bigint'`:
 *  every number is an integer, exact at any size (a closed node is the
 *  exact value of `evaluate()`); a real or complex value declines.
 *  `mode: 'interval'`: `'strict'`, with a real literal whose double is not
 *  its value marked `inexact`, and `x^(p/q)` of a literal rational `p/q`
 *  lowered as `Root(x, q)^p`. `iterationBudget`:
 *  a `Sum` or a `Product` of more passes than it is NaN (a list of NaN of
 *  the term's length for a list term). */
export type LowerOptions = {
  readonly fold?: boolean;
  readonly mode?: 'strict' | 'complex' | 'bigint' | 'interval';
  readonly iterationBudget?: number;
  /** The `vars` option: a name read as the host's text (`hostVarOp()`). */
  readonly vars?: readonly string[];
  /** The names of `vars` whose text reads the inputs object
   *  (`readsVarsObject()`): a function body reads one as an input. */
  readonly objectVars?: readonly string[];
  /** The text of each `vars` name, for the closed form of an integral
   *  (`integralClosedForm()`). */
  readonly varsTexts?: Readonly<Record<string, string>>;
  /** `false` (GLSL): a list parameter of a user function of no stated
   *  length takes the stated length of its argument at the first call. */
  readonly runtimeLengths?: boolean;
  /** A `Sum` or a `Product` of constant bounds of at most this many passes
   *  is written out, its body lowered once per index (`aggregate()` of
   *  `lower-lists.ts`). Default 0: none. */
  readonly unrollSums?: number;
  /** With `runtimeLengths`: a build, a `Range` or a reduction over a list
   *  of a constant length of at most this many elements is written out
   *  (`README.md`, "Lists", the short lists). Default 0: none. */
  readonly unrollBuilds?: number;
  /** Called when a sum or a short list starts an attempt to be written
   *  out (`sliceProgram()` lowers the loops again only after one). */
  readonly attempted?: () => void;
  /** The JavaScript target, not the interval mode: the lowerings that only
   *  JavaScript spells, such as the numeric derivative of a derivative with
   *  no closed form and the string lane. */
  readonly javascript?: boolean;
  /** The GLSL target: an array is an input that the code reads
   *  (`lower-arrays.ts`). */
  readonly glsl?: boolean;
  /** JavaScript (not the interval mode) and GLSL: the closed form of a
   *  definite integral in place of the quadrature. */
  readonly closedIntegrals?: boolean;
  /** JavaScript, whose runtime has a quadrature (GLSL has none): where the
   *  closed form of an integral is NaN, the quadrature runs. Without it,
   *  the closed form is the value alone. */
  readonly quadrature?: boolean;
};

export type Fn = Expression & FunctionInterface;

/** The diagnostic code of a decline whose reason has a code of its own
 *  (`CompileDiagnostic`, `../diagnostics.ts`), and its kind when it is not
 *  `'capability'`. A decline with none is `'outside-profile'`
 *  (`sliceError()`, `adapter.ts`). For a value whose type is not the type
 *  that its place requires, `expected` and `actual` are the two types as
 *  `typeToString()` writes them (`CompileDiagnostic`). */
export type DeclineReason = {
  readonly code: string;
  readonly kind?: CompileDiagnosticKind;
  readonly expected?: string;
  readonly actual?: string;
};

/** A sub-expression whose static type is `error`. */
export const STATIC_TYPE_ERROR: DeclineReason = {
  code: 'static-type-error',
  kind: 'correctness',
};

/** A value whose shape is not settled at compile time (rules R1 to R6 of
 *  "Shapes are settled at compile time", `docs/COMPILATION-MODEL.md`). */
export const UNSETTLED_SHAPE: DeclineReason = { code: 'unsettled-shape' };

/** A mode that the target does not offer. */
export const UNSUPPORTED_MODE: DeclineReason = { code: 'unsupported-mode' };

/** A complex value bound where a real one is declared. */
export const LANE_MISMATCH: DeclineReason = {
  code: 'lane-mismatch',
  kind: 'correctness',
};

/** The reason `base` (`LANE_MISMATCH` by default) with the type `expected`
 *  of the place and the type `actual` of the value. */
export function typeMismatch(
  expected: string,
  actual: string,
  base: DeclineReason = LANE_MISMATCH
): DeclineReason {
  return { ...base, expected, actual };
}

/** The reason of a decline with no code of its own (`'outside-profile'`),
 *  for `typeMismatch()`. */
export const OUTSIDE_PROFILE: DeclineReason = { code: 'outside-profile' };

/** In the bigint mode, a node that is not on the integer lane. */
export const BIGINT_LANE: DeclineReason = { code: 'bigint-lane' };

/** A value that can be `Nothing` where the code needs a value. */
export const POSSIBLE_NOTHING: DeclineReason = { code: 'possible-nothing' };

/** A program that the slice does not compile: the text of the node, its
 *  head (when it is a function), the cause, the code of the cause when
 *  it has one, and the node (`decline()`). */
export class Decline extends Error {
  constructor(
    readonly node: string,
    readonly cause: string,
    readonly head?: string,
    readonly reason?: DeclineReason,
    readonly expr?: Expression
  ) {
    super(`${node}: ${cause}`);
    this.name = 'Decline';
  }
}

/** A decline that `lowerWide()` answers with another lowering of the whole
 *  program, which knows what this one found. An attempt at one form of a
 *  node (`trial()` of `lower.ts`) rethrows it. */
export abstract class LowerAgain extends Decline {
  constructor(d: Decline) {
    super(d.node, d.cause, d.head, d.reason, d.expr);
  }
}

/** A literal given to a user function reaches a function of the host
 *  (`engineArgument()` of `lower.ts`): `lowerWide()` lowers the program
 *  again with every such literal also given as a value of the engine, with
 *  the checks and the record of compiled code that the host needs. */
export class NeedsHostFunctions extends LowerAgain {}

/** A local or a parameter of the code that a function literal given to a
 *  user function reads (`Lowering.closures`): its name and definition where
 *  the literal is written, a read of it, and its value at the call. */
export type Capture = {
  readonly name: string;
  readonly definition: object;
  readonly op: Expression;
  readonly v: V;
};

/** The decline of a real written to an inferred integer scalar or a list local written in place whose
 *  integer lane comes from its value (`listWrite()` of `lower-assignments.ts`), or of
 *  reals written to a local that holds a list of lists of run-time length
 *  of integers (`assign()`): `lower()` lowers the program again with the
 *  local of the declaration `declaration` on the real lane, as the
 *  interpreter widens the list. For a colour local, `marked` is the
 *  widening that keeps the local in its space, marked `mixed` (a loop
 *  writes it with a `mixed` colour of the same space, CE-2292); without
 *  it, the local is held in OKLCh. */
export class WidenList extends LowerAgain {
  constructor(
    d: Decline,
    readonly declaration: Expression,
    readonly marked = false
  ) {
    super(d);
  }
}

/** The constant length of the list result of each recursive user function
 *  whose signature states none: by its binding, then by its `laneKey()`. */
export type ResultLengths = ReadonlyMap<object, ReadonlyMap<string, number>>;

/** The decline of a user function whose body is a list of the constant
 *  length `length`, where its recursive call took the declared list of a
 *  run-time length (`define()` of `lower-functions.ts`): `lower()` lowers
 *  the program again with that length as the one of the result
 *  (`ResultLengths`). `key` and `lane` name the function. */
export class SettleLength extends LowerAgain {
  constructor(
    d: Decline,
    readonly key: object,
    readonly lane: string,
    readonly length: number
  ) {
    super(d);
  }
}

/** A program whose inputs `names` have the type `unknown` or `any`: the
 *  adapters refuse it with the diagnostic `untyped-input`
 *  (`sliceError()`). */
export class UntypedInputs extends Decline {
  constructor(readonly names: string[]) {
    super(
      'program',
      names.length === 1
        ? `the input \`${names[0]}\` has no type`
        : `the inputs \`${names.join('`, `')}\` have no type`
    );
  }
}

/** The class of shape of the values of `t` (`'scalar'`, `'boolean'`,
 *  `'string'`, `'list'`, `'tuple'`), or `undefined` when its values can
 *  have more than one, or another (`any`, `value`, `broadcastable<real>`,
 *  a union of a list and a scalar, a set, …). */
function shapeClass(t: Type): string | undefined {
  const r = resolveTypeAlias(t);
  if (isNumericScalarType(r)) return 'scalar';
  if (r === 'boolean' || r === 'string') return r;
  if (typeof r === 'string') return undefined;
  if (r.kind === 'tuple') return 'tuple';
  if (r.kind === 'value') return typeof r.value;
  if (r.kind === 'list') return 'list';
  if (r.kind !== 'union') return undefined;
  const classes = new Set(r.types.map(shapeClass));
  return classes.size === 1 ? [...classes][0] : undefined;
}

/** Whether the shape of a value of the declared type `t` is not settled at
 *  compile time (rules R1 to R6 of "Shapes are settled at compile time",
 *  `docs/COMPILATION-MODEL.md`): `t` is `any`, `unknown`, `value`,
 *  `expression`, `broadcastable<…>`, a bare collection, or a collection
 *  whose elements are of such a type or of a union of several classes of
 *  shapes (`list<number | tensor>`). A union of shapes at the top
 *  (`list<real> | real`) is not: it is a declaration of one shape per
 *  member (rule R6), not an unsettled shape. */
export function hasUnsettledShape(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string')
    return [
      'any',
      'unknown',
      'value',
      'expression',
      'list',
      'collection',
      'indexed_collection',
    ].includes(r);
  if (r.kind === 'broadcastable') return true;
  if (
    r.kind === 'list' ||
    r.kind === 'collection' ||
    r.kind === 'indexed_collection'
  )
    return (
      hasUnsettledShape(r.elements) || shapeClass(r.elements) === undefined
    );
  return false;
}

/** A union of scalar types of two or more of the kinds that a sum tells
 *  apart (`sumArm()` of `ir.ts`; CE-2563): real numbers, booleans and
 *  strings (`integer | boolean`, `real | string`). A value of such a type
 *  is a sum on JavaScript, or a value of one of the kinds. */
export function isScalarSum(t: Type): boolean {
  return declaredSum(t, 'scalar') !== undefined;
}

/** Test a positional tuple arm. Length distinguishes arities. Only a
 *  competing list needs the private tuple tag. */
export function tupleArmTest(b: Builder, v: V, width?: number): V {
  const bool = scalarType('boolean');
  const t = b.types[v];
  const list = t.arms!.some((a) => sumArm(a) === 'list');
  if (width === undefined)
    return b.op(list ? 'sum.is.tuple' : 'sum.is.list', [v], bool);
  const n = b.constant(width, 'integer');
  if (!t.mayMiss && t.arms!.every((a) => a.head === 'Tuple')) {
    const length = b.op('sum.length', [v], scalarType('integer'));
    return b.op('eq', [length, n], bool);
  }
  const sized = b.op('sum.is.width', [v, n], bool);
  return list
    ? b.op('and', [b.op('sum.is.tuple', [v], bool), sized], bool)
    : sized;
}

const sumScalarLane = (t: Type) =>
  (['integer', 'real', 'boolean', 'string'] as const).find((k) =>
    isSubtype(t, k)
  );

/** Project a declared union onto the kinds a JavaScript sum can distinguish.
 *  A function result or accumulator may also contain one flat list of scalars.
 *  Its body still has to supply an ordinary array and prove the declaration. */
export function declaredSum(
  t: Type,
  policy: 'scalar' | 'result'
): IRType | undefined {
  if (typeof t !== 'object' || t.kind !== 'union') return undefined;
  const lists =
    policy === 'result'
      ? t.types.filter(
          (x): x is ListType => typeof x === 'object' && x.kind === 'list'
        )
      : [];
  if (lists.length > 1) return undefined;
  const list = lists[0];
  let numeric: 'integer' | 'real' | undefined;
  let hasBoolean = false;
  let hasString = false;
  let count = 0;
  for (const member of t.types) {
    if (member === list) continue;
    // Scalar declarations require a unique classification. Results with a
    // list use the first matching lane (`never` belongs to every kind).
    if (isSubtype(member, 'real')) {
      if (numeric !== 'real')
        numeric = isSubtype(member, 'integer') ? 'integer' : 'real';
      count++;
      if (list) continue;
    }
    if (isSubtype(member, 'boolean')) {
      hasBoolean = true;
      count++;
      if (list) continue;
    }
    if (isSubtype(member, 'string')) {
      hasString = true;
      count++;
    }
  }
  if (count + lists.length !== t.types.length) return undefined;
  const arms: FieldType[] = [];
  if (numeric) arms.push(scalarType(numeric));
  if (hasBoolean) arms.push(scalarType('boolean'));
  if (hasString) arms.push(scalarType('string'));
  if (list) {
    const d = list.dimensions;
    // A plain list or an open vector carries its length in the array.
    // A tensor of unknown rank does not prove a flat list.
    if (d === null || (d && d.length !== 1)) return undefined;
    const width = d?.[0] ?? -1;
    if (width !== -1 && !(width > 0)) return undefined;
    const lane = sumScalarLane(list.elements);
    if (!lane) return undefined;
    arms.push({
      lane,
      shape: [width === -1 ? 'carried' : width],
    });
  }
  return arms.length < 2 ? undefined : { lane: 'sum', shape: [], arms };
}

/** The candidate representation of a fold's inferred accumulator. Named
 *  tuple alternatives need their constructor keys and exact field layouts
 *  before the first step. The loop checks both the seed and the step. */
export function foldSum(t: Type): IRType | undefined {
  if (typeof t !== 'object' || t.kind !== 'union') return undefined;
  const simple = declaredSum(t, 'result');
  if (simple) return simple;
  let result: IRType | undefined;
  for (const arm of t.types) {
    if (typeof arm !== 'object' || arm.kind !== 'reference') return undefined;
    const body = tupleBody(arm);
    const names = recordNames(arm);
    if (!body || !names) return undefined;
    const fields: IRType[] = [];
    for (const field of body) {
      const lane = sumScalarLane(field.type);
      if (!lane) return undefined;
      fields.push(scalarType(lane));
    }
    const record: IRType = {
      lane: 'record',
      shape: [],
      nominal: recordKey(arm),
      names,
      fields,
    };
    result = result ? sumOf(result, record) : record;
    if (!result) return undefined;
  }
  return result?.lane === 'sum' ? result : undefined;
}

/** Whether the declared type `t` of a parameter settles no shape: an
 *  unsettled type (`hasUnsettledShape()`), or a union of such types and
 *  tuples with at least one of the first (`collection<any> | tuple`, the
 *  type that the document preparation infers for a parameter read as a
 *  point). A union with a scalar or a settled list member
 *  (`real | list`, `real | list<real>`) is a declared union of shapes,
 *  which declines (R4). */
export function settlesNoShape(t: Type): boolean {
  if (hasUnsettledShape(t)) return true;
  const r = resolveTypeAlias(t);
  if (typeof r !== 'object' || r.kind !== 'union') return false;
  const tuple = (u: Type) => {
    const v = resolveTypeAlias(u);
    return v === 'tuple' || (typeof v === 'object' && v.kind === 'tuple');
  };
  return (
    r.types.some((u) => hasUnsettledShape(u)) &&
    r.types.every((u) => hasUnsettledShape(u) || tuple(u))
  );
}

/** Whether `t` is `unknown` or `any`, after the transparent aliases that
 *  name it (`resolveTypeAlias()`). */
export function isUntyped(t: Type): boolean {
  const r = resolveTypeAlias(t);
  return r === 'unknown' || r === 'any';
}

/** Whether `t` is `dictionary` or `dictionary<T>`, after the transparent
 *  aliases that name it: a type that states no key, whose value is a
 *  record of the IR by the type of that value (CE-2580). */
export function isDictionaryType(t: Type): boolean {
  const r = resolveTypeAlias(t);
  return (
    r === 'dictionary' || (typeof r === 'object' && r.kind === 'dictionary')
  );
}

/** The definition `def` of the operator `name` has a `compile` handler
 *  other than the one of the standard library's definition of `name` (a
 *  host that sets `ce.lookupDefinition('At').operator.compile`). The key
 *  `compileHelpers` throws when an operator is declared with it. */
export function hasOwnLowering(
  name: string,
  def: { compile?: unknown } | undefined
): boolean {
  if (def?.compile === undefined) return false;
  const standard = STANDARD_LIBRARIES.flatMap((l) => [l.definitions].flat())
    .map((t) => t?.[name] as { compile?: unknown } | undefined)
    .find((d) => d !== undefined);
  return def.compile !== standard?.compile;
}

/** The type of `x` where each parameter whose definition is in `parameters`
 *  has the type given there: of `n < 3` with `n` a `real`, `boolean`. A
 *  node is built again with a symbol of that type in place of the
 *  parameter; its other names keep their definitions. The static type of
 *  `x` when `x` reads no such parameter, when the name of one has another
 *  definition too (a callback in `x` binds the name again), or when the
 *  type found is not a subtype of the static type. */
export function typeGivenParameters(
  x: Expression,
  parameters: ReadonlyMap<object, Type>
): Type {
  const own = x.type.type;
  if (parameters.size === 0) return own;
  if (isSymbol(x))
    return (x.valueDefinition && parameters.get(x.valueDefinition)) ?? own;

  const given = new Map<string, Type>();
  const others = new Set<string>();
  const seen = new Set<Expression>();
  const visit = (y: Expression): void => {
    if (seen.has(y)) return;
    seen.add(y);
    if (isSymbol(y)) {
      const t = y.valueDefinition && parameters.get(y.valueDefinition);
      if (t === undefined || (given.get(y.symbol) ?? t) !== t)
        others.add(y.symbol);
      else given.set(y.symbol, t);
    } else if (isFunction(y)) y.ops.forEach(visit);
    else if (isDictionary(y)) y.values.forEach(visit);
  };
  visit(x);
  const names = [...given.keys()];
  if (names.length === 0 || names.some((name) => others.has(name))) return own;

  try {
    const ce = x.engine as unknown as IComputeEngine;
    const symbols = ce._inScope(ce.createScope(Object.fromEntries(given)), () =>
      Object.fromEntries(names.map((name) => [name, ce.symbol(name)]))
    );
    // A question about a type infers no type for the other names of `x`.
    const t = ce._resolveOnly(() => x.subs(symbols).type.type);
    return isUntyped(own) || isSubtype(t, own) ? t : own;
  } catch (error) {
    if (error instanceof Error && error.name === 'CancellationError')
      throw error;
    return own;
  }
}

/** The answer of the host's `compile` handler of `e` (`hasOwnLowering()`)
 *  on the target `language`: `undefined` when it defers, the expression it
 *  returns, or the cause of a decline (text, a call of the `compile`
 *  callback, a throw). The callback gives `'0'`, so that a handler that
 *  builds code text from its operands' code declines and does not see
 *  their code. `parameters`: the types of `Lowering.handlerTypes`, which
 *  `typeOf` reads for a parameter and for a node over it. `callType`: the
 *  type of a node that the lowering knows better than its static type
 *  (`answeredCallType` of `lower-functions.ts`). README, "Selecting the
 *  pipeline". */
export function handlerAnswer(
  e: Fn,
  parameters: ReadonlyMap<object, Type>,
  language: string,
  callType?: (x: Fn) => Type | undefined
): Expression | string | undefined {
  const own = `the definition of \`${e.operator}\` has a \`compile\` handler that returns code text, which 0.194.0 removed; return an Expression instead`;
  const handler = e.operatorDefinition?.compile;
  if (handler === undefined) return own;
  let asked = false;
  try {
    const r: unknown = handler(e.ops, () => ((asked = true), '0'), {
      language,
      typeOf: (x) =>
        (isFunction(x) ? callType?.(x) : undefined) ??
        typeGivenParameters(x, parameters),
    });
    if (!asked && (r == null || r === '')) return undefined;
    return !asked && isExpression(r) ? r : own;
  } catch (error) {
    if (error instanceof Error && error.name === 'CancellationError')
      throw error;
    return `the compile handler of \`${e.operator}\` throws: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** The text of `e`, at most about 120 characters (a shared tree can have
 *  a text of exponential length). */
export function text(e: Expression, budget = 120): string {
  if (!isFunction(e)) return e.toString().slice(0, budget);
  let s = `${e.operator}(`;
  for (const [i, op] of e.ops.entries()) {
    if (s.length >= budget) return s + '…)';
    s += (i > 0 ? ', ' : '') + text(op, budget - s.length);
  }
  return s + ')';
}

export function decline(
  e: Expression,
  cause: string,
  reason?: DeclineReason
): never {
  throw new Decline(
    text(e),
    cause,
    isFunction(e) ? e.operator : undefined,
    reason,
    e
  );
}

/** The binding of a name. `lane` is the declared lane of a local (of a
 *  `list` local, of its elements). A `constant` is a local that no `Assign`
 *  writes. A `list` is a list local that its block writes in place: `v` is
 *  the array that it owns, which its writes change (`README.md`, "Lists").
 *  `exact` is the number literal of a local that no `Assign` of its block
 *  writes. `whole`: a `local` that holds a list or point written
 *  whole (`Assign(L, value)`): the lengths of its shape after the first,
 *  which a write keeps, and the tuple mark of a list of points; `lane` is
 *  the lane of its elements; `widen`, the declaration of a list of integers
 *  of no stated type, which a real list written to it widens
 *  (`README.md`, "Lists"). `parts`: an `index` that is a tuple of tuples,
 *  the element of a `Loop` over a literal list of them (`loop()`), read
 *  only by `At` of a constant index; `v` is the index of the loop. */
export type Binding = {
  v: V;
  lane?: Lane;
  exact?: Expression;
  /** Lexical identity for a call through a parameter or a capture by
   *  a block-local helper. */
  parameter?: object;
  /** A local function of the block of the frame `owner`, written once
   *  (`bindHelper()` of `lower.ts`; CE-3496). `v` names the literal. Each
   *  call reads the captures of the literal again. */
  helper?: { readonly literal: Fn; readonly owner: Frame };
  /** Literal evidence for numeric search and formatting. Keep the
   *  original parameter even when an assignment rebinds the name. */
  numericLiteral?: {
    parameter: V;
    argument?: Expression;
    search: boolean;
    scales?: Set<number>;
  };
  /** Proof shared by all calls to this specialization, including back edges. */
  precision?: { definition: object; valid: boolean; used: boolean };
  /** An inferred integer local to lower again as real on a real write. */
  integerDeclaration?: Expression;
  role: 'input' | 'local' | 'constant' | 'index' | 'list';
  /** A local that only prepends text for StringJoin. */
  fragments?: boolean;
  whole?: {
    /** Record or variant layout shared by the loop parameter and all writes. */
    readonly element?: IRType;
    /** A numeric tuple is carried without a separate list length. */
    readonly tupleLength?: number;
    readonly inner: readonly number[];
    readonly points: boolean;
    readonly widen?: Expression;
  };
  parts?: readonly V[];
  /** A list of lists of a variable of the engine that the root function
   *  literal assigns (CE-1721), of this lane of elements: the host's rows
   *  (the lane `rows`) until a write, then the list of rank 2 written. */
  grid?: 'integer' | 'real';
  /** The carried accumulator of a `Reduce` by a function literal. */
  accumulator?: boolean;
  /** A local that holds a set of integers (`integerSet()` of `lower.ts`):
   *  the sorted list of its distinct elements, read only by `Union`,
   *  `Element`, `NotElement`, `Length` and `ListFrom`. */
  integerSet?: boolean;
  /** A local of the lane `rows` (CE-1736): the lane of the elements of
   *  the value that a loop carries (`rowsElements` of its parameter), and
   *  the declaration that `WidenList` puts on the real lane where a write
   *  gives reals. */
  rows?: {
    lane: 'integer' | 'real';
    declaration: Expression;
    declared?: boolean;
    /** A private copy with only scalar indexed writes. */
    owned?: boolean;
  };
  /** A local of the lane `record` that statements write whole (CE-1919):
   *  the type that a loop carries, of which each value written is a
   *  subtype (`looseRecord()` of `lower.ts`), and the declaration that
   *  `WidenList` makes drop the constants of its string fields where a
   *  write gives another one. */
  record?: FieldType;
  recordDeclaration?: Expression;
  /** A colour local: its declaration, `wide` when the local holds its
   *  colours in OKLCh, as a colour that can be of several spaces
   *  (`IRType.mixed`; a loop writes it with a colour of another space),
   *  and `marked` when it holds them in their space, marked `mixed` (a
   *  loop writes it with a `mixed` colour of the same space, CE-2292). */
  color?: { declaration: Expression; wide: boolean; marked: boolean };
  /** The allowed variants or scalar union of a writable local. Each
   *  assignment can narrow its current value. A loop can carry a nominal
   *  variant using all its allowed tags, but cannot carry a scalar union. */
  sum?: IRType;
  /** A list local whose elements are known when the code is emitted
   *  (CE-1925): each write rebinds it to such a list, of any length and
   *  elements (`knownElements` of `lower.ts`). A loop that carries it
   *  declines, except a loop over the keys of a dictionary literal, which
   *  is unrolled. */
  known?: true;
};
/** The names of one scope. A loop frame stops writes to outer locals. */
export type Frame = {
  presentEntry?: { dictionary: V; key: V };
  /** A pass over 1..last with a fixed positive upper bound. */
  range?: { index: V; offset: V; last: number };
  names: Map<string, Binding>;
  loop: boolean;
  /** A closed callback cannot read the caller's bindings. */
  isolated?: boolean;
};

/** A list operand: its length, and its element at a value from 0 (a
 *  `Range` is a list only when its value is read). */
export type Source = {
  /** The underlying list when this source reads it directly. */
  list?: V;
  length: V;
  at: (k: V) => V;
  /** Range(1, n) or Range(1, n, 1). The former can also descend. */
  unitEnd?: V;
};

/** The heads that take a tuple (a point) as an operand, by how they read
 *  it: `each`, element by element (the negation of a point); `all`, every
 *  operand a tuple; `scale`, one tuple and scalars, the tuple first for
 *  `Divide`; `norm`, the Euclidean norm of a tuple of numbers
 *  (`README.md`, "Tuples"). No other head maps over a tuple
 *  (`docs/plans/2026-12-10-tuple-is-a-point.md`): the interpreter refuses
 *  one there, and the program is typed `error`. */
type TupleRule = 'each' | 'all' | 'scale' | 'norm';
export const TUPLE_RULES: Readonly<Record<string, TupleRule>> = Object.freeze({
  Negate: 'each',
  Add: 'all',
  Multiply: 'scale',
  Divide: 'scale',
  Abs: 'norm',
});

/** The operations of the walk (`lower.ts`) that the other parts call. */
/** Whether the engine's value of a value of the code is the value that the
 *  code makes of it at the call of a function of the host (`boxValue()` of
 *  `print-js.ts`; CE-1652, step 5): `true` for a scalar, and for a list or
 *  a tuple that a `List` or a `Tuple` literal made of such values, which
 *  the interpreter holds as that `List` or `Tuple`; for a record, the
 *  `Listed` of each field; `false` where the interpreter can hold a lazy
 *  collection (`Range(1, 3)`, `Reverse(L)`, a `Linspace`), which the code
 *  holds as the array of its elements, or where the code does not know. */
export type Listed = boolean | readonly Listed[];

/** The `Listed` of the value `v` (`Lowering.listed`). */
export function listedOf(cx: Lowering, v: V): Listed {
  const known = cx.listed.get(v);
  if (known !== undefined) return known;
  const t = cx.type(v);
  return t.shape.length === 0 && t.lane !== 'record';
}

/** Every list, tuple and record in a value of the `Listed` `l` is listed. */
export function fullyListed(l: Listed): boolean {
  return l === true || (Array.isArray(l) && l.every(fullyListed));
}

/** A value of the `Listed` `a` stands where one of `p` was given: it is
 *  listed wherever `p` is. */
export function coversListed(a: Listed, p: Listed): boolean {
  if (p === false) return true;
  if (p === true) return a === true;
  return Array.isArray(a)
    ? p.every((x, k) => coversListed(a[k] ?? false, x))
    : p.every((x) => coversListed(false, x));
}

/** A constructor pattern can leave a provisional type on the symbol.
 *  A scalar string projection is unambiguous because variant layouts
 *  admit string fields but not character fields. */
export function variantString(cx: Lowering, v: V): boolean {
  const t = cx.type(v);
  if (t.lane !== 'string' || t.shape.length || t.mayMiss) return false;
  const op = cx.b.defs.get(v)?.op;
  return op === 'variant.field' || op === 'variant.value';
}

/** The integer-lane value `v` is an integer in the interpreter for every
 *  input of its declared type: a held parameter (`held()` of
 *  `lower-functions.ts`, which holds the integer lane on such a proof), an
 *  integer constant, or a sum, difference, product, negation, absolute
 *  value, minimum or maximum of such values (CE-2050, CE-2094: a clamped
 *  coordinate `min(x, 63)`), or a remainder (`Mod`, `Remainder`) of such a
 *  value by an integer constant that is not 0 (CE-2076). The integer lane
 *  alone is not a proof: on JavaScript `Floor(Ln(t))` is on that lane and
 *  is `-Infinity` at `t = 0`. */
export function provenInteger(cx: Lowering, v: V, depth = 0): boolean {
  const t = cx.b.types[v];
  if (t?.lane !== 'integer' || t.shape.length > 0 || cx.tuples.has(v))
    return false;
  if (cx.heldParams.has(v) || cx.integerResults.has(v)) return true;
  const c = cx.b.constants.get(v);
  if (c !== undefined)
    return (
      typeof c === 'bigint' || (typeof c === 'number' && Number.isInteger(c))
    );
  const def = cx.b.defs.get(v);
  if (def === undefined || depth >= 32) return false;
  if (def.op === 'rows.count' || def.op === 'rows.width') return true;
  // The constructor proved the declared integer field before storing it.
  if (
    def.op === 'variant.field' ||
    def.op === 'variant.value' ||
    def.op === 'variant.common'
  )
    return true;
  // A remainder by an integer constant that is not 0 (CE-2076: a wrapped
  // coordinate `(x + 1) % 64`): the interpreter's value is `NaN` for a
  // divisor 0. Only a constant divisor is checked, so a divisor that is
  // not a constant declines even when it cannot be 0.
  if (def.op === 'mod.int' || def.op === 'remainder.int') {
    const d = cx.b.constants.get(def.args[1]);
    return (
      (typeof d === 'bigint' ? d !== 0n : Number.isInteger(d) && d !== 0) &&
      provenInteger(cx, def.args[0], depth + 1)
    );
  }
  return (
    [
      'add.int',
      'sub.int',
      'mul.int',
      'neg.int',
      'abs.int',
      'min.int',
      'max.int',
    ].includes(def.op) && def.args.every((a) => provenInteger(cx, a, depth + 1))
  );
}

/** A fold can expect a stack whose element T also admits list<T>.
 *  A typed call expects a single T, so each arm must fold its list
 *  or leaf into T before the arms join. */
export type Expected =
  Type | { kind: 'held-list'; elements: TypeReference; single?: true };

export type Lowering = {
  /** Lower the sources of Zip or multi-list Map, which stop at the shortest. */
  readToShortest<T>(e: Fn, lower: () => T): T;
  readonly b: Builder;
  readonly rows: readonly OperatorRow[];
  /** Finite bounds from effective declarations of scalar inputs to GLSL. */
  readonly inputBounds: ReadonlyMap<V, readonly [number, number]>;
  readonly frames: Frame[];
  /** The current value of a bound name, including a callback parameter. */
  bound(name: string): V | undefined;
  /** The local scopes of the engine around the node being lowered, the
   *  innermost last: the scope of each node with one (a `Block`), of a
   *  function literal whose body is lowered, and of the root literal. A
   *  part that the canonical form holds raw (a case of a `Match`, the
   *  subject of `MatchesType`) is made canonical in the innermost one, as
   *  the interpreter makes it canonical in the scope of the running
   *  block. */
  readonly scopes: Scope[];
  /** The expected CE type belongs to this use. It guides constructors
   *  such as an empty list and never proves a property of an operand. */
  value(e: Expression, want?: boolean, expected?: Expected): V | undefined;
  /** `x`, admitted for the next `value(x)` when its value is a sum
   *  (`IRType.arms`; CE-2563): the caller moves the value (a local, an
   *  argument, the value of a function) or tests its type. Any other read
   *  of a sum declines. */
  moved(x: Expression): Expression;
  /** A local or field initializer can also hold one present tree. */
  initializer(x: Expression): Expression;
  /** Admit a flat list of sums as a container, never as a scalar. */
  listOperand(x: Expression): Expression;
  /** An integer list field captured once for a slice. */
  integerSource(e: Fn): Source | undefined;
  /** One-based At, including an absent result for index zero. */
  at(e: Expression, l: V, i: V): V;
  /** `x`, admitted as `moved()` does when the node being lowered is: its
   *  value is the value of that node (an arm, the last statement of a
   *  block). */
  passed(x: Expression): Expression;
  /** The value of `e`, which must be a scalar. */
  scalar(e: Expression): V;
  /** A search compares characters by text, including in captured lists. */
  searchText(e: Expression): V;
  /** The value of `e`, which may be of the lane `rows` (`rowsParams`): a
   *  read of such a value is admitted only here, where a reader of its rows,
   *  a parameter of that lane, a local or the result takes it whole; a
   *  `Block`, an `If`, a `Which`, a `Coalesce`, a `Typed` and a
   *  `WithRandomSeed` pass the admission to the operands that give their
   *  value. Every other read declines. */
  wholeRows(e: Expression, expected?: Expected): V;
  /** The parameters of user functions that hold the IR type of their
   *  argument (`held()` of `lower-functions.ts`): a parameter of no stated
   *  type or of type `any` holding a record, a string, a colour, `Nothing`
   *  or (at `any`) a number, and one that takes the shape of its argument
   *  (a point, a list of points, a flat list). Inside the function lowered
   *  for that type, `x is T` of it is decided by that IR type (CE-1652,
   *  step 4b). */
  readonly heldParams: Set<V>;
  /** Calls whose completed body proves an integer, beyond its lane. */
  readonly integerResults: Set<V>;
  /** A list in the interpreter, even where its static type is open.
   *  A rank-one value alone could instead be a range. */
  readonly listValues: Set<V>;
  /** What tells an integer on the lane `real` from a real (`dividends.ts`). */
  readonly realLane: RealLaneFacts;
  /** The lower bound that the declared type of an integer parameter states
   *  (`n: integer<1..>`). */
  readonly leastValues: Map<V, number>;
  /** The `Sum` nodes whose value is the value of a function whose declared
   *  result is a point (`lower-functions.ts`). Over a range of no term the
   *  interpreter's value of the call is an error, so the loop can throw.
   *  JavaScript only. */
  readonly pointResults: WeakSet<object>;
  /** A minimum or maximum of integers, possibly NaN on an empty list. */
  readonly integerExtrema: Set<V>;
  /** The type that the argument proves for a parameter in a fresh copy of a
   *  function (`asAny()`, `retypeApplied()`), by the definition of the
   *  parameter, for a host's `compile` handler: `list<number>`, or the type
   *  of a scalar. */
  readonly handlerTypes: Map<object, Type>;
  /** The answer of the host's `compile` handler for the node `e`
   *  (`handlerAnswer()`), asked once per node: `undefined` when there is no
   *  such handler or it defers, the expression that it returns, or the
   *  cause of a decline. */
  handled(e: Fn): Expression | string | undefined;
  /** The definition of each parameter of a stated union type of a function
   *  literal that `Apply` applies, boxed again with the parameter declared
   *  `any` (`retypeApplied()` of `lower-functions.ts`; CE-2876), and the
   *  static type of its argument, which proves the union. `x is T` of such
   *  a parameter is decided by that type, a test of `typeTests`, as it is
   *  for a parameter of `heldParams`. */
  readonly appliedParams: WeakMap<object, Type>;
  /** On JavaScript, the parameters of no stated type whose value is a real
   *  number for every input of its declared type (CE-2104): a positional
   *  input of the root function literal outside the complex mode, and a
   *  parameter of a user function whose argument has a static type that
   *  proves `real` (`staticType()`). */
  readonly realParams: Set<V>;
  /** The static type of `e`, where each name bound to a value of
   *  `realParams` has the type `real`: `t / 100` of such a `t` is `real`,
   *  as it is for `t: real`. The static type of `e` itself when it proves
   *  `real` or reads no such name (CE-2104). With `via`, a value of
   *  `realParams` that holds a real because `e` proves `real`: the names
   *  of `e` give that proof, and no static type relies on them yet. */
  staticType(e: Expression, via?: V): Type;
  /** Removes `v` from `realParams`, where a later call of the function
   *  gives it a value that proves less, with each value whose proof it gave
   *  (`staticType(e, via)`). `false`, and every value stays, when a static
   *  type of `staticType()` has already relied on one of them (CE-2104). */
  revokeReal(v: V): boolean;
  /** The tests decided from the IR types of their operands in the function
   *  lowered for them (CE-1652, step 4b): `x is T` of a parameter of
   *  `heldParams`, and `a == b` of a string and a value that is never one.
   *  A condition made of such tests (`And`, `Or`, `Not`) takes its arm,
   *  and the other arm is not lowered (`conditional()` of `lower.ts`). */
  readonly typeTests: Map<Expression, boolean>;
  /** The tests `x is T` of a name `x` that holds a sum (`IRType.arms`;
   *  CE-2563) which the code runs (`matchesType()` of `lower-match.ts`):
   *  the name, its value, and the kinds of the arms for which the test
   *  holds. In the arm of a conditional that such a test selects, the name
   *  is its value as those arms (`conditional()` of `lower.ts`). */
  readonly sumTests: Map<
    Expression,
    { readonly name: string; readonly v: V; readonly kinds: readonly SumKind[] }
  >;
  /** Whether the engine's value of a value of the code is the value that
   *  the code makes of it for a function of the host (`Listed`), for the
   *  values that the lowering knows (CE-1652, step 5): a value not here is
   *  `true` when it is a scalar, else `false` (`listedOf()`). */
  readonly listed: Map<V, Listed>;
  /** A function lowered for the `Listed` of the arguments of its first
   *  call declines a later call of less (`call()` of
   *  `lower-functions.ts`). On in a lowering of a program that passes a
   *  list, a tuple or a record to a function of the host (`hostCall()` of
   *  `lower.ts`), whose `Listed` the code must know. */
  readonly trackListed: boolean;
  /** The value of the string `v` when it is known when the code is
   *  emitted (CE-1652, step 4c; README, "Records"): a string constant, a
   *  parameter whose argument was one, a field of a record made from one
   *  (`holdKnown()`). Only in a lowering that keeps the constants
   *  (`lower()`: a program that the first lowering declines); in the
   *  first, `undefined`, and the lowering notes that a constant could be
   *  there when `v` is a value of `mayHoldKnown()`. */
  known(v: V): string | undefined;
  /** `v` (a string parameter, the read of a string field) is a known
   *  string where the lowering keeps the constants and its argument or its
   *  record holds one: in the first lowering, a test of it with a known
   *  string notes that the constants could decide it (`lower()`). */
  mayHoldKnown(v: V): void;
  /** The lowering keeps the string constants (`known()`). */
  readonly keepsStrings: boolean;
  /** The argument `op` of a call as a value of the engine that the code
   *  does not hold (`IRType.engine`; CE-1911), or `undefined` when `op` is
   *  not a function value. A function value is a name whose static type is
   *  a function type and that the program does not bind, a function
   *  literal, or a parameter that holds such a value. A function literal
   *  that reads a name that the program binds (a parameter, a local) is
   *  given over the record of compiled code on plain JavaScript, when each
   *  position of the host that it reaches is declared `keeps: false`
   *  (CE-1988); otherwise it declines: the engine does not see the value of
   *  that name. */
  engineArgument(op: Expression): V | undefined;
  /** The value of a field of a record at `x`, a parameter that holds a
   *  function (`IRType.engine`; CE-3496), or `undefined` when `x` is not
   *  one. A function with captures, or one that is not a literal,
   *  declines. */
  fieldFunction(x: Expression): V | undefined;
  /** Whether the argument `op` is a function that reads its captures when it
   *  is called: a function literal or a local function. It has no effect, so
   *  it is lowered after the other arguments, which can write a name that it
   *  captures. */
  readsLate(op: Expression): boolean;
  /** The captures of each function value that has some, by its value
   *  (`engineArgument()`; CE-3496): a call that takes the value, or that
   *  calls it, passes them as arguments after its own (`call()` of
   *  `lower-functions.ts`). The type of the value names the literal
   *  (`IRType.engine`), not its captures. */
  readonly closures: Map<V, readonly Capture[]>;
  /** Before the arguments of a call of a user function or of a protocol
   *  method are lowered: the function that emits, after the last one and
   *  before the call, the stores of the record of compiled code of their
   *  function literals (CE-1988, `recordStores()` of `lower.ts`). */
  recordStores(): () => void;
  /** The value of the known string `v` that the place `place` (a
   *  parameter `f#i`, a record field `T.k`) keeps in its type, or
   *  `undefined`: the last lowering keeps a constant only at a place whose
   *  constant a decision read (`readKnown()`), so that a constant that no
   *  test reads (a colour) does not lower a function once per value. */
  keepKnown(v: V, place: string): string | undefined;
  /** `v` (a parameter, the read of a field) is the known string `value`,
   *  kept at the place `place` (`keepKnown()`). */
  holdKnown(v: V, value: string, place: string): void;
  /** A decision (`==`, a `Match`) read the known string `v`: the places
   *  its value came through keep their constant (`keepKnown()`). */
  readKnown(v: V): void;
  /** The values of the lane `rows`: the inputs, the parameters, and the
   *  values that the program makes (`rows.build`, `rows.filter`, a call,
   *  a join of two arms, CE-1736). */
  readonly rowsParams: Set<V>;
  /** The expression being compiled: the site of a region that reads a
   *  value of the lane `rows` made where no node is at hand
   *  (`listSource()` of `lower-lists.ts`). */
  readonly root: Expression;
  /** The count of the elements of a row `At(g, i)` of such a value at an
   *  index known at run time, 0 where `i` is out of range, and the value
   *  of `Length` of the row, NaN there (`lower.ts`). */
  readonly rowLengths: Map<V, V>;
  /** The lane of the elements of a value of the engine type `t` that is of
   *  the lane `rows` as an input or a parameter (`rowsElementLane()`). */
  rowsElementLane(t: Type): 'integer' | 'real' | undefined;
  /** The lane of the elements of each value of the lane `rows`
   *  (`rowsParams`). */
  readonly rowsElements: Map<V, 'integer' | 'real'>;
  /** The length of every row of a value of the lane `rows` that a
   *  `rows.build` or a `rows.filter` made, where it is one value made
   *  before the region (`over()` of `lower-lists.ts`): the number of
   *  columns that the matrix operators read (CE-1736). A nonrecursive
   *  call whose body has this proof reads the width of its returned
   *  rows in the caller (#638). */
  readonly rowWidths: Map<V, V>;
  /** The value whose row widths a cell write or row exchange preserves. */
  preserveRows(from: V, to: V): void;
  /** The number of rows of a value of the lane `rows` that a `rows.build`
   *  made: the count of its region. */
  readonly rowCounts: Map<V, V>;
  /** The lane of the elements of `e` where it is of the lane `rows`: that
   *  of the parameter that the name `e` binds (`rowsElements`), whose
   *  declared type can state no lane (`g: list`, CE-1721), or else that of
   *  its engine type (`rowsElementLane()`). */
  rowsLaneOf(e: Expression): 'integer' | 'real' | undefined;
  /** The value `v` of the lane `rows` as a list of rank 2 of its number of
   *  rows and the length of its rows, where its rows have one length
   *  (`rowWidths`) and its elements are reals or integers; `undefined` for
   *  another value. `site` is the node of the region that it makes. */
  asMatrix(site: Expression, v: V): V | undefined;
  /** A numeric matrix whose inner dimension is known only at run time. */
  freeMatrix(v: V): boolean;
  /** The list of rank 2 `v` of reals or integers as a value of the lane
   *  `rows` whose count and row length are its two lengths (`rows.of`, the
   *  same array of arrays). */
  rowsOfMatrix(v: V): V;
  /** Let a later operand read a matrix that the current consumer uses whole. */
  withMaterializedMatrices<T>(f: (keep: (v: V) => void) => T): T;
  /** Apply the row `r`, or the row of the library head of that name, to
   *  `args`. */
  apply(node: Expression, r: OperatorRow | string, args: V[]): V;
  type(v: V): IRType;
  constant(v: V): number | undefined;
  /** `v` is proved `>= 0` (`lower.ts`, `nonnegative()`). */
  nonnegative(v: V): boolean;
  /** The integer `v` is proved `>= 1` (`lower.ts`, `positive()`): a
   *  constant, or the number of rows of an input of a matrix type. */
  positive(v: V): boolean;
  /** The values of the lane `rows` that are of a matrix type of no stated
   *  dimensions (a parameter, an input that a user function reads): a
   *  value of such a type has a row, so their number of rows is proved
   *  `>= 1` (`positive()`). */
  readonly matrixValues: Set<V>;
  /** The run-time lengths of the inputs: of the entry, and of each input
   *  that a user function reads (a parameter of its body, `capture()`).
   *  No instruction of an arm makes one (CE-3032). */
  readonly inputLengths: Set<V>;
  branch(
    node: Expression,
    cond: V,
    then: () => V | undefined,
    otherwise: () => V | undefined,
    want: boolean,
    makeSum?: boolean
  ): V | undefined;
  withFrame<T>(loop: boolean, f: (frame: Frame) => T): T;
  /** The region row `op` over the region `f` makes from `params`; a
   *  function `op` names the row once `f` has made the region. */
  region(
    op: string | (() => string),
    args: V[],
    params: V[],
    f: () => V[],
    site: Expression,
    pieces?: number,
    closed?: Region,
    trig?: TrigPlan
  ): V[];
  /** The list of `elements` (`List(…)`). */
  list(e: Fn, elements: V[]): V;
  /** `e` is a call of the library operator of its name (not a user
   *  function, not a shadowed name, no host's `compile` handler that
   *  answers for it: one that defers keeps the library's). */
  isLibrary(e: Fn): boolean;
  /** Adds the nodes of `body`, the body of a function that is lowered, to
   *  the nodes of the program, with the call or the dictionary that reads
   *  each one (`reachBody()` of `lower.ts`): a `List` literal of the body
   *  is then held as written (`Listed`). */
  reachBody(body: Expression): void;
  /** A repeated expression whose value may be computed once and copied. */
  canReuseValue(e: Expression): boolean;
  /** The input `name` of the engine type `t`, which a function that the
   *  call `e` calls reads in the binding `def`, read at the call. */
  free(e: Fn, name: string, t: Type, def?: BoxedValueDefinition): V;
  /** The variables of the engine that the root function literal assigns
   *  (`Program.assigns`) and that the user function of `key` reads or
   *  writes, itself or through the user functions that it calls
   *  (`uses`), and those that it writes (`writes`), in the order of
   *  `Program.assigns` (CE-1776). Both empty for a function that touches
   *  none. `host`: a function of the host that it calls, itself or through
   *  its calls (`hostCall()`). */
  stateOf(key: object): {
    readonly uses: readonly Assigned[];
    readonly writes: readonly string[];
    readonly host?: string;
  };
  /** The binding of the variable `name` of the engine (a name of
   *  `Program.assigns`) that the call `e` of a user function that writes
   *  it rebinds here, at the root or in the body of a user function. A
   *  `Loop` carries it; a call in a frame of a loop (the body of a `Sum`,
   *  a callback of `Map`), or where a local or a parameter hides the
   *  variable, declines (CE-1776). */
  stateWrite(e: Fn, name: string): Binding;
  /** The record of the values `values` (`make()` of `lower-records.ts`),
   *  and the field `k` of the record `r`, read at `e` (`field()`). */
  pack(e: Expression, values: V[]): V;
  field(e: Expression, r: V, k: number): V;
  /** The list of no element of the lane `lane`, made at `e`: a build of no
   *  element. Where `e` is a `List()` of the program, it is listed
   *  (`Listed`), as a `List` literal with elements is. */
  emptyList(e: Expression, lane: Lane): V;
  /** Whether the constructor function of a declared type receives the
   *  `List` of the elements of the value `v` of the argument `op` of its
   *  call `e`, a list that the interpreter can hold as a lazy collection
   *  (`listedByConstructor()` of `lower.ts`). `effects`: the count of
   *  `Builder.changes()` before `op` was lowered. The caller refuses every
   *  argument when a later one has an effect. */
  listedByConstructor(
    e: Expression,
    op: Expression,
    v: V,
    effects: number
  ): boolean;
  /** `v` where a value of `lane` is read (a real converted to complex). */
  widen(v: V, lane: Lane): V;
  /** The lane of an input of type `number`, `unknown` or none: complex in
   *  `mode: 'complex'`. */
  readonly wide: 'real' | 'complex';
  /** The interval mode (`LowerOptions.mode`). */
  readonly interval: boolean;
  /** Constants are folded at lowering (`LowerOptions.fold` is not
   *  `false`). */
  readonly fold: boolean;
  /** The name of the user function whose body is being lowered. */
  inFunction?: string;
  /** The variables of the engine that the function whose body is being
   *  lowered writes (`stateOf()`, CE-1776): a write of another one is not
   *  a write of the variable (`writable()` of `lower.ts`). */
  stateWrites?: readonly string[];
  /** The body of each user function being lowered: `nan()`, a list of NaN
   *  can stand for an absent value of it (every reader of the calls that
   *  the IR function serves reads the two alike); `read`, the lowering of
   *  the body relied on `nan()` (`nanForAbsent()` of `lower.ts`). */
  readonly bodies: Map<Expression, { nan: () => boolean; read: boolean }>;
  /** The `iterationBudget`: a `Sum` or a `Product` of more passes is NaN. */
  readonly budget?: number;
  /** The target holds a list of a run-time length (`LowerOptions`). */
  readonly runtimeLengths: boolean;
  /** The `bigint` mode. */
  readonly bigint: boolean;
  /** The most passes of a `Sum` or a `Product` of constant bounds that is
   *  written out (`LowerOptions`). */
  readonly unrollSums: number;
  /** The longest list of a constant length that is written out
   *  (`LowerOptions`). */
  readonly unrollBuilds: number;
  /** `LowerOptions.attempted`. */
  readonly attempted: () => void;
  /** The number of `x`: a literal, or the value a free name holds. */
  numberOf(x: Expression): Expression | undefined;
  /** The value that `f` lowers in a region of its own, whose instructions
   *  then go to the current region; `undefined`, the region discarded, when
   *  `f` gives no value or declines, or `accept` refuses the region. The
   *  nodes and what `refund` restores are given back only when no user
   *  function began to be lowered in `f`; a decline after that begins is
   *  the program's. `f` reads the nodes it has lowered (`spent()`) and the
   *  nodes left (`left`). `README.md`, "Lists", the sums written out. */
  attempt(
    f: (spent: () => number, left: number) => V | undefined,
    accept: (r: Region) => boolean,
    refund: () => void
  ): V | undefined;
  /** The values that are a tuple, or hold tuples: the index in the shape
   *  of the axis that is a tuple (0 for a `Tuple`, 1 for a list of them).
   *  An operator whose value on a tuple differs from its value on a list
   *  declines such an operand (`README.md`, "Tuples"). */
  readonly tuples: Map<V, number>;
  /** The elements of a list or tuple literal whose elements are known when
   *  the code is emitted (`knownElements` of `lower.ts`). */
  readonly knownElements: { get(v: V): readonly V[] | undefined };
  /** A positional record built by Tuple, or the integer positions of a
   *  real point before widening. Unlike the components themselves, these
   *  facts can cross a completed call. */
  readonly tupleProofs: Map<V, 'record' | readonly boolean[]>;
};

/** The field names of the named tuple type `t` (a reference to a nominal
 *  type whose body is a tuple with a name for each element), or
 *  `undefined`. */
export function recordNames(t: Type): string[] | undefined {
  const body = tupleBody(t);
  return body?.every((x) => x.name !== undefined)
    ? body.map((x) => x.name!)
    : undefined;
}

/** The elements of the body of the nominal tuple type that `t` refers to
 *  (not a parameterized one), or `undefined`. */
export function tupleBody(t: Type) {
  if (
    typeof t !== 'object' ||
    t.kind !== 'reference' ||
    t.alias ||
    t.args !== undefined ||
    typeof t.def !== 'object' ||
    t.def.kind !== 'tuple'
  )
    return undefined;
  return t.def.elements;
}

/** `t` refers to a record type that `type Fig = record{…}` declares (not
 *  a parameterized one, not an alias): a parameter of that type holds a
 *  record of that nominal type (`held()` of `lower-functions.ts`). */
export function isDeclaredRecordType(t: Type): boolean {
  return (
    typeof t === 'object' &&
    t.kind === 'reference' &&
    !t.alias &&
    t.args === undefined &&
    typeof t.def === 'object' &&
    t.def.kind === 'record'
  );
}

/** A record type that `type Fig = record{…}` declares, or a nominal tuple
 *  type that `type V2 = tuple<…>` declares, with the constructor function
 *  `function Fig(…) { {…} }` (`installConstructorFunction()` of
 *  `type-constructors.ts`): the name of the type, its definition, and the
 *  literal of the constructor, whose body computes the payload. */
export type DeclaredRecord = {
  readonly key: object;
  readonly literal: Fn;
  /** The identity key of the type (`recordKey()`). */
  readonly nominal: string;
  /** The declaration record of the type. */
  readonly type: TypeReference;
  readonly def: RecordType | TupleType;
};

/** The declared record or nominal tuple type whose constructor function
 *  the head of `e` resolves to (`DeclaredRecord`), not a parameterized
 *  one; else `undefined`. */
export function declaredRecord(e: Fn): DeclaredRecord | undefined {
  const od = e.operatorDefinition as
    | {
        _mintedTypeConstructor?: string;
        _constructorFunction?: { literal: Expression; type: TypeReference };
      }
    | undefined;
  const c = od?._constructorFunction;
  if (od?._mintedTypeConstructor !== 'constructor' || c === undefined)
    return undefined;
  const { literal, type } = c;
  if (
    !isFunction(literal, 'Function') ||
    type.typeParams !== undefined ||
    typeof type.def !== 'object' ||
    (type.def.kind !== 'record' && type.def.kind !== 'tuple')
  )
    return undefined;
  return {
    key: od,
    literal: literal as Fn,
    nominal: recordKey(type),
    type,
    def: type.def,
  };
}

/** The call `e` of the constructor of the declared type `d` takes the raw
 *  arm, the payload itself (the raw arm of `installConstructorFunction()`):
 *  of a record type, one operand that can be a value of the record type
 *  (`Fig({…})`); of a tuple type, one operand per element, each of which
 *  can be a value of its element (`V2(x, y)`). The two arms do not
 *  overlap, so any other call runs the body. */
export function rawPayloadCall(e: Fn, d: DeclaredRecord): boolean {
  if (d.def.kind === 'record')
    return e.ops?.length === 1 && typesOverlap(e.ops[0].type.type, d.def);
  const elements = d.def.elements;
  return (
    e.ops?.length === elements.length &&
    e.ops.every((op, k) => typesOverlap(op.type.type, elements[k].type))
  );
}

/** A comprehension whose element calls a local function. Its result
 *  type may still be unknown. Only the lowered body can prove a row. */
export function localCallSource(x: Expression): boolean {
  return (
    isFunction(x, 'Comprehension') &&
    isFunction(x.op1) &&
    x.op1.valueDefinition?._blockLocal === true &&
    x.op1.valueDefinition.type.type === 'function'
  );
}

/** The definition that the head of the call `e` resolves to, when it is a
 *  user function with a function literal, and the literal. The constructor
 *  function of a declared record type is one (`declared`), but at a call of
 *  its raw arm (`rawPayloadCall()`). */
export function userBinding(
  e: Fn
): { key: object; literal: Fn; declared?: DeclaredRecord } | undefined {
  const d = declaredRecord(e);
  if (d !== undefined)
    return rawPayloadCall(e, d)
      ? undefined
      : { key: d.key, literal: d.literal, declared: d };
  const od = e.operatorDefinition as
    { _isLambda?: boolean; _lambdaLiteral?: Expression } | undefined;
  const key = od?._isLambda ? od : (e.valueDefinition as object | undefined);
  const value = od?._isLambda
    ? od._lambdaLiteral
    : (e.valueDefinition?.value as Expression | undefined);
  if (key === undefined || !isFunction(value, 'Function')) return undefined;
  // The operands were put in order, with the defaults, for the function that
  // the name held when the call was boxed. The interpreter boxes the call
  // again (`_reboxedForCallee()`).
  if (
    (
      e as { _reboxedForCallee?: () => Expression | undefined }
    )._reboxedForCallee?.() !== undefined
  )
    decline(
      e,
      `a call of \`${e.operator}\`, whose new definition has other parameters`
    );
  // A variable that a later program declared again: `withCurrentCallees()`
  // gave the replaced definition the current function, and the key is the
  // current definition, so that a call boxed now names the same function. A
  // call that its search did not reach declines.
  const current = od?._isLambda
    ? undefined
    : replacedCallee(e.engine, e.operator, e.valueDefinition);
  if (current !== undefined) {
    if (literalOfBinding(current) !== value)
      decline(
        e,
        `a call of \`${e.operator}\`, which was declared again after the function that calls it was defined`
      );
    return {
      key: 'operator' in current ? current.operator : current.value,
      literal: value as Fn,
    };
  }
  // With the option `references` (CE-1988), a function value held by a
  // local of a record is not put in the code: the local can hold another
  // function at the next run.
  if (
    !od?._isLambda &&
    referencesInForce() !== undefined &&
    isActivatedDefinition(key)
  )
    decline(
      e,
      `a call of \`${e.operator}\`, a function value held by a local of a function value (the option references)`
    );
  return { key, literal: value as Fn };
}

// Defaults of protocol members and function literals must read only
// system definitions, even when a callback could capture a constant.
export function readsNoProgramName(ce: IComputeEngine, x: Expression): boolean {
  return readsOnlyAllowedNames(ce, x);
}

/** Check operator and symbol bindings against the system scope, with
 *  optional exceptions for callback parameters and immutable constants. */
export function readsOnlyAllowedNames(
  ce: IComputeEngine,
  x: Expression,
  parameters?: ReadonlySet<object>,
  constant?: (x: Expression & { symbol: string }) => boolean
): boolean {
  const system = ce.contextStack[0]?.lexicalScope.bindings;
  const walk = (x: Expression): boolean => {
    if (isSymbol(x)) {
      if (x.valueDefinition && parameters?.has(x.valueDefinition)) return true;
      const d = system?.get(x.symbol);
      if (d === undefined) return constant?.(x) ?? false;
      return (
        ('value' in d && d.value === x.valueDefinition) ||
        ('operator' in d && d.operator === x.operatorDefinition)
      );
    }
    if (isFunction(x)) {
      const d = system?.get(x.operator);
      return (
        d !== undefined &&
        'operator' in d &&
        d.operator === x.operatorDefinition &&
        x.ops.every(walk)
      );
    }
    if (isDictionary(x)) return x.values.every(walk);
    return true;
  };
  return walk(x);
}
