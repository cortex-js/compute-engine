/**
 * The broadcast typing of an application over collection operands, shared by
 * the two type-derivation routes.
 *
 * A broadcastable operator applied to a collection operand evaluates
 * element-wise, so its value is a collection while its `type` handler
 * computed the SCALAR per-element result. The lift re-shapes that result:
 * arm 1 types the element-wise broadcast over a definite collection (a materialized finite
 * collection, an operand typed as an unbounded list, a fixed-shape tensor
 * intermediate), and arm 2 an operand that MAY be a collection
 * (`broadcastable<R>`).
 *
 * The expression route (`BoxedFunction.type`, `boxed-function.ts`) used to
 * hold this logic inline over its operand EXPRESSIONS, and the descriptor
 * route (`deriveApplicationType`, `derive-application-type.ts`, the
 * `context.derive` a `type` handler calls to type a body over its operands)
 * had none: `derive('Power', [d, 2])` with `d` typed `list<integer^3>`
 * answered the scalar `number` where `v^2` for a `v` of that type typed
 * `vector<3>`. Every handler that derives a body over a collection operand —
 * a `Map` body over a collection element, a pipe stage — got a scalar type
 * for a collection value.
 *
 * The logic is written once over a {@link BroadcastOperandView}: the few
 * facts about an operand the arms read. An expression supplies them through
 * the value-level predicates it always used (`viewOfExpression` in
 * `boxed-function.ts`), so the expression route is unchanged; a descriptor
 * supplies them from its type, facts and structure
 * ({@link viewOfDescriptor}).
 */
import type {
  BroadcastableType,
  CollectionType,
  ListType,
  TupleType,
  Type,
} from '../../common/type/types.js';
import {
  COLLECTION_SHAPE_TYPE,
  DICTIONARY_SHAPE_TYPE,
  INDEXED_COLLECTION_SHAPE_TYPE,
} from '../../common/type/primitive.js';
import {
  broadcastElementType,
  collectionElementType,
  isNumericScalarType,
  nestedBroadcastResultType,
  resolveTypeAlias,
  staticCollectionDims,
  stripMissingFromType,
  typeContainsMissing,
  collectionLevels,
  MAX_CELL_DEPTH,
  descendIntoConstructor,
  isBareCutOnDescent,
  topTypeBesideAbsence,
  openDepthScalarArms,
  localStructureMayHoldList,
  unfoldAliasOnDescent,
  namesTupleBesideNumbers,
  signatureArms,
  type AliasDescent,
} from '../../common/type/utils.js';
import {
  broadcastCollectionArm,
  cannotHoldAList,
  isSubtype,
  provablyAdmits,
  widen,
} from '../../common/type/subtype.js';
import { reduceType } from '../../common/type/reduce.js';
import { parseType } from '../../common/type/parse.js';
import { kindGeneration, kindTypeNames } from './value-kinds.js';
import type {
  BoxedOperatorDefinition,
  BroadcastExemption,
  OperandDescriptor,
} from '../global-types.js';
import {
  armwiseUnionBroadcastResultType,
  isArmedOperandType,
  isCollectionOnlyUnion,
  isScalarUnionWithTupleArm,
  dimensionlessIndexedElement,
  isRecordShapedType,
  isTupleShapedType,
  loneUnionBroadcastResultType,
  scalarOrListUnionCellType,
  scalarOrCollectionUnionBranches,
  typeCouldBeCollection,
  mayCarryDimensions,
  shapedBroadcastResultType,
  holdsNumericPoint,
  pointScaledByCollectionsTypes,
  shapedOrPlainListType,
  broadcastCellTypeOf,
  broadcastElementTypeOf,
  rangeElementsAsLists,
  isTupleOrTupleUnionShapedType,
} from '../collection-utils.js';

/**
 * Whether parameter `i` of the operator `def` names a tuple beside numbers
 * ({@link namesTupleBesideNumbers}: `Abs`,
 * `broadcastable<complex | infinity | quantity | tuple>`; `Hypot`). Such a
 * head reads a tuple operand as a POINT and answers its NORM, one scalar,
 * not one result per component: `|(3, 4)|` is 5, and `Hypot((3, 4), 12)` is
 * 13. Both compute that in their own `evaluate` handlers (`evaluateAbs`
 * routes a tuple to `Norm`) and type it with `pointNormType`, and the
 * refusal of a tuple operand does not apply to them. A tuple arm
 * beside other types (`color | string | tuple` at `AsRgb`) does not count,
 * and neither do `value`, `any` and `unknown`, which admit a tuple but do
 * not name one. An overloaded signature counts at position `i` when one of
 * its arms does.
 */
export function parameterNamesTupleBesideNumbers(
  def: BoxedOperatorDefinition,
  i: number
): boolean {
  const memo = tupleBesideNumbersParameters(def);
  if (memo === undefined) return false;
  return i < memo.positional.length ? memo.positional[i] : memo.variadic;
}

/** Whether some parameter of `def` names a tuple beside numbers
 * ({@link parameterNamesTupleBesideNumbers}). */
export function someParameterNamesTupleBesideNumbers(
  def: BoxedOperatorDefinition
): boolean {
  return tupleBesideNumbersParameters(def)?.some === true;
}

/** Which parameters of a signature name a tuple beside numbers: one flag per
 * position up to the longest list of fixed (required or optional) positions
 * of its arms, one for every position past it, and whether any position is
 * flagged. The broadcast asks this at every application, so the answer is
 * kept per engine and per signature object (a change of signature replaces
 * that object), and per generation of the kind registry of that engine,
 * which decides the kind arms that the test skips. The engine is part of
 * the key because engines share the parsed type of a library signature and
 * each has a kind registry of its own. */
type TupleBesideNumbersParameters = {
  kindGeneration: number;
  positional: boolean[];
  variadic: boolean;
  some: boolean;
};

const TUPLE_BESIDE_NUMBERS_PARAMETERS = new WeakMap<
  object,
  WeakMap<object, TupleBesideNumbersParameters>
>();

function tupleBesideNumbersParameters(
  def: BoxedOperatorDefinition
): TupleBesideNumbersParameters | undefined {
  const sig = def.signature?.type;
  if (typeof sig !== 'object') return undefined;
  const engine = (def as { engine?: object }).engine;
  if (engine === undefined) return undefined;
  const generation = kindGeneration(engine);
  let ofEngine = TUPLE_BESIDE_NUMBERS_PARAMETERS.get(engine);
  if (ofEngine === undefined) {
    ofEngine = new WeakMap();
    TUPLE_BESIDE_NUMBERS_PARAMETERS.set(engine, ofEngine);
  }
  const memo = ofEngine.get(sig);
  if (memo !== undefined && memo.kindGeneration === generation) return memo;
  const arms = signatureArms(sig);
  if (arms === undefined) return undefined;
  const kinds = kindTypeNames(engine);
  // Each arm: a flag for every fixed position (required or optional,
  // `false` included), and one for its variadic tail, which starts after
  // its own fixed positions.
  const flags = arms.map((arm) => ({
    fixed: [...(arm.args ?? []), ...(arm.optArgs ?? [])].map((p) =>
      namesTupleBesideNumbers(p.type, kinds)
    ),
    variadic:
      arm.variadicArg !== undefined &&
      namesTupleBesideNumbers(arm.variadicArg.type, kinds),
  }));
  // A position is flagged when some arm flags it, at a fixed position or in
  // its variadic tail. Past the longest list of fixed positions, only the
  // tails remain.
  const length = Math.max(0, ...flags.map((f) => f.fixed.length));
  const positional = Array.from({ length }, (_, k) =>
    flags.some((f) => (k < f.fixed.length ? f.fixed[k] : f.variadic))
  );
  const variadic = flags.some((f) => f.variadic);
  const next: TupleBesideNumbersParameters = {
    kindGeneration: generation,
    positional,
    variadic,
    some: variadic || positional.includes(true),
  };
  ofEngine.set(sig, next);
  return next;
}

/** The facts about one operand the broadcast lift reads. Every member is a
 * getter or a plain value so that an expression-backed view can compute a
 * value-level predicate lazily, exactly when the arm that needs it runs. */
export interface BroadcastOperandView {
  /** The operand's handler-visible type. */
  readonly type: Type;
  /** A bare symbol (its type is read even when numeric-scalar-typed by the
   * tuple-arity arm). */
  readonly isSymbol: boolean;
  /** An application (a top-typed application MAY be a collection; a
   * top-typed literal is not). */
  readonly isApplication: boolean;
  /** A symbol the user declared `any` or `value` (not an inferred one): it
   * MAY be a collection, as a top-typed application may
   * (`isPossiblyCollectionTyped`, `collection-utils.ts`). */
  readonly declaredTopSymbol: boolean;
  /** A `Block` local typed by a top type, or a parameter of type `unknown`
   * that the body of its function literal assigns: it MAY be a collection
   * (`isTopTypedBlockLocal`, `collection-utils.ts`). */
  readonly topTypedBlockLocal: boolean;
  /** The value-level capability: the operand IS a collection. */
  readonly isCollection: boolean;
  /** A materialized finite indexed collection that is neither a tuple nor a
   * text atom (`isFiniteBroadcastParticipant`). */
  readonly finiteBroadcastParticipant: boolean;
  /** A tuple value or a tuple-typed operand (`isTuple`). */
  readonly tuple: boolean;
  /** A string or character value, or a string-typed operand (`isTextAtom`). */
  readonly textAtom: boolean;
  /** A `List` literal whose shape can be read (`candidateShape`). */
  readonly tensorShape: boolean;
  /** The operand's type proves a matrix (`type.facts.matrix`). */
  readonly matrixFact: boolean;
  /** `type.isUnknown` of the boxed type. */
  readonly typeIsUnknown: boolean;
  /** The operand holds a collection value NOW whose kind is DECIDED as not
   * indexed: a symbol declared `collection<T>` that holds a set, or a `Map`
   * over such a symbol. An element-wise operator does not map over such a
   * value, so the application is typed as a scalar application, from the
   * value, the same way arm 1 types an operand that holds a list as a list.
   * `false` when the kind is not decided yet (a `Map` over a symbol that
   * holds no value): the value may still be a list. */
  readonly holdsUnindexedCollection: boolean;
}

/** A view over an operand descriptor, for the descriptor route. */
export function viewOfDescriptor(d: OperandDescriptor): BroadcastOperandView {
  const t = d.type;
  const structure = d.structureOf?.();
  const resolved = resolveTypeAlias(t);
  const tuple =
    structure?.kind === 'tuple' ||
    (structure?.kind !== 'number' && isTupleShapedType(resolved));
  const textAtom =
    structure?.kind === 'string' || isSubtype(resolved, 'string');
  const dims =
    typeof resolved !== 'string' && resolved.kind === 'list'
      ? resolved.dimensions
      : undefined;
  return {
    type: t,
    isSymbol: structure?.kind === 'symbol',
    isApplication: structure?.kind === 'application',
    declaredTopSymbol:
      structure?.kind === 'symbol' &&
      structure.inferred !== true &&
      (resolved === 'any' || resolved === 'value'),
    topTypedBlockLocal: localStructureMayHoldList(structure, t),
    isCollection: d.facts.collection === true,
    // A getter, as on the expression route: the `finiteCollection` fact of
    // a descriptor over an expression reads its count, which can evaluate
    // the source of a lazy view (the count of `Range(1, Length(P))`
    // evaluates `P`). The readers test the type first.
    get finiteBroadcastParticipant() {
      return (
        !tuple &&
        !textAtom &&
        d.facts.indexed === true &&
        d.facts.finiteCollection === true
      );
    },
    tuple,
    textAtom,
    tensorShape:
      structure?.kind === 'list-literal' && structure.shape !== undefined,
    // A matrix fact is a dimension list of length 2. A tensor of unknown
    // rank (`dimensions` is `null`) makes no shape claim, so it is not one.
    matrixFact: !!dims && dims.length === 2,
    typeIsUnknown: t === 'unknown',
    // A descriptor has no value channel that separates a symbol holding a
    // set from a valueless one (its `collection` fact is also read from the
    // type), so the application is typed from the declaration.
    holdsUnindexedCollection: false,
  };
}

/** `isBroadcastCollectionType` on a type: an unbounded 1-D list or indexed
 * collection, or a union with such a branch. */
export function isBroadcastCollectionTypeOf(t: Type): boolean {
  return dimensionlessIndexedElement(t) !== undefined;
}

/** `isFixedShapeCollection` on a type: a `list` with a dimension list. A
 * tensor of unknown rank (`dimensions` is `null`) has no fixed shape, and
 * broadcasts like an abstract collection. */
export function isFixedShapeCollectionTypeOf(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r !== 'string' && r.kind === 'list') return !!r.dimensions;
  // A union of such lists (`matrix<2x2> | vector<2>`, an index into a
  // `broadcastable<matrix<2x2>>`; `vector<2> | vector<3>`), with or without
  // a `missing` arm, is mapped as each of its lists is. Read as no
  // collection, the application was typed as one cell: `Sqrt` of it was
  // `number`, which the value, a list, is not.
  if (typeof r === 'string' || r.kind !== 'union') return false;
  const present = r.types.filter((arm) => resolveTypeAlias(arm) !== 'missing');
  return (
    present.length > 0 &&
    present.every((arm) => {
      const a = resolveTypeAlias(arm);
      return typeof a !== 'string' && a.kind === 'list' && !!a.dimensions;
    })
  );
}

/**
 * Whether a handler's answer `t` states the shape of a collection, so that
 * the broadcast wrapper keeps it instead of re-wrapping the cell result: a
 * list with a dimension list (`Negate` of a matrix IS the operand's
 * matrix), a tensor of unknown rank, or a plain list whose elements are
 * read down to a non-list type (`list<list<integer>>` is two list levels
 * of integers, its own shape). The element may also be a union whose arms
 * are lists or types that cannot be lists (`list<list<real> | real>`, the
 * sum of `L: list<list<integer> | integer>` and `0.5`): the handler typed
 * each arm of the operand's element, and wrapping its answer again nested
 * one list level too many (`list<list<list<real> | real> | list<real> |
 * real>`). A list arm of such a union is not read further: its elements
 * may be left open by the handler (`list<unknown>` for the deeper levels
 * of a self-referential alias) without making the answer shapeless. A
 * shapeless collection (`indexed_collection<…>` of `-Range(1, 5)`, a bare
 * `list`, a list of `any`) is not one, and the wrapper types it from the
 * operands.
 */
function handlerAnswerStatesShape(
  t: Type,
  seen?: AliasDescent,
  depth = 0
): boolean {
  if (depth > MAX_CELL_DEPTH) return false;
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (typeof r === 'string' || r.kind !== 'list') return false;
  if (r.dimensions !== undefined) return true;
  return elementStatesShape(r.elements, unfolded.seen, depth + 1);
}

/**
 * Whether the element type `el` of a plain list in a handler's answer is
 * read down to non-list types (`handlerAnswerStatesShape`): a type that
 * cannot be a list, a list that states its shape, or a union whose every
 * arm is a list or a type that cannot be a list (`inUnion` is true for an
 * arm). The alias unfold runs under the descent guard
 * (`unfoldAliasOnDescent`): a self-referential alias
 * (`type alias b = list<b | integer>`) that repeats on the path is the type
 * of an enclosing level, whose shape is the one being read, so it does not
 * decide the answer.
 */
function elementStatesShape(
  el: Type,
  seen: AliasDescent | undefined,
  depth: number,
  inUnion = false
): boolean {
  if (depth > MAX_CELL_DEPTH) return false;
  const unfolded = unfoldAliasOnDescent(el, seen);
  if (unfolded === undefined) return true;
  const r = unfolded.type;
  if (typeof r !== 'string' && r.kind === 'union')
    return r.types.every((arm) =>
      elementStatesShape(arm, unfolded.seen, depth, true)
    );
  if (typeof r !== 'string' && r.kind === 'list')
    return inUnion || handlerAnswerStatesShape(r, unfolded.seen, depth);
  // A plain list of `r` has the rank-1 reading exactly when `r` cannot be
  // a list (`staticCollectionDims`).
  return staticCollectionDims({ kind: 'list', elements: r }) !== null;
}

/**
 * The list type `r` with the cell type `cell`: the same shape when the
 * cells may carry its dimensions, nested plain lists of the same rank
 * otherwise (`shapedOrPlainListType`). A cell that gains a `missing` arm
 * keeps a numeric shape (`matrix<integer | missing^(2x2)>` is a tensor whose
 * cells may be absent, a spelling the parser reads back); a point cell does
 * not.
 */
function withCellType(
  r: ListType | CollectionType | BroadcastableType,
  cell: Type
): Type {
  if (
    r.kind === 'list' &&
    r.dimensions !== undefined &&
    !mayCarryDimensions(cell)
  )
    return shapedOrPlainListType(cell, r.dimensions);
  return { ...r, elements: cell };
}

/** `isLinearAlgebraCollection` on a type. */
export function isLinearAlgebraCollectionTypeOf(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (
    r === 'list' ||
    r === 'collection' ||
    r === 'indexed_collection' ||
    r === 'range'
  )
    return true;
  return (
    typeof r !== 'string' &&
    (r.kind === 'list' ||
      r.kind === 'collection' ||
      r.kind === 'indexed_collection')
  );
}

/** `isPossiblyCollectionTyped` on a view: a `broadcastable<T>`-typed operand
 * (or a union with such a branch), a top-typed APPLICATION, or a symbol
 * declared `any` or `value`, or a `Block` local typed by a top type, or a
 * parameter of type `unknown` that the body of its literal assigns. An
 * application typed by a top type beside absence markers only
 * (`missing | unknown`, an index into a `list<unknown>`) is read as that
 * top type (`topTypeBesideAbsence`). */
export function isPossiblyCollectionTypedView(
  v: BroadcastOperandView
): boolean {
  if (v.topTypedBlockLocal) return true;
  const resolved = resolveTypeAlias(v.type);
  const t =
    (v.isApplication ? topTypeBesideAbsence(resolved) : undefined) ?? resolved;
  if ((t === 'any' || t === 'value') && v.declaredTopSymbol) return true;
  if (t === 'unknown' || t === 'any' || t === 'value') return v.isApplication;
  if (typeof t === 'string') return false;
  if (t.kind === 'broadcastable') return true;
  // The open form of an application over an operand of type `unknown`
  // (`openDepthScalarArms`) may be a collection, as a `broadcastable<R>`.
  if (openDepthScalarArms(t) !== undefined) return true;
  if (t.kind !== 'union') return false;
  return t.types.some((branch) => {
    const b = resolveTypeAlias(branch);
    return typeof b !== 'string' && b.kind === 'broadcastable';
  });
}

/** Whether an operand descriptor may hold a collection that its type does
 * not show, so that a call of a function literal over it is typed by the
 * open form or by a top type. This is the case for a view that
 * `isPossiblyCollectionTypedView` accepts, for a symbol of type `unknown`
 * with no value that the body of an enclosing literal reads from outside it
 * (the `captured` fact: a later value of the symbol can be a list), and for
 * a descriptor typed `any` or `value` with no structure (a descriptor made
 * from a type only, which can be any value, also a list). The view is
 * `viewOfDescriptor(d)`; a caller that already has it passes it. */
export function descriptorMayBeOpenCollection(
  d: OperandDescriptor,
  view: BroadcastOperandView = viewOfDescriptor(d)
): boolean {
  if (isPossiblyCollectionTypedView(view)) return true;
  const structure = d.structureOf?.();
  if (structure === undefined) {
    const t = resolveTypeAlias(d.type);
    return t === 'any' || t === 'value';
  }
  return (
    resolveTypeAlias(d.type) === 'unknown' &&
    structure.kind === 'symbol' &&
    structure.captured === true
  );
}

/** Whether a type matches the absence-admitting collection top
 * `collection<any>`. */
function matchesCollectionShape(t: Type): boolean {
  return isSubtype(t, COLLECTION_SHAPE_TYPE);
}

/** The absence-admitting top of the set family, for the shape test in
 * {@link isAbstractCollectionTypeOf}. */
const SET_SHAPE_TYPE: Type = Object.freeze({
  kind: 'set',
  elements: 'any',
}) as Type;

/**
 * Whether `t` is an ABSTRACT collection type: it matches `collection<any>`,
 * but it is not an indexed collection, a set, a dictionary or a record. Such a
 * type does not fix the kind of its value: a symbol declared
 * `collection<number>` can hold a list, a range or a set. An element-wise
 * operator maps over the first two and does not map over the third, so its
 * application over such an operand may or may not be a collection.
 *
 * The bottom type `never` answers `false`. It is a subtype of every type, so
 * it matches `collection<any>`, but it is also a subtype of
 * `indexed_collection<any>`, so the tests below reject it; the explicit test
 * states the reason: a `never` operand has no value at all, so there is
 * nothing to map over.
 *
 * `isAbstractCollectionType()` in `boxed-function.ts` reads a boxed type and
 * delegates to this function.
 */
export function isAbstractCollectionTypeOf(t: Type): boolean {
  if (t === 'never') return false;
  return (
    matchesCollectionShape(t) &&
    !isSubtype(t, INDEXED_COLLECTION_SHAPE_TYPE) &&
    !isSubtype(t, SET_SHAPE_TYPE) &&
    !isSubtype(t, DICTIONARY_SHAPE_TYPE) &&
    !isRecordShapedType(t)
  );
}

/**
 * Whether an operand of type `t` may hold a collection of any kind, so that
 * the kind of a node built over it is known only from the value the operand
 * holds: an abstract collection type (`isAbstractCollectionTypeOf`), or a
 * type that says nothing about the value (`unknown`, `any`, `value`), such
 * as the type of an unresolved call `f(x)` or of a symbol declared `any`.
 *
 * `Join` and `Append` type their result `collection<T>` over such an
 * operand (`joinResultTypeD`, `library/collections.ts`), and the predicates
 * that follow the held values read such an operand as a source whose value
 * decides the kind (`abstractSourcesHoldIndexedValues`, `boxed-function.ts`,
 * and `producesSet`, `boxed-expression/listed-element.ts`).
 */
export function isKindOpenOperandType(t: Type): boolean {
  return (
    t === 'unknown' ||
    t === 'any' ||
    t === 'value' ||
    isAbstractCollectionTypeOf(t)
  );
}

/**
 * How an operand whose type admits an abstract collection
 * (`isAbstractCollectionTypeOf`) takes part in an element-wise broadcast.
 */
export interface AbstractCollectionCell {
  /** The type one cell of the broadcast sees for the operand. A type handler
   * called with this type answers the per-cell result of the operator;
   * called with the collection type, it answers a type that no cell has,
   * such as `collection<number> | integer` for `P + 1`. */
  readonly cell: Type;
  /** The element type of the abstract collection when that element is
   * itself an indexed collection (`collection<list<number>>`), else
   * `undefined`. The runtime broadcast descends into such an element to its
   * leaves, so the per-cell result must be wrapped to the rank of the
   * element (`nestedBroadcastResultType`): `Sin` of a held
   * `[[1, 2], [3, 4]]` is `list<list<number>>`. */
  readonly nestedElement: Type | undefined;
}

/**
 * The broadcast cell of an operand of type `t` when `t` admits an abstract
 * collection, or `undefined` when it does not, or when no sound cell can be
 * given (then the application keeps the typing it had before abstract
 * collections were lifted).
 *
 * Three spellings admit an abstract collection:
 * - the abstract collection itself, `collection<T>`: the cell is `T`;
 * - the same with an absence arm, `collection<T> | missing` (a restricted
 *   collection): the `missing` arm is ignored here, and the caller adds the
 *   absence back to the result as it does for any absent operand
 *   (`absorbOperandAbsence`);
 * - a union of scalar arms and an abstract collection,
 *   `number | collection<number>`: the value is a scalar, which the operator
 *   applies to, or a collection, which it may map over. The cell is the
 *   union of the scalar arms and `T`.
 *
 * The element of a bare `collection` is the placeholder `unknown`. A type
 * handler reads an `unknown` operand as "no evidence yet" and can type the
 * result from the other operands alone: `Add` answers `integer` for
 * `unknown + 1`, which a cell holding `0.5` contradicts. So the cell of a
 * bare collection is typed as the top of values, `value`, instead. (The bare
 * name admits absence markers too, but an absent cell is handled apart from
 * the element type: the `missing` arm of a union is skipped, and the
 * operators in `ABSENT_CELLS_PASS_THROUGH` pass absent cells through.)
 *
 * When the element is itself an indexed collection, the runtime broadcast
 * descends to its leaves, so the cell is the leaf type
 * (`broadcastCellType`) and the element is reported in `nestedElement` for
 * the rank wrap. A union with scalar arms has no single rank (a scalar cell
 * has none, a collection cell has the element's), and an element that is a
 * set, a dictionary, a record or another abstract collection is not mapped
 * over in a way a single cell type describes: in these cases the answer is
 * `undefined`. A string or a tuple element is a leaf of the broadcast.
 */
export function abstractCollectionCell(
  t: Type
): AbstractCollectionCell | undefined {
  const r = resolveTypeAlias(t);
  const arms =
    typeof r !== 'string' && r.kind === 'union' ? r.types : [r as Type];
  const scalars: Type[] = [];
  const collections: Type[] = [];
  for (const arm of arms) {
    const a = resolveTypeAlias(arm);
    if (a === 'missing' || a === 'never') continue;
    // A string is a collection of its characters in the lattice, and a tuple
    // is an indexed collection: neither is a scalar arm, and neither is an
    // abstract collection, so the union is not one this function types.
    if (isSubtype(a, 'string') || isTupleShapedType(a)) return undefined;
    if (matchesCollectionShape(a)) collections.push(a);
    else scalars.push(a);
  }
  if (collections.length === 0) return undefined;
  const collection =
    collections.length === 1 ? collections[0] : widen(...collections);
  if (!isAbstractCollectionTypeOf(collection)) return undefined;
  const raw = collectionElementType(collection);
  const element: Type = raw === undefined || raw === 'unknown' ? 'value' : raw;
  const e = resolveTypeAlias(element);
  if (
    !matchesCollectionShape(e) ||
    isSubtype(e, 'string') ||
    isTupleShapedType(e)
  ) {
    return {
      cell: scalars.length === 0 ? element : widen(...scalars, element),
      nestedElement: undefined,
    };
  }
  if (scalars.length > 0 || !isSubtype(e, INDEXED_COLLECTION_SHAPE_TYPE))
    return undefined;
  // The leaf of a bare `list` element is `unknown`, typed `value` for the
  // reason given above.
  const leaf = broadcastCellTypeOf(e);
  return { cell: leaf === 'unknown' ? 'value' : leaf, nestedElement: e };
}

/**
 * The present part of a GATED collection type, or `undefined` when `t` is not
 * one. A gated collection type is `missing | C`, where every arm of `C` is an
 * indexed collection that is not a string: a point, a list, or a union of
 * those. A restriction or a default-less `Which` gives this type:
 * `If(0 < t, PointList(0, 1))` is typed `missing | tuple<integer, integer>`,
 * and its value is the point or `Missing`.
 *
 * The broadcast lift reads the present part: without it, the `missing` arm
 * hides the point or the list from every shape test, and `Sin` of a
 * restricted point typed as the scalar `number`. A nominal value is atomic
 * whatever its representation, so a union with a nominal arm is not a gated
 * collection.
 */
export function gatedCollectionPresentType(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'union') return undefined;
  let absent = false;
  const arms: Type[] = [];
  for (const branch of r.types) {
    if (
      typeof branch !== 'string' &&
      branch.kind === 'reference' &&
      branch.alias !== true
    )
      return undefined;
    const b = resolveTypeAlias(branch);
    if (b === 'missing') absent = true;
    else if (b === 'never') continue;
    else if (
      !isSubtype(b, 'string') &&
      isSubtype(b, INDEXED_COLLECTION_SHAPE_TYPE)
    )
      arms.push(b);
    else return undefined;
  }
  if (!absent || arms.length === 0) return undefined;
  return arms.length === 1 ? arms[0] : widen(...arms);
}

/** The type of the application `v` without its collection arms, when it is
 * a union of a top type, absence markers and collections with at least one
 * collection arm (`topTypeBesideAbsence`), and `undefined` otherwise. */
function openApplicationType(v: BroadcastOperandView): Type | undefined {
  if (!v.isApplication || topTypeBesideAbsence(v.type) === undefined)
    return undefined;
  const r = resolveTypeAlias(v.type);
  if (typeof r === 'string' || r.kind !== 'union') return undefined;
  const arms = r.types.filter((b) => !isSubtype(b, 'collection'));
  if (arms.length === r.types.length) return undefined;
  return arms.length === 1 ? arms[0] : { kind: 'union', types: arms };
}

/** `v` with a gated collection type (`gatedCollectionPresentType`) replaced
 * by its present part, and with each `range` element of a collection read
 * as a `list<integer>` (`rangeElementsAsLists`). Every other fact is read
 * from `v`.
 *
 * The type of an application that is a top type beside collections
 * (`topTypeBesideAbsence`) is read without its collection arms. With
 * `g: (unknown) -> list<unknown>` and `x: any`, `g(x)[1]` is typed
 * `list<unknown> | unknown`. Its value can be a number, a list of any depth
 * or a point, as for an operand typed `unknown`. Read by its `list` arm, it
 * was typed as a list of one cell, and `Sin(g(x)[1])` lost its `tuple` arms,
 * although `g((1, 2))[1]` is the point `(1, 2)`. */
function presentView(v: BroadcastOperandView): BroadcastOperandView {
  const present = gatedCollectionPresentType(v.type) ?? openApplicationType(v);
  const t = rangeElementsAsLists(present ?? v.type);
  if (t === v.type) return v;
  return {
    type: t,
    get isSymbol() {
      return v.isSymbol;
    },
    get isApplication() {
      return v.isApplication;
    },
    get declaredTopSymbol() {
      return v.declaredTopSymbol;
    },
    get topTypedBlockLocal() {
      return v.topTypedBlockLocal;
    },
    get isCollection() {
      return v.isCollection;
    },
    get finiteBroadcastParticipant() {
      return v.finiteBroadcastParticipant;
    },
    get tuple() {
      return v.tuple;
    },
    get textAtom() {
      return v.textAtom;
    },
    get tensorShape() {
      return v.tensorShape;
    },
    get matrixFact() {
      return v.matrixFact;
    },
    typeIsUnknown: false,
    get holdsUnindexedCollection() {
      return v.holdsUnindexedCollection;
    },
  };
}

/** Whether `t` has a top-level `missing` arm: the whole value can be absent. */
function hasTopLevelMissing(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (r === 'missing') return true;
  return (
    typeof r !== 'string' &&
    r.kind === 'union' &&
    r.types.some((m) => resolveTypeAlias(m) === 'missing')
  );
}

/**
 * The operators that READ a cell of a collection operand rather than
 * computing a value from it: the point-coordinate accessors. They read the
 * coordinate of each point of a list of points. The coordinate of an absent
 * point (`Missing`, the masked cell of a restriction whose condition is
 * false) is a number, so it is `NaN`, the absent value of a number
 * (`PointY([(1, 2), Missing])` is `[2, NaN]`), and an absent coordinate of
 * a point is read as it is (`PointY((1, Missing))` is `Missing`). The
 * operators that COMPUTE a number from each point (`Distance`, `Norm`,
 * `Dot`) give `Missing` for an absent point instead, as an operator over
 * `Missing` does. The name of the set is older than the rule that the
 * coordinate of an absent point is `NaN`.
 */
export const ABSENT_CELLS_STAY_MISSING: ReadonlySet<string> = new Set([
  'PointX',
  'PointY',
  'PointZ',
]);

/**
 * The collection operators that do not compute a value from a cell
 * themselves: they reorder, select or index the cells of their collection operand (`Sort`,
 * `Reverse`, `Take`, `Filter`, …), put a new cell in among them (`Insert`,
 * `ReplaceAt`, `Append`), join or regroup the cells of their operands
 * (`Join`, `ListJoin`, `Partition`, `Zip`, `Union`, …), convert the kind of
 * the collection (`ListFrom`, `SetFrom`), answer one of the cells (`Find`,
 * `MaxBy`), answer positions (`Ordering`, `IndexOf`, `IndexWhere`,
 * `Position`, `ArgMax`), count cells (`Tally`, `Count`, `CountIf`), or test
 * that a cell is there (`Contains`). `Map` is here too, although it calls a
 * function on each cell: it gives the cell as it is to the function, and
 * what the function answers for that cell decides the result cell
 * (`Map(x ↦ x, L)` keeps an absent cell, `Map(x ↦ x + 1, L)` answers `NaN`
 * for it). An operator in this set that calls a function on a cell gets no
 * numeric absorption from the framework, so its `type` handler must widen
 * a result that it reads from a declared function type, which says nothing
 * about an absent cell (`withDeclaredCallbackAbsence`,
 * `library/collections.ts`: `Map(Sqrt, L)` is `list<number>`). An absent cell
 * does not make their answer absent: `IndexOf([1, Missing], 2)`
 * is `0`, typed `integer`, not `number`. An absent cell of
 * the operand (`[3, Missing, 1]`, typed `list<integer | missing>`) is then
 * an ordinary cell: it goes into the result as it is, or it only takes a
 * position in the order. `Sort([3, Missing, 1])` is `[1, 3, Missing]`.
 *
 * For these operators, an operand whose `missing` arm is only in its cells
 * is typed as it is (see `passesAbsentCellsThrough`). Its type binds the type
 * variables of the signature with the `missing` arm, so `Sort` of that list
 * is typed `list<integer | missing>`, and the numeric absorption of
 * `absorbOperandAbsence` is not applied, so `Ordering` of that list stays
 * `list<integer>`. Before, the operand gave no binding and the numeric
 * absorption applied: `Sort` was typed `list<unknown>`, `Reverse` `list` and
 * `Ordering` `list<number>`. A `type` handler gets the operand with the
 * `missing` arm too: before, `Join` and `ListJoin` got `list<integer | nan>`
 * for that list, and `Join(L, [2])` was typed `list<number>` although its
 * value holds the absent cell.
 *
 * An operand that can be absent AS A WHOLE (`Sort(Missing)`, a restricted
 * list) is not changed: the absence gate answers `Missing` for it.
 */
const ABSENT_CELLS_PASS_THROUGH: ReadonlySet<string> = new Set([
  'Sort',
  'Ordering',
  'Reverse',
  'Take',
  'Drop',
  'Rest',
  'Most',
  'Unique',
  'Dedup',
  'RandomShuffle',
  'RotateLeft',
  'RotateRight',
  'Cycle',
  'Filter',
  'TakeWhile',
  'DropWhile',
  'Slice',
  'Tally',
  'Insert',
  'ReplaceAt',
  'DeleteAt',
  'Append',
  'Join',
  'ListJoin',
  'Partition',
  'Chunk',
  'ChunkBy',
  'GroupBy',
  'Zip',
  'ListFrom',
  'SetFrom',
  'TupleFrom',
  'DictionaryFrom',
  'Values',
  'Union',
  'Intersection',
  'SetMinus',
  'Complement',
  'SymmetricDifference',
  'Map',
  'FlatMap',
  'Find',
  'MaxBy',
  'MinBy',
  'Contains',
  'IndexOf',
  'IndexWhere',
  'Position',
  'ArgMax',
  'ArgMin',
  'Count',
  'CountIf',
]);

/**
 * The collection operators whose `type` handler reads the absent cells of
 * the collection operand itself. `Reduce` computes from its cells, but with
 * no initial value it returns its only element unchanged
 * (`Reduce([Missing], Max)` is `Missing`), so its handler must see the
 * `missing` arm of the cells to put it in the result type. The handler also
 * does the numeric widening that the absorption of `absorbOperandAbsence`
 * does for the other operands. `Scan` keeps each running value as an
 * element of its result, and a running value computed with an absent cell
 * is `Missing`, so its handler reads the `missing` arm of the cells to put
 * it in the element type: `Scan([1, Missing, 3], Add)` is
 * `[1, Missing, Missing]`, typed `list<integer | missing>`; with the arm
 * removed, the result was typed `vector<integer^3>`, a type that does not
 * hold that value. `Any` and `All` apply a predicate to each
 * cell and answer `Missing` when an absent cell (or an absent answer of the
 * predicate) leaves the result undecided, so their handler reads the
 * `missing` arm of the cells and types the result `boolean | missing`.
 */
const ABSENT_CELLS_READ_BY_HANDLER: ReadonlySet<string> = new Set([
  'Reduce',
  'Scan',
  'Any',
  'All',
]);

/**
 * True when `operator` is one of the operators of
 * `ABSENT_CELLS_PASS_THROUGH` or `ABSENT_CELLS_READ_BY_HANDLER`, and an
 * operand of type `t` is absent only in its cells: `t` has a `missing` arm,
 * but not at the top level. Such an operand is typed as it is: its `missing`
 * arm is not stripped before the type variables are bound, and it does not
 * start the absorption of `absorbOperandAbsence`.
 */
export function passesAbsentCellsThrough(
  operator: string,
  operandType: Type | (() => Type)
): boolean {
  if (
    !ABSENT_CELLS_PASS_THROUGH.has(operator) &&
    !ABSENT_CELLS_READ_BY_HANDLER.has(operator)
  )
    return false;
  const t = typeof operandType === 'function' ? operandType() : operandType;
  return typeContainsMissing(t) && !hasTopLevelMissing(t);
}

/**
 * The present type of an operand of type `t` that can be absent as a whole,
 * at an operator of `ABSENT_CELLS_PASS_THROUGH` or
 * `ABSENT_CELLS_READ_BY_HANDLER`; `undefined` for any other operand or
 * operator. The caller asks only at a position that strips `missing` of an
 * operator that propagates absence.
 *
 * The present type is `t` without its top-level `missing` arm, with any
 * absent cells kept: `missing | list<integer | missing>` gives
 * `list<integer | missing>`, `missing | tuple<integer, missing>` gives
 * `tuple<integer, missing>`, and `missing | list<integer>` (or a restricted
 * list, `missing | vector<integer^2>`) gives the list. When the operand is
 * present, such an operator moves its cells into the result as they are,
 * exactly as for an operand that is absent only in its cells
 * (`passesAbsentCellsThrough`). So the type variables are bound from the
 * present type and the `type` handler is given the present type. The whole
 * absence is then added by the absorption of `absorbOperandAbsence`, as for
 * any operand that can be absent as a whole. Without this, the absent cells
 * were read as `NaN` and the operand bound no type variable: `Dedup(v)` with
 * `v: missing | list<integer | missing>` holding `[1, Missing]` was typed
 * `list<number> | missing`, and `Sort(v)` was typed `list<unknown> |
 * missing`, a type that does not hold the value.
 */
export function absentCellsPresentType(
  operator: string,
  t: Type
): Type | undefined {
  if (!movesAbsentCells(operator)) return undefined;
  if (!hasTopLevelMissing(t)) return undefined;
  const present = stripTopMissing(t);
  if (present === 'never') return undefined;
  // A structural alias is replaced by its definition (`missing | P`, with
  // `P` an alias of `tuple<integer, missing>`, gives the tuple), so that the
  // present type binds the type variables as its definition does.
  return resolveTypeAlias(present);
}

/**
 * True when `operator` is one of the operators of `ABSENT_CELLS_PASS_THROUGH`
 * or `ABSENT_CELLS_READ_BY_HANDLER`: the operators that move the cells of a
 * collection operand into their result without computing from them. A cheap
 * test, to ask before any walk of an operand type.
 */
export function movesAbsentCells(operator: string): boolean {
  return (
    ABSENT_CELLS_PASS_THROUGH.has(operator) ||
    ABSENT_CELLS_READ_BY_HANDLER.has(operator)
  );
}

/**
 * `absorbed`, the result type `result` after `absorbOperandAbsence`, with
 * the `missing` arm of `result` put back when the absorption removed it.
 *
 * For an application with an operand typed from its present type
 * (`absentCellsPresentType`), a `missing` arm of the result comes from an
 * absent cell that the operator answers as it is: `MaxBy` over
 * `[1, Missing]` can answer `Missing`. The absorption reads a numeric result
 * as `NaN` for the whole absence of the operand (`MaxBy(Missing, f)` is
 * `NaN`), and in doing so drops that arm: the result was typed `number`.
 * Both answers are possible, so the type is `number | missing`.
 */
export function withPresentCellAbsence(result: Type, absorbed: Type): Type {
  if (!provablyAdmits('missing', result) || provablyAdmits('missing', absorbed))
    return absorbed;
  return widen('missing', absorbed);
}

/**
 * The type of a THREADED operand without its top-level `missing` arm, or
 * `undefined` when it has none (or has nothing else).
 *
 * An operator that threads conditional values at a position (the
 * `threadsConditionals` flag of `types-definitions.ts`) applies itself to
 * the value of a restriction and moves the condition out: `f(If(c, v))` is
 * `If(c, f(v))`. Its type handler must then see the operand as the value
 * it is applied to, without the absent case (a restriction is typed
 * `missing | T`), and the absent case goes to the result. A `handle`
 * operator answers the absence marker of its result when the operand is
 * absent, so its result type gains the arm of that marker
 * (`withThreadedAbsence`). A `propagate` operator strips the arm with its
 * own machinery (`absorbOperandAbsence`).
 */
export function threadedPresentType(t: Type): Type | undefined {
  if (!hasTopLevelMissing(t)) return undefined;
  const present = stripTopMissing(t);
  return present === 'never' ? undefined : present;
}

/**
 * `t` with the absence arm of an application whose threaded operand can be
 * absent (`threadedPresentType`). The empty type and the error type are
 * kept as they are: they say the application has no value at all.
 *
 * The arm is the absence marker of the result's domain: `nan` when `t`,
 * less its `missing` arm, is a subtype of `number`, and `missing`
 * otherwise. An element read of an absent collection answers that marker
 * (user decision of 2026-09-26, `docs/ERROR-MODEL.md` §2): `First` of a
 * restricted pair of integers whose condition is false is `NaN`, typed
 * `integer | nan`, and `First` of a restricted list of points is `Missing`,
 * typed `missing | tuple<…>`. The evaluate handler reads the same marker
 * from this type (`absentScalarMarker()`, `validate.ts`).
 */
export function withThreadedAbsence(t: Type): Type {
  if (t === 'never' || t === 'error') return t;
  // `unknown` says nothing about the result yet, and `widen` treats it as
  // the empty case: `widen('missing', 'unknown')` is `missing`, which claims
  // the application is always absent. `At(At(m, 1), 2)` with `m` valueless
  // was typed `missing`, and the use of the result as a number then
  // inferred `m`'s elements as `real` instead of `number`. The result stays
  // `unknown`, which admits the absent case.
  if (t === 'unknown' || t === 'any') return t;
  // The arms are joined with `reduceType`, not with `widen`: widening climbs
  // the numeric ladder and answers a bare `number` for `integer ⊔ nan`,
  // which loses the element tier.
  const present = stripMissingFromType(t);
  if (present !== 'never' && isSubtype(present, 'number'))
    return reduceType({ kind: 'union', types: [t, 'nan'] });
  return widen('missing', t);
}

/** Whether `t` is a collection that is not a string: an operand beside
 * which an absent scalar broadcasts cell by cell. */
function isCellCollectionType(t: Type): boolean {
  return isSubtype(t, COLLECTION_SHAPE_TYPE) && !isSubtype(t, 'string');
}

/**
 * The result type of a `propagate` application, adjusted for its operands
 * that can be absent (their type has a `missing` arm, at any depth). `t` is
 * the result the type handler, the signature or the broadcast lift computed
 * for the present operands.
 *
 * An operator over `Missing` gives `Missing`: `Missing` is a result only
 * (`docs/ERROR-MODEL.md`, "`Missing` is a result only — user decision of
 * 2026-11-02"). A numeric result does not gain a `nan` arm for an absent
 * operand and is not widened to `number`: an absent operand is not `NaN`.
 * The rules:
 *
 * - An operand that is always absent (typed `missing`) beside operands that
 *   are not collections makes the result `missing`: `Missing + 2` and
 *   `Sin(Missing)` are typed `missing` and give `Missing`.
 * - An operand that may be absent as a whole (a top-level `missing` arm)
 *   beside operands that are not collections adds a `missing` arm to the
 *   result.
 * - An operand absent as a whole beside a list, at a BROADCASTABLE operator
 *   (`broadcastable`): the absence spreads over the cells of the list, and
 *   each leaf cell of the result gains a `missing` arm:
 *   `[1, 2, 3] + Missing` is `[Missing, Missing, Missing]`, typed
 *   `list<integer | missing>`. An operator that threads its conditional
 *   operands whole, such as `Dot`, gives `Missing` for an absent operand
 *   beside a list, and its result keeps a `missing` arm.
 * - An absent CELL of a collection operand (`list<T | missing>`) gives an
 *   absent result cell, and the result cell at that depth gains a `missing`
 *   arm: `Sin([1, Missing])` is `[Sin(1), Missing]`, typed
 *   `list<number | missing>`, and `[[1, 2], Missing] + 1` is
 *   `[[2, 3], Missing]`. When the absent cell meets a row of another
 *   operand, the kernel maps the absence over that row, and each leaf below
 *   that depth gains the arm instead (`[[1, 2], Missing] + [[1, 2], [3, 4]]`
 *   is `[[2, 4], [Missing, Missing]]`). A result cell that is a point gains
 *   the arm as a whole (`withAbsentPointCells`): `Sin([(0, 1), Missing])` is
 *   `list<missing | tuple<number, number>>`.
 * - An absent COORDINATE of a point operand (`tuple<integer, missing>`)
 *   gives an absent coordinate, or an absent result for an operator that
 *   computes one value from the coordinates (`withAbsentCoordinates`).
 *
 * `absentCellsStayMissing` is set for an operator that READS a cell rather
 * than computing a value from it (`ABSENT_CELLS_STAY_MISSING`, the
 * coordinate accessors). The coordinate of an absent point of a list is
 * `NaN`, the absent value of a number: `PointY([(1, 2), Missing])` is
 * `[2, NaN]`, and the result cell at the depth of the absent cell gains a
 * `nan` arm. An absent coordinate of a point is not absorbed: it is read as
 * it is, so `PointY((1, Missing))` is typed `missing`. A coordinate accessor
 * over an operand absent as a whole gives `NaN` when its result is a number
 * (`absentScalarMarker()`, `validate.ts`), so a numeric result gains a `nan`
 * arm, and is `nan` when the operand is always absent.
 *
 * A restriction (`If(c, x)`) is typed as its value `x`, with no `missing`
 * arm, so this function does not see it; where its condition fails, its
 * value is the absent value of its domain (`Sin(If(c, 2))` is `NaN` when
 * `c` is false).
 */
export function absorbOperandAbsence(
  t: Type,
  operandTypes: ReadonlyArray<Type>,
  absentCellsStayMissing = false,
  broadcastable = true
): Type {
  let wholeCells = false;
  // An operand absent as a whole beside a collection, at a broadcastable
  // operator: the absence spreads over every cell of the result.
  let besideCells = false;
  let absentCell = false;
  let whole = false;
  // An operand typed `missing` alone, not beside a collection: the value of
  // the application is always `Missing`.
  let alwaysAbsent = false;
  // The depths at which an operand has an absent cell (1 for the cells of
  // the operand, 2 for the cells of those cells), one set per operand, read
  // by `withAbsentCellMarkers` below.
  const absentDepths: Array<Set<number> | undefined> = [];
  // The absent coordinates of the operands that are tuples, read by
  // `withAbsentCoordinates` below.
  const coordinates: AbsentCoordinate[][] = [];
  for (let i = 0; i < operandTypes.length; i++) {
    const ot = operandTypes[i];
    if (!typeContainsMissing(ot)) continue;
    const wholeAbsence = hasTopLevelMissing(ot);
    const present = wholeAbsence ? stripTopMissing(ot) : ot;
    const coords = absentCoordinates(present);
    if (coords !== undefined) coordinates.push(coords);
    const depths = new Set<number>();
    collectAbsentCellDepths(present, 0, depths);
    if (depths.size > 0) absentDepths[i] = depths;
    // Absent CELLS (`list<T | missing>`). An operand can carry both kinds
    // of absence, `missing | list<T | missing>` — a symbol declared with
    // that type, or a list of restricted cells that may itself be absent —
    // and both readings must count: reading the cells only lost the
    // whole-absence arm, so such an operand under `Sin` was typed
    // `list<number>` while it answers `Missing` when it is absent as a
    // whole. (A restricted list, `[1, 2]{c}`, is typed
    // `missing | vector<integer^2>`, whole absence only: it stays one held
    // restriction while its condition is undecided.)
    //
    // An absent COORDINATE (a `missing` component of a tuple) is not
    // absorbed for an operator that reads coordinates
    // (`absentCellsStayMissing`): its handler saw the component as it is and
    // typed the coordinate it answers, `Missing` included.
    if (typeContainsMissing(present) && missingOutsideTuples(present)) {
      wholeCells = true;
      absentCell = true;
    }
    if (!wholeAbsence) continue;
    // Only a BROADCASTABLE operator spreads an absent operand over the cells
    // of a list beside it (`[1, 2, 3] + 2{c}` is `[NaN, NaN, NaN]`). An
    // operator that threads its conditional operands whole (`Dot`, a
    // `threadsConditionals` operator) computes on the present value and
    // answers `Missing` for an absent one, whatever stands beside it:
    // `Dot([P, Q]{c}, [R, S])` is `Missing` when `c` is false, so its type
    // keeps the `missing` arm.
    const besideCollection =
      broadcastable &&
      operandTypes.some(
        (other, j) =>
          j !== i &&
          isCellCollectionType(other) &&
          gatedCollectionPresentType(other) === undefined
      );
    if (!besideCollection) {
      whole = true;
      if (present === 'never') alwaysAbsent = true;
    } else {
      wholeCells = true;
      besideCells = true;
    }
  }
  let result = t;
  // An operand absent as a whole beside a list makes every leaf cell of the
  // result `Missing` (`[1, 2, 3] / Missing` is `[Missing, Missing,
  // Missing]`), whatever the cell type: each leaf cell gains a `missing` arm.
  // The type handler of `Add` and `Multiply` adds that arm itself, but the
  // handlers of `Divide`, `Power` and `Root` do not.
  if (besideCells) result = withAbsentPointCells(result, true);
  else if (wholeCells && absentCellsStayMissing) {
    // The coordinate of an absent point of a list is `NaN`, the absent value
    // of a number (`PointY([(1, 2), Missing])` is `[2, NaN]`): the result
    // cell at the depth of each absent cell gains a `nan` arm.
    const depths = new Set<number>();
    for (const ds of absentDepths) ds?.forEach((d) => depths.add(d));
    if (depths.size > 0) result = withAbsentCellMarkers(result, depths, 'nan');
  } else if (wholeCells) result = withAbsentPointCells(result, false);
  // An absent cell gives a `Missing` result cell (`[[1, 2], Missing] + 1` is
  // `[[2, 3], Missing]`): the result cell at that depth gains a `missing`
  // arm. An absent cell that meets a row of another operand is not marked
  // itself: the kernel maps the absence over that row
  // (`[[1, 2], Missing] + [[1, 2], [3, 4]]` is `[[2, 4], [Missing,
  // Missing]]`), so each leaf below that depth gains the `missing` arm
  // instead.
  if (absentDepths.length > 0 && broadcastable && !absentCellsStayMissing) {
    const marked = new Set<number>();
    let leavesBelow: number | undefined;
    absentDepths.forEach((depths, i) => {
      if (depths === undefined) return;
      for (const d of depths)
        if (
          !operandTypes.some(
            (other, j) => j !== i && definiteRowDepths(other).has(d)
          )
        )
          marked.add(d);
        else leavesBelow = Math.min(leavesBelow ?? d, d);
    });
    if (marked.size > 0)
      result = withAbsentCellMarkers(result, marked, 'missing');
    if (leavesBelow !== undefined)
      result = withMissingLeavesBelow(result, leavesBelow);
  }
  // An operator that reads cells and answers ONE of them (`PointY([1,
  // Missing])` reads the flat point `[1, Missing]` and answers its second
  // cell) answers `Missing` when that cell is absent, so a result that is not
  // provably a collection keeps a `missing` arm too. This is for an absent
  // CELL of an operand only: an operand absent as a whole (`PointX(Missing)`)
  // is answered `NaN` by the absence gate (`absentScalarMarker()`,
  // `validate.ts`) when the result is a number, so a numeric result gains
  // a `nan` arm, and is `nan` when the operand is always absent.
  if (
    absentCell &&
    absentCellsStayMissing &&
    !isSubtype(result, COLLECTION_SHAPE_TYPE)
  )
    result = withMissingArm(result);
  if (coordinates.length > 0 && !absentCellsStayMissing)
    result = withAbsentCoordinates(result, coordinates, broadcastable);
  if (!whole) return result;
  // A coordinate accessor (`absentCellsStayMissing`) answers `NaN` for an
  // operand absent as a whole when its result is a number (see above).
  if (absentCellsStayMissing && alwaysAbsent) return 'nan';
  if (absentCellsStayMissing && isSubtype(result, 'number'))
    return widen(result, 'nan');
  if (alwaysAbsent) return 'missing';
  return withMissingArm(result);
}

/** One component of a tuple operand that can hold `Missing`: `'absent'` when
 * the component is `missing` alone, `'maybe'` when it has a `missing` arm
 * beside a present type, `undefined` when it cannot be absent. */
type AbsentCoordinate = 'absent' | 'maybe' | undefined;

/** The absent coordinates of `t` when `t` is a tuple with at least one
 * component that can hold `Missing` (`tuple<integer, missing>`), and
 * `undefined` otherwise. */
function absentCoordinates(t: Type): AbsentCoordinate[] | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'tuple') return undefined;
  const coords = r.elements.map((e): AbsentCoordinate => {
    if (!typeContainsMissing(e.type)) return undefined;
    return stripMissingFromType(e.type) === 'never' ? 'absent' : 'maybe';
  });
  return coords.some((c) => c !== undefined) ? coords : undefined;
}

/**
 * `t`, the result of an operator over a tuple operand with an absent
 * coordinate, adjusted to the value that the operator gives: `Missing` is a
 * result only, and an operator over `Missing` gives `Missing`
 * (`docs/ERROR-MODEL.md`, "`Missing` is a result only — user decision of
 * 2026-11-02").
 *
 * The type handler sees an absent coordinate as `nan` (the operand type is
 * stripped with `stripMissingFromType(…, 'nan')`, because a handler needs a
 * numeric component to compute with), so a component of its result can carry
 * a `nan` arm that the value does not have: `(1, Missing) + (1, 1)` is
 * `(2, Missing)`, not `(2, NaN)`.
 *
 * - The point arithmetic computes a tuple component by component. When
 *   the result is a tuple of the same length as the operand, each result
 *   component follows the operand components at the same position: it is
 *   `missing` where an operand component is `missing` alone (the
 *   handler's `nan` for it is dropped), and it gains a `missing` arm where
 *   an operand component may be absent. `(1, Missing) + (1, 1)` and
 *   `2 · (1, Missing)` are typed `tuple<integer, missing>`.
 * - Any other result (a number, as for `Norm((1, Missing))`, or a tuple
 *   computed from several components, as for `Cross`) gains a `missing`
 *   arm: its value is `Missing` when a coordinate it reads is absent.
 */
function withAbsentCoordinates(
  t: Type,
  coordinates: ReadonlyArray<ReadonlyArray<AbsentCoordinate>>,
  broadcastable: boolean
): Type {
  const r = resolveTypeAlias(t);
  const n = coordinates[0].length;
  if (
    !broadcastable ||
    typeof r === 'string' ||
    r.kind !== 'tuple' ||
    r.elements.length !== n ||
    coordinates.some((c) => c.length !== n)
  )
    return withMissingArm(t);
  return {
    ...r,
    elements: r.elements.map((e, k) => {
      const marks = coordinates.map((c) => c[k]);
      if (marks.includes('absent')) return { ...e, type: 'missing' };
      if (marks.includes('maybe'))
        return { ...e, type: withMissingArm(e.type) };
      return e;
    }),
  };
}

/**
 * `t` with a `missing` arm. The general join `widen` ignores an `unknown`
 * operand (`widen('unknown', 'integer')` is `integer`), so
 * `widen('missing', 'unknown')` is `missing`, which says that the value is
 * always absent. For a result typed `unknown` the union is kept as it is:
 * `PointX(q)` with `q: missing | unknown` is typed `missing | unknown`, and
 * its value is a coordinate when `q` holds a point.
 */
function withMissingArm(t: Type): Type {
  return resolveTypeAlias(t) === 'unknown'
    ? reduceType({ kind: 'union', types: ['missing', t] })
    : widen('missing', t);
}

/** Whether `t` has a `missing` arm that can stand for a whole value or a
 * whole collection cell. A `missing` arm inside a tuple component is an
 * absent coordinate, not an absent cell, and does not count. */
function missingOutsideTuples(t: Type, seen?: AliasDescent): boolean {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | tuple<number, number>`)
  // stops when it reaches itself again, and that occurrence contributes no
  // members (`false`, the neutral answer for "some part has a `missing`
  // arm"). Without the guard the walk overflows the stack.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  const walk = (x: Type) => missingOutsideTuples(x, unfolded.seen);
  if (r === 'missing') return true;
  if (typeof r === 'string') return false;
  switch (r.kind) {
    case 'union':
    case 'intersection':
      return r.types.some(walk);
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable':
      return walk(r.elements);
    default:
      return false;
  }
}

/**
 * `t` with a `missing` arm added to every collection cell whose type is a
 * point: a cell whose every arm, less `missing`, is a tuple. An absent operand
 * cell makes such a result cell absent, and an absent point is `Missing`
 * (`docs/ERROR-MODEL.md`, the section on `Missing` in a numeric slot).
 * `list<tuple<number, number>>` becomes
 * `list<missing | tuple<number, number>>`. A numeric cell, a whole tuple
 * that is not in a collection, and a cell with a non-tuple arm are kept as
 * they are.
 */
function withAbsentPointCells(
  t: Type,
  anyCell = false,
  seen?: AliasDescent
): Type {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias stops when it reaches itself again. Without the
  // guard the walk overflows the stack. What the occurrence gives depends on
  // how it was reached:
  // - as a bare arm of its own union, with no constructor entered since the
  //   alias was last unfolded (`type alias cyc = cyc | tuple<number, number>
  //   | missing`), it adds no value of its own: it is returned unchanged, and
  //   the other arms, which are rewritten, hold every value;
  // - through a constructor (the inner `pts` of `type alias pts =
  //   list<pts> | list<tuple<number, number>>`), it stands for deeper cells,
  //   which this walk has not given their `missing` arm. Unchanged, it would
  //   claim those cells are present, so it gives `any`, which admits an
  //   absent cell at any depth.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return isBareCutOnDescent(t, seen) ? t : 'any';
  const r = unfolded.type;
  if (typeof r === 'string') return t;
  switch (r.kind) {
    case 'union': {
      const arms = r.types.map((x) =>
        withAbsentPointCells(x, anyCell, unfolded.seen)
      );
      if (arms.every((x, i) => x === r.types[i])) return t;
      return widen(...arms);
    }
    case 'list':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable': {
      const cell = r.elements;
      if (isCellListKind(resolveTypeAlias(cell))) {
        const inner = withAbsentPointCells(
          cell,
          anyCell,
          descendIntoConstructor(unfolded.seen)
        );
        return inner === cell ? t : withCellType(r, inner);
      }
      return anyCell || isPointCellType(cell)
        ? withCellType(r, widen('missing', cell))
        : t;
    }
    default:
      return t;
  }
}

/** Whether every arm of `t`, less its `missing` arm, is a tuple. */
function isPointCellType(t: Type): boolean {
  const r = resolveTypeAlias(t);
  // The bare `tuple` is a point of no stated arity.
  if (r === 'tuple') return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'tuple') return true;
  if (r.kind !== 'union') return false;
  let tuple = false;
  for (const arm of r.types) {
    const a = resolveTypeAlias(arm);
    if (a === 'missing') continue;
    if (a === 'tuple') {
      tuple = true;
      continue;
    }
    if (typeof a === 'string' || a.kind !== 'tuple') return false;
    tuple = true;
  }
  return tuple;
}

/** The list kinds whose `elements` are the cells of a broadcast. */
function isCellListKind(
  t: Type
): t is ListType | CollectionType | BroadcastableType {
  return (
    typeof t !== 'string' &&
    (t.kind === 'list' ||
      t.kind === 'collection' ||
      t.kind === 'indexed_collection' ||
      t.kind === 'broadcastable')
  );
}

/**
 * Add to `out` each depth at which `t` has a `missing` arm outside a tuple:
 * 1 for an absent cell of `t` (`list<list<integer> | missing>`), 2 for an
 * absent cell of a cell (`list<list<integer | missing>>`), and so on. A
 * `missing` component of a tuple is an absent coordinate, not an absent
 * cell, and is not read. A dimensioned list (`matrix<integer^(2x3)>`) holds its
 * leaf cells at the depth of its rank. The walk reads the same kinds as
 * `missingOutsideTuples`.
 *
 * A self-referential alias unfolds under the descent guard. Its occurrence
 * as a bare arm of its own union, with no constructor entered since it was
 * last unfolded, adds no value of its own, so it adds no depth. Reached
 * through a constructor, it stands for deeper cells that can be absent at
 * any depth, so every remaining depth is added.
 */
function collectAbsentCellDepths(
  t: Type,
  depth: number,
  out: Set<number>,
  seen?: AliasDescent
): void {
  if (depth > MAX_CELL_DEPTH) return;
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) {
    if (isBareCutOnDescent(t, seen)) return;
    for (let d = Math.max(depth, 1); d <= MAX_CELL_DEPTH; d++) out.add(d);
    return;
  }
  const r = unfolded.type;
  if (r === 'missing') {
    if (depth > 0) out.add(depth);
    return;
  }
  if (typeof r === 'string') return;
  if (r.kind === 'union' || r.kind === 'intersection') {
    for (const arm of r.types)
      collectAbsentCellDepths(arm, depth, out, unfolded.seen);
    return;
  }
  if (!isCellListKind(r) && r.kind !== 'set') return;
  collectAbsentCellDepths(
    r.elements,
    depth + collectionLevels(r),
    out,
    descendIntoConstructor(unfolded.seen)
  );
}

/**
 * The depths at which every cell of `t` is a collection: 1 when the cells
 * of `t` are lists, 2 when their cells are lists too, and so on
 * (`list<list<integer>>` and `matrix<2x2>` give `{1}`). The walk follows
 * the chain of list types and stops at the first cell that is not one, a
 * union included. An operand that can be absent as a whole has no such
 * depth.
 */
function definiteRowDepths(t: Type): Set<number> {
  const out = new Set<number>();
  let x = resolveTypeAlias(t);
  let depth = 0;
  for (let k = 0; k <= MAX_CELL_DEPTH && isCellListKind(x); k++) {
    const levels = collectionLevels(x);
    // The cells of a dimensioned list above its leaves are rows.
    for (let d = depth + 1; d < depth + levels; d++) out.add(d);
    depth += levels;
    const cell = resolveTypeAlias(x.elements);
    if (isCellListKind(cell)) out.add(depth);
    x = cell;
  }
  return out;
}

/** Whether `t` is the type of a point that can be absent: a union with a
 * `missing` arm whose other arms are all tuples (the bare `tuple` included,
 * a point of no stated arity). */
function isAbsentPointCellType(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'union') return false;
  return (
    r.types.some((a) => resolveTypeAlias(a) === 'missing') && isPointCellType(r)
  );
}

/**
 * Whether the leaf cells of the cell type `t` are points that can be absent
 * (`missing | tuple<…>`), or, with `isLeaf` set to `isPointCellType`,
 * points with or without a `missing` arm. The walk goes down through nested
 * lists, and through a row that can be absent (a union of ONE list arm and
 * `missing` arms, `list<missing | tuple<…>> | missing`), which is read as
 * its list arm. An alias unfolds under the descent guard; at a cut the
 * answer is `false`.
 */
function hasAbsentPointLeaves(
  t: Type,
  isLeaf: (t: Type) => boolean = isAbsentPointCellType
): boolean {
  let cell: Type = t;
  let seen: AliasDescent | undefined;
  for (let d = 0; d <= MAX_CELL_DEPTH; d++) {
    const unfolded = unfoldAliasOnDescent(cell, seen);
    if (unfolded === undefined) return false;
    let r = unfolded.type;
    seen = unfolded.seen;
    if (typeof r !== 'string' && r.kind === 'union') {
      let row: Type | undefined;
      let rowSeen: AliasDescent | undefined;
      let onlyRow = true;
      for (const arm of r.types) {
        const a = unfoldAliasOnDescent(arm, seen);
        if (a === undefined) return false;
        if (a.type === 'missing') continue;
        if (row !== undefined || !isCellListKind(a.type)) {
          onlyRow = false;
          break;
        }
        row = a.type;
        rowSeen = a.seen;
      }
      if (onlyRow && row !== undefined) {
        r = row;
        seen = rowSeen;
      }
    }
    if (!isCellListKind(r)) return isLeaf(r);
    cell = r.elements;
    seen = descendIntoConstructor(seen);
  }
  return false;
}

/**
 * Whether the element-wise kernel answers `Missing`, not `NaN`, for an
 * absent cell of a list whose type is `t`: the leaf cells are points that
 * can be absent (`hasAbsentPointLeaves`), and an absent point is `Missing`
 * (`docs/ERROR-MODEL.md`, the section on `Missing` in a numeric slot). For a
 * union type, every list arm must have such leaves, since the value can be
 * a list of any arm; the other arms (a `missing` arm, a scalar) do not hold
 * a list. `markAbsentPointCells` (`validate.ts`) replaces the `NaN` cells of
 * a list value by this predicate, and `absorbOperandAbsence` chooses the
 * marker of an absent cell by it, so the two cannot disagree.
 */
export function absentCellsArePoints(
  t: Type,
  isLeaf: (t: Type) => boolean = isAbsentPointCellType
): boolean {
  const unfolded = unfoldAliasOnDescent(t, undefined);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (isCellListKind(r)) return hasAbsentPointLeaves(r.elements, isLeaf);
  if (typeof r === 'string' || r.kind !== 'union') return false;
  let list = false;
  for (const arm of r.types) {
    const a = resolveTypeAlias(arm);
    if (!isCellListKind(a)) continue;
    if (!hasAbsentPointLeaves(a.elements, isLeaf)) return false;
    list = true;
  }
  return list;
}

/**
 * Whether the leaf cells of a list of type `t` are points, with or without
 * a `missing` arm: the test of `absentCellsArePoints()` with a leaf that
 * need not admit absence. A restricted point `If(c, P)` has the type of `P`,
 * with no `missing` arm (decision of 2026-11-02,
 * `docs/plans/2026-11-02-restriction-binding.md`), so a list that holds one,
 * `[P\{c\}, (2, 3)]`, is typed `list<tuple<…>>` although a cell can be
 * absent. `markAbsentPointCells` (`validate.ts`) reads this predicate when
 * an operand holds a restricted cell: a `NaN` cell is then that absent
 * point, `Missing`.
 */
export function cellsArePoints(t: Type): boolean {
  return absentCellsArePoints(t, isPointCellType);
}

/**
 * `t` with a `missing` arm added to each leaf cell (a cell that is not a
 * list) deeper than `below`. An absent cell of an operand at depth `below`
 * that meets a row of another operand is mapped over that row, so each
 * leaf of the result row can be `Missing`: `[[1, 2], Missing] + [[1, 2],
 * [3, 4]]` is `[[2, 4], [Missing, Missing]]`, typed
 * `list<vector<integer | missing^2>>`. The walk unfolds an alias under the
 * descent guard, and keeps a cut as it is.
 */
function withMissingLeavesBelow(
  t: Type,
  below: number,
  depth = 0,
  seen?: AliasDescent
): Type {
  if (depth >= MAX_CELL_DEPTH) return t;
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return t;
  const r = unfolded.type;
  if (typeof r !== 'string' && r.kind === 'union') {
    const arms = r.types.map((x) =>
      withMissingLeavesBelow(x, below, depth, unfolded.seen)
    );
    if (arms.every((x, i) => x === r.types[i])) return t;
    // Reduced, so that an arm that is `missing` already and an arm that
    // gained a `missing` arm give one `missing` arm.
    return reduceType({ kind: 'union', types: arms });
  }
  if (typeof r === 'string' || !isCellListKind(r)) {
    if (depth <= below || isSubtype('missing', t)) return t;
    return withMissingArm(t);
  }
  const cell = withMissingLeavesBelow(
    r.elements,
    below,
    depth + collectionLevels(r),
    descendIntoConstructor(unfolded.seen)
  );
  if (cell === r.elements) return t;
  return withCellType(r, cell);
}

/**
 * `t` with the absence marker `marker` added to each cell at a depth of
 * `depths` (`collectAbsentCellDepths`) that does not admit it. An absent
 * operand cell gives an absent result cell, and the element-wise kernel
 * answers `NaN` for it (`[[1, 2], Missing] + 1` is `[[2, 3], NaN]`), or
 * `Missing` when the cells of the result are points (`absentCellsArePoints`).
 * A numeric cell (`number`) already admits `NaN`, and a point cell already
 * has its `missing` arm (`withAbsentPointCells`); a collection cell had
 * neither, so `list<list<integer> | missing> + 1` was typed
 * `list<list<number>>`. With the marker it is `list<list<number> | nan>`.
 *
 * A dimensioned list type keeps its cells in one `elements` type
 * (`matrix` is `matrix<number^(?x?)>`): when a marker falls on an inner
 * depth, the list is written one level at a time, so the row can carry it
 * (`list<list<number> | nan>`). The walk unfolds an alias under the descent
 * guard, and keeps a cut as it is.
 */
export function withAbsentCellMarkers(
  t: Type,
  depths: ReadonlySet<number>,
  marker: 'nan' | 'missing',
  depth = 0,
  seen?: AliasDescent
): Type {
  if (depth >= MAX_CELL_DEPTH) return t;
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return t;
  const r = unfolded.type;
  if (typeof r === 'string') return t;
  if (r.kind === 'union') {
    const arms = r.types.map((x) =>
      withAbsentCellMarkers(x, depths, marker, depth, unfolded.seen)
    );
    if (arms.every((x, i) => x === r.types[i])) return t;
    return { kind: 'union', types: arms };
  }
  if (!isCellListKind(r)) return t;
  const levels = collectionLevels(r);
  // A dimensioned list with a marker at one of its inner depths is written
  // as a list of rows, one level at a time.
  let list: ListType | CollectionType | BroadcastableType = r;
  // A tensor of unknown rank (`dimensions` is `null`) has one level here
  // (`collectionLevels`): its cells take the marker as the cells of a plain
  // list do, and the type stays a tensor of unknown rank
  // (`tensor<number | nan>`).
  if (levels > 1 && r.kind === 'list' && r.dimensions) {
    let inner = false;
    for (let d = depth + 1; d < depth + levels; d++)
      if (depths.has(d)) inner = true;
    if (inner) {
      const [outer, ...rest] = r.dimensions;
      // An open length of rank 1 (`[-1]`) adds nothing to a plain list.
      const row: ListType =
        rest.length === 1 && rest[0] === -1
          ? { kind: 'list', elements: r.elements }
          : { kind: 'list', elements: r.elements, dimensions: rest };
      list = {
        kind: 'list',
        elements: row,
        ...(outer === -1 ? {} : { dimensions: [outer] }),
      };
    }
  }
  const cellDepth = depth + collectionLevels(list);
  let cell = withAbsentCellMarkers(
    list.elements,
    depths,
    marker,
    cellDepth,
    descendIntoConstructor(unfolded.seen)
  );
  if (depths.has(cellDepth) && !isSubtype(marker, cell)) {
    const c = resolveTypeAlias(cell);
    cell =
      typeof c !== 'string' && c.kind === 'union'
        ? { kind: 'union', types: [...c.types, marker] }
        : { kind: 'union', types: [cell, marker] };
  }
  if (cell === list.elements) return list === r ? t : list;
  return withCellType(list, cell);
}

/** `t` without its top-level `missing` arm (cells are kept as they are). */
function stripTopMissing(t: Type): Type {
  const r = resolveTypeAlias(t);
  if (r === 'missing') return 'never';
  if (typeof r === 'string' || r.kind !== 'union') return r;
  const arms = r.types.filter((m) => resolveTypeAlias(m) !== 'missing');
  if (arms.length === 0) return 'never';
  return arms.length === 1 ? arms[0] : widen(...arms);
}

/**
 * Whether an operator's declared broadcast exemptions stand this application
 * down from the element-wise lift: a `'tensors'` operator over a tensor, a
 * `'tuples'` operator over a tuple, a `'whole-collection-compare'` operator
 * over two or more collections, a `'single-collection-join'` operator over
 * its one collection.
 */
export function skipBroadcastForVectorOpsOnViews(
  def: BoxedOperatorDefinition | undefined,
  hasTensors: boolean,
  views: ReadonlyArray<BroadcastOperandView>
): boolean {
  const exemptions = def?.broadcastExemptions;
  if (exemptions === undefined || exemptions.length === 0) return false;
  const exempt = (label: BroadcastExemption) => exemptions.includes(label);

  if (exempt('tensors')) {
    if (hasTensors) return true;
    if (views.some((v) => v.type !== 'never' && v.matrixFact)) return true;
  }

  if (exempt('tuples') && views.some((v) => v.tuple)) return true;

  if (
    exempt('whole-collection-compare') &&
    views.filter(
      (v) =>
        !v.textAtom &&
        (v.isCollection ||
          v.tuple ||
          (v.type !== 'never' && isTupleOrTupleUnionShapedType(v.type)) ||
          isPossiblyCollectionTypedView(v) ||
          matchesCollectionShape(v.type))
    ).length >= 2
  )
    return true;

  if (
    exempt('single-collection-join') &&
    views.length === 1 &&
    !views[0].textAtom &&
    (views[0].isCollection ||
      (!views[0].typeIsUnknown &&
        views[0].type !== 'any' &&
        views[0].type !== 'never' &&
        matchesCollectionShape(views[0].type)))
  )
    return true;
  return false;
}

/** The leaf arity of a point-list type: the tuple arity at the bottom of a
 * (nested) list type, with the nesting rank; `undefined` arity for a numeric
 * leaf (a scalar sibling); `null` when the type is not such a list. */
function pointLeafArity(
  t: Type,
  rank: number,
  seen?: AliasDescent
): { arity: number | undefined; rank: number } | null {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | list<integer>`,
  // `type alias nest = list<nest>`) stops when it reaches itself again.
  // Where the walk is cut it answers `null` (not a point list), except for a
  // union arm that reaches its own alias as a bare arm, with no constructor
  // entered since the alias was last unfolded: that arm is skipped, since
  // its values are those of the other arms. A cut reached through a list
  // element stands for deeper lists, whose rank this walk has not read, so
  // it keeps the answer `null`. Without the guard the walk overflows the
  // stack.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return null;
  t = unfolded.type;
  seen = unfolded.seen;
  if (typeof t === 'string') return null;
  if (t.kind === 'union') {
    let result: { arity: number | undefined; rank: number } | null = null;
    for (const arm of t.types) {
      if (isBareCutOnDescent(arm, seen)) continue;
      // A `missing` arm is an absent cell (a restricted point inside a
      // list, `[P{c}, (2, 3)]`): it has no leaf of its own, and the cell
      // keeps the arity of the present arms. `absorbOperandAbsence` puts the
      // `missing` arm back on the result cell.
      const r = resolveTypeAlias(arm);
      if (r === 'missing') continue;
      // A tuple arm of a list CELL (`rank > 0`) is a point leaf, as a
      // tuple element is below. A number arm of a list cell is a number
      // leaf, as a number element is below: the cells of
      // `list<integer | missing>` are numbers or absent.
      const a =
        rank > 0 && typeof r !== 'string' && r.kind === 'tuple'
          ? tupleLeafArity(r, rank)
          : rank > 0 && r !== 'never' && isSubtype(r, 'number')
            ? { arity: undefined, rank }
            : pointLeafArity(arm, rank, seen);
      if (a === null) return null;
      if (result === null) result = a;
      else if (result.arity !== a.arity || result.rank !== a.rank) return null;
    }
    return result;
  }
  if (t.kind !== 'list' && t.kind !== 'indexed_collection') return null;
  // A tensor of unknown rank (`tensor<U>`, whose `dimensions` is `null`)
  // has no rank to count, so it is not a point list of a known rank.
  if (t.kind === 'list' && t.dimensions === null) return null;
  const dims = t.kind === 'list' ? (t.dimensions?.length ?? 1) : 1;
  const element = unfoldAliasOnDescent(
    t.elements,
    descendIntoConstructor(seen)
  );
  if (element === undefined) return null;
  const elt = element.type;
  if (typeof elt === 'string') {
    return isSubtype(elt, 'number')
      ? { arity: undefined, rank: rank + dims }
      : null;
  }
  if (
    elt.kind === 'list' ||
    elt.kind === 'indexed_collection' ||
    elt.kind === 'union'
  )
    return pointLeafArity(elt, rank + dims, element.seen);
  if (elt.kind === 'tuple') return tupleLeafArity(elt, rank + dims);
  // A numeric leaf that is an object type (a ranged number, `integer<2..3>`)
  // is a scalar sibling, as a primitive numeric leaf is above.
  return isSubtype(elt, 'number')
    ? { arity: undefined, rank: rank + dims }
    : null;
}

/** The point leaf of a tuple cell at nesting rank `rank`, or `null` when the
 * tuple is empty or has a component that could be a collection. */
function tupleLeafArity(
  t: TupleType,
  rank: number
): { arity: number; rank: number } | null {
  if (t.elements.length === 0) return null;
  if (t.elements.some((c) => typeCouldBeCollection(c.type))) return null;
  return { arity: t.elements.length, rank };
}

/** The tuple type at the bottom of a (nested) list type whose every level
 * has one element type (`list<list<tuple<integer, integer>>>` gives
 * `tuple<integer, integer>`), or `undefined` when `t` is not such a list. An
 * absent cell (a `missing` arm of an element) is not read: it has no point.
 * A union of other arms at any level gives `undefined`. The walk is bounded,
 * which also stops a self-referential alias. */
function pointLeafType(t: Type): TupleType | undefined {
  let x = resolveTypeAlias(t);
  for (let depth = 0; depth < 8; depth++) {
    if (typeof x === 'string') return undefined;
    if (x.kind !== 'list' && x.kind !== 'indexed_collection') return undefined;
    const element = resolveTypeAlias(
      stripMissingFromType(resolveTypeAlias(x.elements))
    );
    if (typeof element !== 'string' && element.kind === 'tuple')
      return element.elements.length === 0 ? undefined : element;
    x = element;
  }
  return undefined;
}

/** The common tuple arity of the point lists among the broadcasting operand
 * types, or `undefined` when they are not all point lists of one arity. A
 * scalar-leaf sibling (a collection of numbers) is admitted when its rank is
 * not higher than the rank of every point list: the broadcast then pairs
 * each point, or each row of points, with one number (`[[(1, 2)]]^[[2]]` is
 * `[[(1, 4)]]`, `[[(1, 2)]]^[2]` is `[[(1, 4)]]`), so each cell of the result
 * is a point. A collection of numbers deeper than a point list pairs a point
 * with a row of numbers (`pointsBesideDeeperNumbers`), and the point is then
 * repeated whole beside each number of the row. */
export function pointListArityOfTypes(
  types: ReadonlyArray<Type>
): number | undefined {
  let arity: number | undefined = undefined;
  let pointRank = Infinity;
  let scalarRank = 0;
  for (const t of types) {
    const leaf = pointLeafArity(t, 0);
    if (leaf === null) return undefined;
    if (leaf.arity === undefined) {
      scalarRank = Math.max(scalarRank, leaf.rank);
      continue;
    }
    pointRank = Math.min(pointRank, leaf.rank);
    if (arity !== undefined && arity !== leaf.arity) return undefined;
    arity = leaf.arity;
  }
  if (arity === undefined) return undefined;
  if (scalarRank > pointRank) return undefined;
  return arity;
}

/** Whether, among the broadcasting operand types, a collection of numbers
 * is deeper than a list of points. The broadcast then pairs a point with a
 * row of numbers, and the point is repeated whole beside each number of the
 * row (`liftsTuples`, `collection-utils.ts`): `[(1, 2)]^[[1, 2]]` is
 * `[[(1, 2), (1, 4)]]`. The cells of the result are points, at the rank of
 * the deepest operand. */
function pointsBesideDeeperNumbers(types: ReadonlyArray<Type>): boolean {
  let pointRank = Infinity;
  let scalarRank = 0;
  for (const t of types) {
    const leaf = pointLeafArity(t, 0);
    if (leaf === null) return false;
    if (leaf.arity === undefined) scalarRank = Math.max(scalarRank, leaf.rank);
    else pointRank = Math.min(pointRank, leaf.rank);
  }
  return pointRank !== Infinity && scalarRank > pointRank;
}

/** Whether the operand types are a list of points beside a deeper
 * collection of numbers (`pointsBesideDeeperNumbers`) and the handler's
 * answer `answer` is a list of points whose rank is the rank of the deepest
 * operand: the handler typed the pairing of each point with a row of
 * numbers itself, and its answer is the shape of the value. The ranks are
 * read down to the point or number leaves (`pointLeafArity`). */
function handlerTypedPointsBesideDeeperNumbers(
  answer: Type,
  types: ReadonlyArray<Type>
): boolean {
  if (!pointsBesideDeeperNumbers(types)) return false;
  const leaf = pointLeafArity(answer, 0);
  if (leaf === null || leaf.arity === undefined) return false;
  let deepest = 0;
  for (const t of types)
    deepest = Math.max(deepest, pointLeafArity(t, 0)?.rank ?? 0);
  return leaf.rank === deepest;
}

/** Whether a type is a tuple, or a union with a tuple branch (an alias is
 * unfolded first). */
/**
 * A scalar-or-collection union whose scalar side holds a tuple and whose
 * every dimensionless collection branch holds tuple-shaped elements — the
 * type of a valueless point-or-point-list symbol
 * (`tuple<…> | list<tuple<…>>`, with or without a mixed
 * `indexed_collection<number | tuple<…>>` arm).
 */
function isPointOrPointListUnion(t: Type): boolean {
  if (!hasTupleBranch(t)) return false;
  const branches = scalarOrCollectionUnionBranches(t);
  if (branches === undefined) return false;
  return branches.every((b) => {
    const element = dimensionlessIndexedElement(b);
    return element !== undefined && hasTupleBranch(element);
  });
}

/**
 * Whether `t` is a union whose every arm is a point (a tuple whose
 * components are scalars, `hasTupleArm`) or a list with dimensions, with at
 * least one arm of each kind: `tuple<number, number> | vector<number^2>`.
 * A tensor of unknown rank (`dimensions` is `null`) is not a list with
 * dimensions.
 */
function isPointOrShapedListUnion(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'union') return false;
  let point = false;
  let list = false;
  for (const arm of r.types) {
    const a = resolveTypeAlias(arm);
    if (typeof a !== 'string' && a.kind === 'list' && !!a.dimensions)
      list = true;
    else if (isTupleShapedType(a) && hasTupleArm(a)) point = true;
    else return false;
  }
  return point && list;
}

function hasTupleBranch(t: Type, seen?: AliasDescent): boolean {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | tuple<number, number>`)
  // stops when it reaches itself again, and that arm contributes no members
  // (`false`, the neutral answer for "some arm is a tuple"), so the union is
  // decided by its other arms. Without the guard the walk overflows the
  // stack.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  return (
    typeof r !== 'string' &&
    (r.kind === 'tuple' ||
      (r.kind === 'union' &&
        r.types.some((m) => hasTupleBranch(m, unfolded.seen))))
  );
}

export interface BroadcastLiftInput {
  /** The operator's definition. */
  readonly def: BoxedOperatorDefinition;
  /** The name of the operator (`Multiply`). */
  readonly operator: string;
  /** Whether operand `i` is a list or tuple literal that holds a float
   * literal with an integer value (`[2.0]`, `holdsIntegerValuedFloat`). Such
   * a cell is typed `integer`, but a product or a quotient with it is a
   * float, so a `rational` cell of the result is `real`. */
  readonly integerValuedFloat?: (i: number) => boolean;
  /** One view per operand. */
  readonly views: ReadonlyArray<BroadcastOperandView>;
  /** The per-element result the handler (or the signature) computed. */
  readonly sigResult: Type;
  /** `true` when `sigResult` is the declared result of the signature (no
   * type handler answered). The signature is solved against the CELLS of a
   * collection operand (`threadable`), so its result is the result for one
   * element as it stands, a collection result included: `FactorInteger` of
   * one integer is a list. `false` or absent when a type handler answered:
   * the handler saw the whole collection operand and may have answered a
   * collection type for it (`Negate` echoes the operand's type), so a
   * collection answer is not taken as the result for one element without a
   * second call at the cells (`perElementCollection` in
   * `broadcastLiftType`). */
  readonly sigResultIsPerElement?: boolean;
  /** Whether slot `i` maps a collection argument element-wise. `undefined`
   * when the signature declares no `broadcastable<T>` slot (then every slot
   * maps). */
  readonly mappable: ((i: number) => boolean) | undefined;
  /** Whether slot `i` maps exactly one rank (`slotMapsOneRank`,
   * `boxed-function.ts`): it is declared `broadcastable<T>` with a `T` that
   * can hold a list, and the call maps by the declared plan of an operator
   * with a handler (`handlerBroadcastPlan`). `undefined` when every slot
   * maps to the cells. */
  readonly mapsOneRank?: (i: number) => boolean;
  /** The `T` of slot `i` when it is declared `broadcastable<T>`, for an
   * operator with a handler plan (`handlerBroadcastPlan`, as
   * `mapsOneRank`); `undefined` otherwise. */
  readonly slotElement?: (i: number) => Type | undefined;
  /** `typesTupleArmsAsCells(def)`: a scalar-or-collection union operand
   * with a tuple arm beside a list of numbers is typed arm by arm, the tuple
   * arm as a cell of its own (`armwiseUnionBroadcastResultType`). `true`
   * only under a head of point arithmetic (the `'tuples'` exemption). */
  readonly armwiseTupleArms?: boolean;
  /** Some operand is a `List` literal with a readable shape. */
  readonly hasTensors: boolean;
  /** The per-element result of the handler called again with each
   * scalar-or-list union operand typed as its cell
   * (`scalarOrListUnionCellType`), or `undefined` when no operand is such a
   * union or the handler declines. Read only when every broadcast trigger
   * is such a union. */
  readonly unionCellResult?: () => Type | undefined;
  /** The per-element result of the handler called again with the operands
   * that trigger the abstract-collection lift typed as their cell
   * (`abstractCollectionCell`). `cells[i]` is the cell type of operand `i`,
   * or `undefined` for an operand that is not such a trigger: that operand
   * is described exactly as for the main handler call. `undefined` when the
   * handler declines. Read by arm 2, when an abstract collection operand is
   * what makes the result possibly a collection, and by arms 0 and 1 when
   * the main answer is a collection type, with each trigger typed as its
   * leaf cell (`perElementCollection` in `broadcastLiftType`). */
  readonly abstractCellResult?: (
    cells: ReadonlyArray<Type | undefined>
  ) => Type | undefined;
  /** As `abstractCellResult`, but a retyped operand is described by its
   * cell type alone, without the operand's structure: `cells[i]` is one ARM
   * of a declared union (`armwiseUnionBroadcastResultType`), and states
   * what the value is in that arm. Read by the arm-by-arm typing of a
   * scalar-or-collection union with a tuple arm, and by the typing of a list
   * of points beside a collection (`pointListBesideCollectionType`), where
   * `cells[i]` is the point or one element of a collection. */
  readonly armCellResult?: (
    cells: ReadonlyArray<Type | undefined>
  ) => Type | undefined;
}

/**
 * Whether an operand cannot make the broadcast lift apply: its type is a
 * numeric scalar type (`integer`, `real`, a numeric range, a number literal
 * type; `isNumericScalarType`) or a union of such types
 * (`complex | +oo | -oo`), and it does not hold a collection now
 * (`isCollection`, read only after the type).
 *
 * When every operand is such an operand, `broadcastLiftType` answers
 * `undefined`, so a caller can skip the lift and the input it builds for it.
 * Each arm declines for such operands: the type has no `missing` arm and no
 * collection arm (no gated present part, no scalar-or-collection union), no
 * tuple arm (the tuple arm finds no arity, the arm-by-arm typing has no
 * tuple), and no top type or `broadcastable<T>` arm (the visible-collection
 * arm and the possibly-a-collection arm find no trigger). The visible-collection arm also reads the value-level
 * `finiteBroadcastParticipant`, which is `false` for an operand that is not
 * a collection.
 *
 * `isCollection` is read instead of `finiteBroadcastParticipant` because it
 * has no side effect: `isFiniteCollection` of a block-local symbol with no
 * value records a read before the declaration
 * (`_noteCollectionReadBeforeDeclaration` in `boxed-symbol.ts`), and a
 * numeric scalar is not read as a collection. The operand's type is read
 * first, as the lift reads it.
 */
export function isNumericScalarOperandView(v: BroadcastOperandView): boolean {
  const t = resolveTypeAlias(v.type);
  if (
    !isNumericScalarType(t) &&
    (typeof t === 'string' ||
      t.kind !== 'union' ||
      !t.types.every((arm) => isNumericScalarType(resolveTypeAlias(arm))))
  )
    return false;
  return !v.isCollection;
}

/**
 * Whether the operand `d` is a list or a tuple literal that holds, at any
 * depth, a float literal with an integer value (`2.0` in `[2.0]`): a number
 * literal with no exact rational value whose type is rational.
 */
export function holdsIntegerValuedFloat(
  d: OperandDescriptor,
  depth = 0
): boolean {
  if (depth > 8) return false;
  const s = d.structureOf?.();
  if (s === undefined) return false;
  if (s.kind === 'number')
    return (
      s.rational === undefined &&
      d.type !== 'never' &&
      isSubtype(d.type, 'rational')
    );
  if (s.kind === 'list-literal' || s.kind === 'tuple')
    return s.elements.some((e) => holdsIntegerValuedFloat(e, depth + 1));
  return false;
}

/** `t` with each cell that is a rational and not an integer replaced by
 * `real`: the elements of a list, a tuple or a `broadcastable`, and the
 * members of a union. */
function rationalCellsAsReal(t: Type, depth = 0): Type {
  if (depth > 16) return t;
  const r = resolveTypeAlias(t);
  const isFraction = (x: Type): boolean =>
    x !== 'never' && isSubtype(x, 'rational') && !isSubtype(x, 'integer');
  if (typeof r === 'string') return isFraction(r) ? 'real' : t;
  if (r.kind === 'tuple')
    return {
      ...r,
      elements: r.elements.map((e) => ({
        ...e,
        type: rationalCellsAsReal(e.type, depth + 1),
      })),
    };
  if (
    r.kind === 'list' ||
    r.kind === 'broadcastable' ||
    r.kind === 'indexed_collection'
  )
    return { ...r, elements: rationalCellsAsReal(r.elements, depth + 1) };
  if (r.kind === 'union')
    return reduceType({
      kind: 'union',
      types: r.types.map((m) => rationalCellsAsReal(m, depth + 1)),
    });
  return isFraction(r) ? 'real' : t;
}

/**
 * The type of a `Multiply` or a `Divide` of a list of points (`list<Q>` for
 * a point type `Q`, the dividend of a `Divide`) beside a collection or an
 * operand that may be a collection, or `undefined` when this rule does not
 * apply.
 *
 * The value pairs the i-th point with the i-th ELEMENT of each collection
 * operand, and applies the head to each pair: with `p := [(1, 2), (3, 4)]`,
 * `p·[1, 2]` is `[(1, 2), (6, 8)]`, and `p·[[1, 2], [3, 4]]` is
 * `[[(1, 2), (2, 4)], [(9, 12), (12, 16)]]` (each point times a row). An
 * operand that may be a scalar or a collection (`broadcastable<number>`, an
 * application typed `unknown`) is a scalar beside every point, or a
 * collection paired by its elements, and each of its elements may be a
 * scalar or a collection of the same kind. So the result is a list whose
 * element is the head applied to one point and to one element of each
 * operand: the handler is called again with the list of points typed as its
 * point, each list of a known kind typed as its element (a tensor of unknown
 * rank `tensor<U>` as `broadcastable<U>`, an element of unknown type as
 * `broadcastable<unknown>`), and each operand that may be a scalar left as
 * it is. A list of points of a known length beside lists of the same known
 * length keeps that length. The handler types a point beside an operand that may be a list
 * itself (`pointBesidePartnersType`, `library/arithmetic.ts`).
 *
 * The other arms of the lift read the operand that may be a collection as a
 * scalar, or pair the list of points with the whole of a vector: `p·v` with
 * `v: vector<integer^2>` was typed `list<list<tuple<…>^2>>`, `p·t` with
 * `t: tensor<integer>` was typed `list<tuple<…>>` although `t` can be a
 * matrix, and `p/q` with `q: broadcastable<number>` had a type that depended
 * on whether `p` held a value at boxing (ROADMAP CE-504).
 *
 * The rule does not apply when the handler typed a list of points beside a
 * deeper collection of numbers with known dimensions itself (a matrix: the
 * answer is a matrix of points, `handlerTypedPointsBesideDeeperNumbers`,
 * read without the scalar factors, as in `2·p·M`),
 * when every other operand is a scalar number, or when another operand is a
 * point or a list of points (the product of two points has no value).
 */
function pointListBesideCollectionType(
  views: ReadonlyArray<BroadcastOperandView>,
  input: BroadcastLiftInput,
  sigResult: Type
): Type | undefined {
  if (input.operator !== 'Multiply' && input.operator !== 'Divide')
    return undefined;
  if (input.abstractCellResult === undefined) return undefined;
  if (input.mappable !== undefined) return undefined;
  // The element type of a list of points of rank 1 (a `list<Q>` or a
  // `vector<Q^n>`), or `undefined` for any other type.
  const pointElement = (t0: Type): Type | undefined => {
    const t = resolveTypeAlias(t0);
    if (typeof t === 'string' || t.kind !== 'list') return undefined;
    if (t.dimensions === null) return undefined;
    if (t.dimensions !== undefined && t.dimensions.length !== 1)
      return undefined;
    const leaf = pointLeafArity(t, 0);
    if (leaf === null || leaf.arity === undefined || leaf.rank !== 1)
      return undefined;
    return t.elements;
  };
  const points = views
    .map((v, i) => (pointElement(v.type) !== undefined ? i : -1))
    .filter((i) => i >= 0);
  if (points.length !== 1) return undefined;
  const at = points[0];
  if (input.operator === 'Divide' && at !== 0) return undefined;
  const others = views.filter((_, i) => i !== at);
  if (others.some((v) => v.tuple || hasTupleCell(v.type))) return undefined;
  if (others.every((v) => isNumericScalarOperandView(v))) return undefined;
  if (
    handlerTypedPointsBesideDeeperNumbers(
      sigResult,
      views.filter((v) => !isNumericScalarOperandView(v)).map((v) => v.type)
    )
  )
    return undefined;
  const cells: (Type | undefined)[] = [];
  for (let i = 0; i < views.length; i++) {
    const t = resolveTypeAlias(views[i].type);
    if (i === at) {
      cells.push(pointElement(t));
      continue;
    }
    // An application typed `unknown` (an element read `L[1]` of a
    // `list<unknown>`) may be a scalar or a list of any depth, as a
    // `broadcastable<unknown>` is, and is typed so. A bare `list` holds such
    // elements.
    if (
      t === 'list' ||
      t === 'indexed_collection' ||
      (t === 'unknown' && views[i].isApplication)
    ) {
      cells.push({ kind: 'broadcastable', elements: 'unknown' });
      continue;
    }
    // A `range` is a list of integers (`[1...10]`), so its element is an
    // `integer`. Described to the handler as a whole, it gave the cell the
    // union `range | tuple<…>`, and the result was typed as a list of lists
    // of points: with `n := [1...10]`, `n · PointList(m, m, v)` was typed
    // `list<list<tuple<integer, integer, real>>>`, and its value is a list
    // of points.
    if (t === 'range') {
      cells.push('integer');
      continue;
    }
    if (typeof t === 'string') {
      cells.push(undefined);
      continue;
    }
    if (t.kind === 'list' && t.dimensions === null) {
      cells.push({ kind: 'broadcastable', elements: t.elements });
      continue;
    }
    if (t.kind === 'list' || t.kind === 'indexed_collection') {
      const e = collectionElementType(t);
      if (e === undefined) return undefined;
      const r = resolveTypeAlias(e);
      cells.push(
        r === 'unknown' || r === 'any'
          ? { kind: 'broadcastable', elements: 'unknown' }
          : e
      );
      continue;
    }
    // A scalar, or an operand that may be a scalar or a collection, is
    // described as it is.
    cells.push(undefined);
  }
  // The retyped operands are described by their cell types alone
  // (`armCellResult`): an element `integer` of `[1, 2]` is then a stated
  // number, whose tier the handler keeps, where the structure of the list
  // literal would make it a number of unknown tier.
  let cell = (input.armCellResult ?? input.abstractCellResult)(cells);
  if (cell === undefined) return undefined;
  // The cells are described by type alone, so an integer-valued float
  // literal among them reads as an integer: `p·[2.0]` for
  // `p: list<tuple<rational, rational>>` has float components, and the
  // `rational` cells of the answer are `real`.
  if (
    input.integerValuedFloat !== undefined &&
    cells.some((c, i) => c !== undefined && input.integerValuedFloat!(i))
  )
    cell = rationalCellsAsReal(cell);
  if (cell === 'error' || cell === 'never') return cell;
  // A list of points of a known length paired with lists of the same known
  // length keeps the length: `[(1, 2), (3, 4)]·[1, 2]` is a list of two
  // points.
  const length = (t0: Type): number | undefined => {
    const t = resolveTypeAlias(t0);
    if (typeof t === 'string' || t.kind !== 'list') return undefined;
    return t.dimensions?.length === 1 ? t.dimensions[0] : undefined;
  };
  const n = length(views[at].type);
  const lists = views.filter((v, i) => i !== at && cells[i] !== undefined);
  if (
    n !== undefined &&
    n > 0 &&
    isTupleShapedType(resolveTypeAlias(cell)) &&
    lists.length > 0 &&
    lists.every((v) => length(v.type) === n)
  )
    return { kind: 'list', elements: cell, dimensions: [n] };
  return { kind: 'list', elements: cell };
}

/**
 * The plain list of the elements of `t` (`list<E>`) when `t` is a list of rank
 * 1 with a length (`vector<2>`, `list<tuple<real, real>^10>`), or
 * `undefined` for any other type. The plain list holds every value of `t`,
 * and its arms can be read one by one (`isArmedOperandType`), which those of
 * a list with dimensions cannot.
 */
function plainRankOneList(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  return typeof r !== 'string' &&
    r.kind === 'list' &&
    r.dimensions?.length === 1
    ? { kind: 'list', elements: r.elements }
    : undefined;
}

/** The length of `t` when it is a list of rank 1 with a known length
 * (`vector<2>` gives 2), or `undefined` for any other type. */
function rankOneLength(t: Type): number | undefined {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string' || r.kind !== 'list') return undefined;
  if (r.dimensions?.length !== 1 || r.dimensions[0] < 0) return undefined;
  return r.dimensions[0];
}

/**
 * `t` with the length `n` on each arm that is a plain list of rank 1 whose
 * elements may carry a dimension (`mayCarryDimensions`: a number, a tuple):
 * `list<real> | tuple<real, real>` with `n = 2` is
 * `vector<real^2> | tuple<real, real>`. Any other arm is kept.
 */
function withRankOneLength(t: Type, n: number): Type {
  const r = resolveTypeAlias(t);
  if (typeof r === 'string') return t;
  if (r.kind === 'union')
    return reduceType({
      kind: 'union',
      types: r.types.map((a) => withRankOneLength(a, n)),
    });
  if (
    r.kind === 'list' &&
    r.dimensions === undefined &&
    mayCarryDimensions(r.elements)
  )
    return { kind: 'list', elements: r.elements, dimensions: [n] };
  return t;
}

/** Whether every value of the type `t` is a list (`list<integer>`,
 * `vector<2>`), not a tuple, a string or a value that only may be a list. */
function isSurelyList(t: Type): boolean {
  return t !== 'never' && t !== 'nothing' && isSubtype(t, 'list');
}

/**
 * The type of a call that maps exactly one rank (`mapsOneRank`): some slot
 * that maps one rank holds a list, and the call maps every mapped list one
 * rank down, as the evaluation does (`mapsToCells`, `boxed-function.ts`).
 * The value is one list level around the result for one element:
 * `k := (a: broadcastable<value>) -> value` over `[[1, 2], [3, 4]]` calls
 * its handler with `[1, 2]` and with `[3, 4]`, and is a `list<value>`. The
 * other arms lift once for each rank of the operand.
 *
 * An element of a list at a slot that does not map one rank is passed to
 * the handler as it is, and must be a `T` of that slot: an element that is
 * a list where `T` cannot hold one is the `incompatible-type` error. With
 * `k2: (a: broadcastable<value>, b: broadcastable<number>) -> value`,
 * `k2([1, 2], [[10, 20], [30, 40]])` is a list of two such errors, typed
 * `list<error>`.
 *
 * `undefined` when no slot that maps one rank holds a list, and when no
 * mapped list has elements that can be lists: a list of scalars is mapped
 * the same way at one rank and at the cells, and the other arms type it.
 */
function oneRankLiftType(
  views: ReadonlyArray<BroadcastOperandView>,
  mappable: (i: number) => boolean,
  input: BroadcastLiftInput,
  sigResult: Type
): Type | undefined {
  const oneRank = input.mapsOneRank;
  if (oneRank === undefined) return undefined;
  const cells: Array<Type | undefined> = views.map((v, i) => {
    if (!mappable(i) || v.tuple || v.textAtom) return undefined;
    const r = resolveTypeAlias(v.type);
    if (typeof r === 'string' || r.kind !== 'list') return undefined;
    return collectionElementType(r) ?? 'any';
  });
  if (!cells.some((c, i) => c !== undefined && oneRank(i))) return undefined;
  if (cells.every((c) => c === undefined || cannotHoldAList(c)))
    return undefined;
  const refused = cells.some((c, i) => {
    if (c === undefined || oneRank(i)) return false;
    const t = input.slotElement?.(i);
    return t !== undefined && cannotHoldAList(t) && isSurelyList(c);
  });
  if (refused) return { kind: 'list', elements: 'error' };
  // The result for one element: the declared result, solved against the
  // elements, or the type handler called again with each mapped list typed
  // as its element (`abstractCellResult`).
  const element = input.sigResultIsPerElement
    ? sigResult
    : (input.abstractCellResult?.(cells) ?? 'any');
  return { kind: 'list', elements: element };
}

/**
 * How an arm `a` of the type of an operand leaves open the shape of an
 * element-wise application over the operand:
 *
 * - `'depth'`: a value of the arm can be a list whose depth or row lengths
 *   the type does not fix. This is a top type (`any`, `value`, `unknown`), a
 *   list whose cells can hold such a list (the bare `list`, `list<any>`), and
 *   a `broadcastable<T>` whose `T` can hold a list of an open length
 *   (`broadcastable<list<integer>>` can hold `[[1, 2], [3]]`).
 * - `'kind'`: the arm is a collection whose kind the type does not fix (an
 *   abstract `collection<T>`, which holds a list, a range or a set), or a
 *   set. The operator maps a list and does not map a set.
 * - `undefined`: the arm has a shape that the lift can read (a scalar, a
 *   point, a list of fixed depth).
 */
function openShapeOfArm(a: Type): 'depth' | 'kind' | undefined {
  const r = resolveTypeAlias(a);
  if (r === 'any' || r === 'value' || r === 'unknown') return 'depth';
  if (r === 'never' || r === 'missing') return undefined;
  if (isTupleShapedType(r) || isSubtype(r, 'string')) return undefined;
  const elements = broadcastableElementsOf(r);
  if (elements !== undefined)
    return mayHoldOpenLengthList(elements, undefined) ? 'depth' : undefined;
  const openCells = (): boolean => {
    const flags = { openLeaf: false };
    const cells = cellArmsOf(r, flags);
    return (
      flags.openLeaf || cells.some((c) => mayHoldOpenLengthList(c, undefined))
    );
  };
  if (isAbstractCollectionTypeOf(r)) return openCells() ? 'depth' : 'kind';
  if (isSubtype(r, SET_SHAPE_TYPE)) return 'kind';
  if (dimensionlessIndexedElement(r, undefined, true) !== undefined)
    return openCells() ? 'depth' : undefined;
  return undefined;
}

/**
 * The arms of the type `t` of an operand, read through transparent aliases
 * and through the members of a union, at the cells that an element-wise
 * application reaches: a list (with or without dimensions) or an indexed
 * collection is read as the arms of its elements, down to its leaves, a
 * `broadcastable<E>` as the arms of `E`, and an abstract collection as the
 * arms of its cell (`abstractCollectionCell`). A scalar, a point, a string
 * and a set are cells as they are: the operator does not map them. An
 * alias that repeats on the path of the descent (`json` in the elements of
 * `type alias json = list<json> | integer`) adds no cell: its cells are
 * those of the enclosing level. The descent stops at `MAX_CELL_ARM_DEPTH`
 * steps with the cell `any`.
 */
function cellArmsOf(
  t: Type,
  flags?: { openLeaf: boolean },
  inList = false,
  seen?: AliasDescent,
  depth = 0
): Type[] {
  if (depth > MAX_CELL_ARM_DEPTH) return ['any'];
  // An alias that repeats on the path (`json` in `list<json>`) is the type
  // of an enclosing level, whose cells are already read.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return [];
  const r = unfolded.type;
  const next = (x: Type, list = inList): Type[] =>
    cellArmsOf(x, flags, list, unfolded.seen, depth + 1);
  if (typeof r !== 'string' && r.kind === 'union') {
    // In the elements of a list, a list of open depth beside other arms
    // (the `list<any>` of the open form `R | list<R | list<any>>`) holds
    // lists whose cells are those of the other arms, as the open form
    // reads it: it adds no cell of its own. It marks a leaf whose shape the
    // type does not give (`flags.openLeaf`).
    const closed = inList ? r.types.filter((m) => !isOpenDepthList(m)) : [];
    if (closed.length > 0 && closed.length < r.types.length) {
      if (flags) flags.openLeaf = true;
      return closed.flatMap((m) => next(m));
    }
    return r.types.flatMap((m) => next(m));
  }
  if (r === 'missing' || r === 'never') return [];
  if (isTupleShapedType(r) || isSubtype(r, 'string')) return [r];
  const elements = broadcastableElementsOf(r);
  if (elements !== undefined) return next(elements, true);
  if (isAbstractCollectionTypeOf(r))
    return next(abstractCollectionCell(r)?.cell ?? 'value', true);
  if (r === 'list' || r === 'indexed_collection') return ['any'];
  if (
    typeof r !== 'string' &&
    (r.kind === 'list' || r.kind === 'indexed_collection')
  )
    return next(r.elements, true);
  if (r === 'range') return ['integer'];
  return [r];
}

/** Whether a value of the arm `a` can be a list whose rows differ in
 * length: a list with no dimensions, or an abstract collection, whose
 * elements can be lists. */
function holdsRaggedRows(a: Type): boolean {
  const r = resolveTypeAlias(a);
  if (isAbstractCollectionTypeOf(r)) {
    // An element that can be a list, alone or as an arm
    // (`collection<number | list<number>>`): the rows can differ.
    const e = collectionElementType(r);
    return e === undefined || !cannotHoldAList(e);
  }
  if (isTupleShapedType(r) || isSubtype(r, 'string')) return false;
  const e = dimensionlessIndexedElement(r);
  return e !== undefined && !cannotHoldAList(e);
}

/** Whether `t` is a list with no dimensions whose elements are a top type
 * (`list`, `list<any>`, `list<unknown>`, `list<value>`). */
function isOpenDepthList(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (r === 'list') return true;
  if (typeof r === 'string' || r.kind !== 'list' || r.dimensions !== undefined)
    return false;
  const e = resolveTypeAlias(r.elements);
  return e === 'any' || e === 'unknown' || e === 'value';
}

/** The most steps (a list level, a union, an alias) that `cellArmsOf`
 * descends. */
const MAX_CELL_ARM_DEPTH = 64;

/** The most combinations of cell arms that {@link openShapeLiftType} types
 * one by one. Beyond it, each operand is typed as the union of its cell
 * arms, in one call. */
const MAX_OPEN_SHAPE_CELL_COMBINATIONS = 64;

/**
 * The type of an element-wise application with a visible collection
 * operand (`triggers`) when an operand has an arm whose shape is open
 * (`openShapeOfArm`): a trigger that is a union with such an arm
 * (`collection<number> | list<tuple> | real`, `tuple<number, number> |
 * list`), or another operand of the broadcast that can hold a ragged list
 * (`v: broadcastable<list<integer>>` beside `[1, 2]`). `undefined` when no
 * operand has such an arm.
 *
 * The typing of a visible collection gives the result the shape of one
 * collection arm, and such an operand can give a value of another shape,
 * or a scalar: with `xs: collection<number> | list<tuple> | real`, `1 + xs`
 * is `6` for `xs := 5`, and with `p: tuple<number, number> | list`, `p / 2`
 * is `[[1/2, 1]]` for `p := [[1, 2]]`. So the result is read from the cells
 * only. `R`, the result for one cell, is the join of the handler's answers
 * for each combination of the cell arms of the operands (`cellArmsOf`),
 * where a combination that the handler refuses (`error`, `never`) adds
 * nothing. The answer is the open form `R | list<R | list<any>>`
 * (`openTriggerBroadcastType`) when an arm can hold a list of an open depth,
 * and `broadcastable<R>` when only the kind of a collection is open. When an
 * operand is a list for every value of its type, the result is a list: the
 * open form is put in one list level. The scalar arm `R` is kept otherwise.
 */
function openShapeLiftType(
  views: ReadonlyArray<BroadcastOperandView>,
  mappable: (i: number) => boolean,
  triggers: ReadonlyArray<BroadcastOperandView>,
  input: BroadcastLiftInput,
  cellResult: Type
): Type | undefined {
  if (triggers.length === 0) return undefined;
  let open: 'depth' | 'kind' | undefined;
  // The arms read at the top level, for the rule of a top type below.
  const topArms: { type: Type }[] = [];
  const note = (arm: Type): void => {
    const o = openShapeOfArm(arm);
    if (o === undefined) return;
    topArms.push({ type: arm });
    if (o === 'depth' || open === undefined) open = o;
  };
  // The operands other than the triggers that have an arm of an open shape:
  // a ragged `broadcastable<T>`, or a union with an arm of an open kind
  // (`collection<number> | tuple<number, number>` beside `[1, 2]`).
  const openOperands = new Set<BroadcastOperandView>();
  views.forEach((v, i) => {
    if (!mappable(i)) return;
    const r = resolveTypeAlias(v.type);
    if (triggers.includes(v)) {
      if (typeof r !== 'string' && r.kind === 'union')
        for (const arm of r.types) note(arm);
    } else if (broadcastableElementsOf(r) !== undefined && !hasOpenTopType(v)) {
      if (openShapeOfArm(r) !== undefined) openOperands.add(v);
      note(r);
    } else if (
      typeof r !== 'string' &&
      r.kind === 'union' &&
      !hasOpenTopType(v) &&
      r.types.some((arm) => openShapeOfArm(arm) === 'kind')
    ) {
      openOperands.add(v);
      for (const arm of r.types) note(arm);
    }
  });
  if (open === undefined) return undefined;
  // `broadcastable<R>` holds a tensor of `R`, whose rows have one length.
  // An arm of an operand that the broadcast maps whose rows can differ in
  // length (`list<list<number>>` beside `collection<number>` gives
  // `[[2, 3], [4]]`) makes the shape open in depth.
  if (
    open === 'kind' &&
    views.some((v, i) => {
      if (!mappable(i)) return false;
      const r = resolveTypeAlias(v.type);
      const arms =
        typeof r !== 'string' && r.kind === 'union' ? r.types : [r as Type];
      return arms.some(holdsRaggedRows);
    })
  )
    open = 'depth';
  // The cell arms of each operand that the broadcast maps: the triggers,
  // a collection of a fixed shape, and a `broadcastable<T>` operand.
  const flags = { openLeaf: false };
  const armsAt = views.map((v, i) => {
    if (!mappable(i)) return undefined;
    if (
      triggers.includes(v) ||
      openOperands.has(v) ||
      isFixedShapeCollectionTypeOf(v.type) ||
      broadcastableElementsOf(v.type) !== undefined
    ) {
      const arms = cellArmsOf(v.type, flags);
      return arms.length === 0 ? undefined : arms;
    }
    return undefined;
  });
  const results: Type[] = [];
  let rejected = false;
  const count = armsAt.reduce((n, a) => n * (a?.length ?? 1), 1);
  const ask = (cells: ReadonlyArray<Type | undefined>): boolean => {
    const r = (input.armCellResult ?? input.abstractCellResult)?.(cells);
    if (r === undefined) return false;
    if (r === 'error' || r === 'never') rejected = true;
    else results.push(r);
    return true;
  };
  let answered = true;
  if (count <= MAX_OPEN_SHAPE_CELL_COMBINATIONS) {
    const cells: (Type | undefined)[] = views.map(() => undefined);
    const visit = (i: number): void => {
      if (!answered) return;
      if (i === views.length) {
        answered = ask(cells);
        return;
      }
      const arms = armsAt[i];
      if (arms === undefined) return visit(i + 1);
      for (const arm of arms) {
        cells[i] = arm;
        visit(i + 1);
      }
      cells[i] = undefined;
    };
    visit(0);
  } else
    answered = ask(
      armsAt.map((a) =>
        a === undefined ? undefined : reduceType({ kind: 'union', types: a })
      )
    );
  let cell: Type;
  if (!answered) cell = cellResult;
  else if (results.length === 0) return rejected ? 'error' : undefined;
  else cell = reduceType({ kind: 'union', types: results });
  // A top-typed arm of an operand (`value` in `collection<number> |
  // list<real> | value`) may hold a point or a matrix, and a numeric
  // application over it is then one too: the application takes the top
  // type, as over a trigger typed `value` (`topTypeOfTriggers`).
  const top = topTypeOfTriggers(topArms, cell);
  if (top !== undefined) return top;
  // A cell of a top type, or a leaf that the type does not give
  // (`flags.openLeaf`), can be a point, which a head of point arithmetic
  // (`armwiseTupleArms`) gives back as a point: the open form then has a
  // `tuple` arm. A cell of another type is no point, and a point cell has
  // its answer in `cell` already.
  const pointCell =
    input.armwiseTupleArms === true &&
    (flags.openLeaf ||
      armsAt.some((a) =>
        (a ?? []).some((c) => {
          const x = resolveTypeAlias(c);
          return x === 'any' || x === 'value' || x === 'unknown';
        })
      ));
  const lifted =
    open === 'depth'
      ? openTriggerBroadcastType(cell, pointCell)
      : broadcastableOf(cell);
  const surelyList = views.some(
    (v, i) => mappable(i) && !v.tuple && !v.textAtom && isSurelyList(v.type)
  );
  // The list arms of the open form (`list<R | list<any>>`, and `R` itself
  // when it is a list) when the result is a list for every value.
  let result = lifted;
  if (surelyList && open === 'depth') {
    const r = resolveTypeAlias(lifted);
    const listArms =
      typeof r !== 'string' && r.kind === 'union'
        ? r.types.filter((m) => {
            const a = resolveTypeAlias(m);
            return typeof a !== 'string' && a.kind === 'list';
          })
        : [];
    // Every other arm is a scalar `R` or a point, which the list of the
    // open form holds as an element, not as the whole value.
    result =
      listArms.length > 0
        ? reduceType({ kind: 'union', types: listArms })
        : { kind: 'list', elements: lifted };
  }
  // An operator with the `'whole-collection-compare'` exemption compares
  // two collections as whole values, and its answer is then one scalar.
  if (input.def.broadcastExemptions.includes('whole-collection-compare'))
    return widen(cell, result);
  return result;
}

/**
 * The broadcast-lifted result type of an application, or `undefined` when no
 * lift applies and the caller's per-element result stands. The caller has
 * already decided that the operator is broadcastable (or declares
 * `broadcastable<T>` slots) and is not a lambda.
 */
export function broadcastLiftType(input: BroadcastLiftInput): Type | undefined {
  // Operands that are all numeric scalars make every arm decline
  // (`isNumericScalarOperandView`).
  if (input.views.every(isNumericScalarOperandView)) return undefined;
  const { def, hasTensors } = input;
  // A handler that echoes the type of its collection operand (`Negate`
  // answers `list<range>` for `[1..3, 4..6]`) is read with the same
  // `list<integer>` reading of a `range` element as the operands below.
  const sigResult = rangeElementsAsLists(input.sigResult);
  // A gated collection operand (a restricted point or list) lifts as its
  // present part. The caller adds the `missing` arm back
  // (`absorbOperandAbsence`).
  const views = input.views.map(presentView);
  const mappable = (i: number) =>
    input.mappable === undefined || input.mappable(i);

  {
    const t = oneRankLiftType(views, mappable, input, sigResult);
    if (t !== undefined) return t;
  }

  // An operand whose type is a union of points and of lists with
  // dimensions (`tuple<number, number> | vector<number^2>`) is typed arm by
  // arm, and the answers are joined. The value is a point or a list, and the
  // application has the shape of that value: `Sin` of the point is a point,
  // `Sin` of the vector a vector. No arm below reads such a union: it is not
  // a collection of a fixed shape, and its tuple arm is not a scalar beside
  // a list. So the application was typed as one cell (`number`), which
  // neither value is. An arm that does not lift (a norm head reads a point
  // as one value) has the answer of the handler.
  const split = views.findIndex(
    (v, i) => mappable(i) && isPointOrShapedListUnion(v.type)
  );
  if (split >= 0) {
    const base = views[split];
    const union = resolveTypeAlias(base.type) as { types: Type[] };
    const results: Type[] = [];
    for (const arm of union.types) {
      const a = resolveTypeAlias(arm);
      const isPoint = isTupleShapedType(a);
      const dims =
        typeof a !== 'string' && a.kind === 'list' ? a.dimensions : undefined;
      const view: BroadcastOperandView = {
        type: arm,
        isSymbol: base.isSymbol,
        isApplication: base.isApplication,
        declaredTopSymbol: false,
        topTypedBlockLocal: false,
        get isCollection() {
          return !isPoint && base.isCollection;
        },
        get finiteBroadcastParticipant() {
          return !isPoint && base.finiteBroadcastParticipant;
        },
        tuple: isPoint,
        textAtom: false,
        tensorShape: false,
        matrixFact: !!dims && dims.length === 2,
        typeIsUnknown: false,
        holdsUnindexedCollection: false,
      };
      results.push(
        broadcastLiftType({
          ...input,
          views: views.map((v, k) => (k === split ? view : v)),
        }) ?? sigResult
      );
    }
    return reduceType({ kind: 'union', types: results });
  }

  // A list of points beside a collection, or beside an operand that may be
  // one, under `Multiply` or `Divide` (`pointListBesideCollectionType`).
  // Before the open-operand arms below: they read a list of points beside
  // an application typed `unknown` with a `number` arm for each cell, which
  // no product of a point has.
  {
    const t = pointListBesideCollectionType(views, input, sigResult);
    if (t !== undefined) return t;
  }

  // An operand of the open form `R | list<R | list<any>>` (with or without a
  // `tuple` arm, `openDepthScalarArms`) is the result of an element-wise
  // application over an operand whose type says nothing about its value
  // (`openTriggerBroadcastType`). Its value can be a scalar of `R`, a point
  // or a list of any depth and shape, so an element-wise application over
  // it has the same open form: the handler is called again with the
  // operand typed as its scalar arms, and the answer for one cell is put in
  // the open form. With `L: list<unknown>`, `\sin(2·L[1])` is
  // `number | tuple | list<number | tuple | list<any>>`, as `2·L[1]` is: for
  // `L := [(1, 2)]` the value is the point `(sin 2, sin 4)`. Only when each
  // other operand is a scalar that cannot be a list or a point, or has an
  // open type too: a visible collection beside it takes the arms below.
  const openArms = views.map((v, i) =>
    mappable(i) ? openDepthScalarArms(v.type) : undefined
  );
  if (
    openArms.some((a) => a !== undefined) &&
    views.every(
      (v, i) =>
        openArms[i] !== undefined ||
        !mappable(i) ||
        (isPossiblyCollectionTypedView(v) && hasOpenTopType(v)) ||
        (cannotHoldAList(v.type) && !hasTupleBranch(v.type) && !v.tuple)
    )
  ) {
    const cell = input.abstractCellResult?.(openArms) ?? sigResult;
    if (cell === 'error' || cell === 'never') return cell;
    return openTriggerBroadcastType(cell, input.armwiseTupleArms === true);
  }

  // A visible collection beside an operand whose type says nothing about
  // its value (`hasOpenTopType`: an application typed `unknown`, the open
  // form, `broadcastable<unknown>`). The operator maps the collection, and
  // each cell is combined with the open operand, whose value can be a
  // scalar, a ragged list or a point: with `L: list<unknown>` and
  // `L := [[[1], [2, 3]]]`, `[1, 2] + L[1]` is `[[2], [4, 5]]`, which the
  // shape of the visible collection (`vector<integer^2>`) does not hold.
  // The value is a list whose elements have the open form of the result for
  // one cell. The handler is called again with each visible collection
  // typed as its cell.
  // A top type `any` or `value` keeps its own rules (`topTypeOfTriggers`),
  // and only a collection that is a list for every value of its type takes
  // this branch: a union with a scalar arm can give a scalar.
  const openIndex = views.findIndex(
    (v, i) =>
      mappable(i) &&
      isPossiblyCollectionTypedView(v) &&
      hasOpenTopType(v) &&
      !hasDeclaredTopType(v)
  );
  const isVisibleCollection = (v: BroadcastOperandView): boolean =>
    !v.tuple && !v.textAtom && isSubtype(v.type, LIST_OF_ANY);
  if (
    openIndex >= 0 &&
    views.some(
      (v, i) => mappable(i) && i !== openIndex && isVisibleCollection(v)
    )
  ) {
    const cell =
      input.abstractCellResult?.(
        views.map((v, i) =>
          mappable(i) && isVisibleCollection(v)
            ? broadcastCellTypeOf(v.type)
            : openArms[i]
        )
      ) ?? sigResult;
    if (cell === 'error' || cell === 'never') return cell;
    const lifted: Type = {
      kind: 'list',
      elements: openTriggerBroadcastType(cell, input.armwiseTupleArms === true),
    };
    // An operator with the `'whole-collection-compare'` exemption compares
    // two collections as whole values: when the open operand holds a
    // collection at run time, the answer is one scalar (`[1, 2] = L[1]` is
    // `True` for `L := [[1, 2]]`). The run-time shape of the open operand
    // decides, so the answer is the scalar result or the list.
    if (def.broadcastExemptions.includes('whole-collection-compare'))
      return widen(cell, lifted);
    return lifted;
  }

  // An operator with the `'whole-collection-compare'` exemption over two or
  // more definite collections applies whole-value semantics — a scalar
  // `boolean`, never a broadcast. The value-level skip tests `isCollection`,
  // which an unevaluated intermediate typed `vector<n>` does not satisfy, so
  // the same ≥2 rule is mirrored at the type level here.
  const typeLevelWholeCompareSkip =
    def.broadcastExemptions.includes('whole-collection-compare') &&
    views.filter(
      (v) =>
        v.isCollection || v.tuple || isLinearAlgebraCollectionTypeOf(v.type)
    ).length >= 2;
  if (typeLevelWholeCompareSkip) return undefined;

  // A visible collection beside an operand with an arm whose shape is open
  // (`openShapeLiftType`): the result is read from the cells only. Before
  // the rule that leaves a sum of tensors to its handler: the handler types
  // the shape of `[1, 2] + v` from the list literal, which a ragged `v` does
  // not have. Not when the handler answers `error` for the whole operands,
  // and not when another exemption of the operator keeps the handler's
  // answer (`String` joins its one collection into one string; a matrix
  // operand under `'tensors'`): the skip is read without the list literals.
  if (
    (sigResult !== 'error' || input.sigResultIsPerElement === true) &&
    !skipBroadcastForVectorOpsOnViews(def, false, views)
  ) {
    const t = openShapeLiftType(
      views,
      mappable,
      views.filter(
        (v, i) =>
          mappable(i) &&
          (isBroadcastCollectionTypeOf(v.type) ||
            isFixedShapeCollectionTypeOf(v.type) ||
            v.finiteBroadcastParticipant)
      ),
      input,
      // The result for one cell when the handler is not called again: a
      // declared result is solved against the cells already, and a
      // collection result is the result for one element (`FactorInteger`).
      input.sigResultIsPerElement === true || hasTupleBranch(sigResult)
        ? resolveTypeAlias(sigResult)
        : broadcastElementTypeOf(sigResult)
    );
    if (t !== undefined) return t;
  }

  if (skipBroadcastForVectorOpsOnViews(def, hasTensors, views))
    return undefined;

  // A handler that answers `error` for its operands (a `Multiply` of two
  // tensors whose lengths do not agree) answers for the whole application:
  // the value is the error, not a collection of errors.
  if (sigResult === 'error' && input.sigResultIsPerElement !== true)
    return undefined;

  // A handler declared with the `'collection-result'` exemption computes
  // its own collection typing (`matrix + scalar` is `matrix`); its
  // collection-bearing result is not re-wrapped.
  const handlerOwnsCollectionTyping =
    def.broadcastExemptions.includes('collection-result');
  const deferToHandler =
    handlerOwnsCollectionTyping &&
    (isSubtype(sigResult, COLLECTION_SHAPE_TYPE) ||
      (typeof sigResult !== 'string' &&
        sigResult.kind === 'union' &&
        sigResult.types.some((m) => isSubtype(m, COLLECTION_SHAPE_TYPE))));

  // The result for ONE element, when that result is itself a collection
  // (or a tuple): `ComplexRoots(8, 3)` is a list of three roots, so
  // `ComplexRoots([1, 8], 3)` is a list of two such lists. `undefined` when
  // the per-element result is not a collection, or when that cannot be
  // shown, and the lift then unwraps one rank of `sigResult` as before.
  // A collection answer of a type handler is ambiguous: the handler saw
  // the whole collection operand, and some handlers answer the operand's
  // collection type (`Negate` echoes it). So the handler is called again
  // with each trigger (`isTrigger`) typed as its leaf cell
  // (`broadcastCellType`), and only a collection answer of that call is
  // the result for one element. A declared result
  // (`sigResultIsPerElement`) is solved against the cells already.
  const perElementCollection = (
    isTrigger: (v: BroadcastOperandView, i: number) => boolean
  ): Type | undefined => {
    if (deferToHandler) return undefined;
    const points = pointCellTypes(isTrigger);
    // A handler can answer a scalar for a list of points that it does not
    // type (`Divide` of a list of rows of points by a matrix), while its
    // answer for the point cells is a point. So the cells are asked even then.
    const scalarResult = broadcastElementType(sigResult) === sigResult;
    if (scalarResult && points === undefined) return undefined;
    if (!scalarResult && input.sigResultIsPerElement === true)
      return resolveTypeAlias(sigResult);
    // An operand that is not retyped but MAY be a collection (an
    // application typed `unknown`, a `broadcastable<E>` operand) can make
    // the answer at the cells a collection too (`broadcastable<number>`),
    // and that collection is not the result for one element.
    if (
      views.some(
        (v, i) =>
          !isTrigger(v, i) &&
          (isPossiblyCollectionTypedView(v) ||
            abstractCollectionCell(v.type) !== undefined)
      )
    )
      return undefined;
    let answer = input.abstractCellResult?.(
      points?.cells ??
        views.map((v, i) =>
          isTrigger(v, i) ? broadcastCellTypeOf(v.type) : undefined
        )
    );
    // A cell of a collection of numbers beside the points may be zero, and
    // the answer for such a cell is part of the cell type: a point divided
    // by a zero cell of `[[0]]` is `(~oo, ~oo)`. The `Divide` handler types
    // a point divided by an `integer` cell with coordinates that hold `~oo`
    // and `NaN` (`real | infinity | nan`). The handler is also asked with
    // each such cell typed `number`, which admits every quotient, so that
    // the cell type holds the quotient by zero for any handler, not only for
    // one that applies that rule.
    if (answer !== undefined && points?.zeroCells !== undefined) {
      const zero = input.abstractCellResult?.(points.zeroCells);
      if (zero !== undefined && zero !== 'error' && zero !== 'never')
        answer = reduceType({ kind: 'union', types: [answer, zero] });
    }
    if (answer === undefined || broadcastElementType(answer) === answer)
      return undefined;
    // After a scalar answer for the whole operand, only a point answer for
    // the point cells is read: a collection answer there comes from the
    // structure of the operand, which the cells carry, not from one cell.
    if (scalarResult && !isTupleShapedType(resolveTypeAlias(answer)))
      return undefined;
    return resolveTypeAlias(answer);
  };

  // The cells of the triggers when a list of points is one of them, under a
  // head that does not broadcast over the components of a point: such a
  // head types a point whole (`Divide` scales it), so the cell of a list of
  // points, at any depth, is the point and not one of its components, and
  // the handler answers a point for it: `[[(1, 2)]] / 2` is `[[(1/2, 1)]]`,
  // a list of lists of points. A trigger that is a collection of numbers of
  // the same rank is paired cell by cell with the points, and its cell is a
  // number: each point of `[[(1, 2), (3, 4)]] / [[1, 2]]` is divided by one
  // number, and the cells of the result are points. A collection of numbers
  // of a lower rank is paired with rows of points, and each point of a row
  // is divided by the one number of the row: `[[(1, 2), (3, 4)]] / [2]` is
  // `[[(1/2, 1), (3/2, 2)]]`, so its cell is a number too, and the cells of
  // the result are points. `undefined` when no trigger is a list of points,
  // when a trigger is neither, when two lists of points have different
  // ranks, or when a collection of numbers is deeper than the points (a
  // list of points beside a matrix pairs each point with a row; the handler
  // types that pairing itself).
  //
  // `zeroCells` are the same cells with each number cell that may be zero
  // replaced by `number`, or `undefined` when no number cell may be zero.
  function pointCellTypes(
    isTrigger: (v: BroadcastOperandView, i: number) => boolean
  ):
    | {
        cells: (Type | undefined)[];
        zeroCells: (Type | undefined)[] | undefined;
      }
    | undefined {
    // `rank` is the rank of the lists of points, `numberRank` the largest
    // rank of the collections of numbers.
    let rank: number | undefined;
    let numberRank = 0;
    let point = false;
    let mayBeZero = false;
    const cells: (Type | undefined)[] = [];
    const zeroCells: (Type | undefined)[] = [];
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      if (!isTrigger(v, i)) {
        cells.push(undefined);
        zeroCells.push(undefined);
        continue;
      }
      const leaf = pointLeafArity(v.type, 0);
      if (leaf === null) return undefined;
      if (leaf.arity === undefined) {
        numberRank = Math.max(numberRank, leaf.rank);
        const cell = broadcastCellTypeOf(v.type);
        cells.push(cell);
        if (isSubtype({ kind: 'value', value: 0 }, cell)) {
          mayBeZero = true;
          zeroCells.push('number');
        } else zeroCells.push(cell);
        continue;
      }
      if (rank !== undefined && leaf.rank !== rank) return undefined;
      rank = leaf.rank;
      const p = pointLeafType(v.type);
      if (p === undefined) return undefined;
      point = true;
      cells.push(p);
      zeroCells.push(p);
    }
    if (!point || rank === undefined || numberRank > rank) return undefined;
    return { cells, zeroCells: mayBeZero ? zeroCells : undefined };
  }

  // The per-cell result the lift re-shapes. `broadcastElementType` unwraps
  // ONE rank — a handler-leaked `list<E>` or `scalar | list<E>` union — but
  // a declared TUPLE result is the structured value each cell holds
  // (`AbsArg([1, 2])` is `[(1, 0), (2, 0)]`), so a tuple result, or a union
  // with a tuple branch, stays the cell.
  const cellResult = hasTupleBranch(sigResult)
    ? resolveTypeAlias(sigResult)
    : broadcastElementTypeOf(sigResult);

  // Arm 1 (statically-visible collection): a materialized finite indexed
  // collection, an operand typed as an unbounded list / indexed collection,
  // or — unless the handler owns its collection typing — a fixed-shape
  // (dimensioned) intermediate such as `10^4·[1,2,3]`. The tests of the
  // type come first: `finiteBroadcastParticipant` can evaluate the source of
  // a lazy view (the count of `Range(1, Length(P))` evaluates `P`).
  const broadcasting = views.filter(
    (v, i) =>
      mappable(i) &&
      (isBroadcastCollectionTypeOf(v.type) ||
        (!deferToHandler && isFixedShapeCollectionTypeOf(v.type)) ||
        v.finiteBroadcastParticipant)
  );
  if (broadcasting.length > 0) {
    // An operand of an abstract collection type whose element is itself an
    // indexed collection (`collection<list<number>>`) takes part here
    // because it holds a list now, and the broadcast descends into that
    // list to its leaves. Its declared type has no rank (no dimensions), so
    // it is shaped as the list of its element that it holds: `Sin` of a held
    // `[[1, 2], [3, 4]]` is a list of lists, not a list of numbers.
    const types = broadcasting.map((v) => {
      const nested = abstractCollectionCell(v.type)?.nestedElement;
      return nested === undefined
        ? v.type
        : ({ kind: 'list', elements: nested } as Type);
    });
    // The result for one cell of a trigger typed `indexed_collection<E>` is
    // the result for one cell of a `list<E>`, and for a trigger typed
    // `range`, of a `list<integer>`: the handler is called again with each
    // such trigger typed as that list. Over the whole collection, a handler
    // can answer a type that is not the result for a cell of `E`: `Abs`
    // answered `real<0..> | signed_infinity` for
    // `indexed_collection<number>`, which leaves out `|NaN|`, where it
    // answers `nan | real<0..> | signed_infinity` for `list<number>`.
    let visibleCellResult = cellResult;
    const asLists = types.map((t): Type | undefined => {
      const r = resolveTypeAlias(t);
      if (r === 'range') return { kind: 'list', elements: 'integer' };
      return typeof r !== 'string' && r.kind === 'indexed_collection'
        ? { kind: 'list', elements: r.elements }
        : undefined;
    });
    if (asLists.some((t) => t !== undefined)) {
      const answer = input.abstractCellResult?.(
        views.map((v) => {
          const k = broadcasting.indexOf(v);
          return k < 0 ? undefined : asLists[k];
        })
      );
      if (answer !== undefined && answer !== 'error' && answer !== 'never')
        visibleCellResult = hasTupleBranch(answer)
          ? resolveTypeAlias(answer)
          : broadcastElementTypeOf(answer);
    }
    // A head that types a point whole (`Divide` scales a point), over a list
    // of points beside a deeper collection of numbers: the broadcast pairs
    // each point with a row of numbers and applies the head to the point and
    // to each number of the row, so the cells of the result are points, at
    // the rank of the deepest operand. A handler that types this pairing
    // itself (`pointListOverMatrixQuotientType` for `Divide`) answers a list
    // of points of that rank, with the matrix's dimensions when they are
    // known, and that answer is the result. The typing below reads the cell
    // of that answer and gives one list level around it for operands of
    // different ranks, `list<tuple<…>>`, which does not hold the value: a
    // list is read by its elements, and the elements of the value are rows
    // of points.
    if (handlerTypedPointsBesideDeeperNumbers(sigResult, types))
      return resolveTypeAlias(sigResult);
    // A point-or-point-list operand (a symbol declared
    // `tuple<number, number> | list<tuple<number, number>>` and left
    // valueless) is a lone scalar-or-collection union whose scalar branch is
    // a TUPLE. The arithmetic handlers type such an operand branch by branch
    // — `Add` widens the operands' unions, `Divide` maps the quotient over
    // each arm, `Negate` echoes the operand — so their answer already
    // carries the operand's list branch. Re-wrapping that answer around the
    // list branch below would nest it: `P / 2` typed
    // `list<list<tuple<…>> | tuple<…>> | tuple<…>`, and every further
    // operator added a rank (`P - Q` nested twice), a type no evaluated
    // value has. When every trigger is such a union and the handler answered
    // a union holding both a tuple branch and a collection branch, the
    // handler's answer IS the result, arms kept as the handler spelled them
    // (a declared three-arm union stays three arms, not the widest arm that
    // absorbs the others). The test is on the SHAPE of both sides: every
    // collection branch of the operands and of the answer holds points, so
    // the answer's list branch can only be the operand's list branch carried
    // through. A declared per-element result that merely has a tuple branch
    // beside a list of numbers (`tuple<…> | list<number>` applied to a
    // `number | list<number>` operand) is a cell like any other and still
    // takes the wrap below, as does a handler that answered a plain cell
    // (`number`, a tuple, a definite `list<E>`).
    if (
      isPointOrPointListUnion(sigResult) &&
      types.every((t) => isPointOrPointListUnion(t))
    )
      return resolveTypeAlias(sigResult);
    // A collection of a fixed shape beside the triggers that is not one of
    // them: under a handler that owns its collection typing
    // (`deferToHandler`), a list with dimensions is typed by the handler, not
    // by this lift, but the broadcast still maps it cell by cell. The two
    // arm-by-arm typings below type each other operand as the whole operand.
    // Such a list was then described to the handler as the whole list,
    // beside one cell of each trigger, and the answer, a list, was wrapped in
    // the list arm of the trigger: one list level too many. With
    // `P: list<tuple<real, real, real>>` and
    // `Q: list<tuple<real, real, real>^10>`, `P + Q` was typed
    // `list<list<tuple<real, real, real>>>`, and its value is a list of 10
    // points. So the two arm-by-arm typings are skipped beside such a list,
    // and the handler's answer for the whole operands is the result below.
    //
    // One exception: a trigger with a point as a top-level arm (`U` declared
    // `tuple<real, real> | list<real>`, the shape a host gives a Desmos
    // parameter), under a head that does not map over the components of a
    // point (`Add`, `Multiply`, `Divide`). The one-cell typing below would
    // use the handler's answer for the whole operands,
    // `tuple<real, real> | list<real>`, as the cell, and wrap it in one more
    // list: `list<list<real> | tuple<real, real>>` does not hold the value
    // `[11, 22]` of `U + W` for `U := [1, 2]`, `W := [10, 20]`. So the second
    // arm-by-arm typing below types such a trigger arm by arm. Beside it, each
    // list of rank 1 with a length (`vector<2>`), a trigger or not, is read
    // as the plain list of its elements (`list<E>`, `plainRankOneList`),
    // whose arms that typing reads one by one, and the length is put back on
    // the answer when every such list states the same length (`U + W` is
    // `vector<real^2>` for `W: vector<real^2>`): a value of another length
    // is an error. A collection of a higher rank (a matrix) is not read
    // (`null`), and the second typing is skipped then too. Under a head that
    // maps over the components of a point (`Power`), the components of the
    // point are paired with the elements of the list, which the arm-by-arm
    // typing does not describe, and the typing below stands.
    const fixedShapeLists: (Type | null | undefined)[] = views.map((v, i) => {
      if (
        !mappable(i) ||
        broadcasting.includes(v) ||
        !isFixedShapeCollectionTypeOf(v.type)
      )
        return undefined;
      return plainRankOneList(v.type) ?? null;
    });
    const fixedShapeBesideTriggers = fixedShapeLists.some(
      (t) => t !== undefined
    );
    const pointArmTrigger = types.some((t) => hasTupleBranch(t));
    const typesPointArmTrigger = pointArmTrigger;
    const readsFixedShape =
      typesPointArmTrigger && !fixedShapeLists.some((t) => t === null);
    // Every trigger a lone scalar-or-collection union, and some trigger has
    // a TUPLE scalar arm beside a collection arm that does not hold points
    // (`tuple<number, number> | list<number>`; the Desmos parameter shape
    // `number | list<number> | tuple<…> | tuple<…>`): the one-cell typing
    // below cannot describe such an operand (`scalarOrListUnionCellType`
    // declines a tuple arm), and wrapping the handler's answer for the
    // whole union nested a list level per operator. Each combination of
    // arms is typed as its own cell instead
    // (`armwiseUnionBroadcastResultType`): `2V` is
    // `list<number> | tuple<number, number>`, not the operand's union
    // wrapped once more. Only under a head whose handler types a tuple
    // operand (`armwiseTupleArms`): under a norm head (`|b|`) or a relational
    // operator the tuple is one value, and the one-cell typing below
    // stands. A union with no tuple arm (a recursive alias
    // `list<json> | integer`) keeps the one-cell typing too.
    if (
      !fixedShapeBesideTriggers &&
      input.armwiseTupleArms === true &&
      input.armCellResult !== undefined &&
      pointArmTrigger &&
      types.every((t) => scalarOrCollectionUnionBranches(t) !== undefined)
    ) {
      const armwise = armwiseUnionBroadcastResultType(
        views.map((v) => {
          const k = broadcasting.indexOf(v);
          return k === -1 ? undefined : types[k];
        }),
        input.armCellResult
      );
      if (armwise !== undefined) return armwise;
    }
    // A trigger whose CELL has a tuple arm: a list of numbers or points
    // (`list<number | tuple<number, number>>`, alone or as the list branch
    // of a `number | list<…>` union), or a symbol declared
    // `broadcastable<E>` that holds a list now, whose cell is `E`
    // (`broadcastable<tuple<number, number>>` holding `[(1, 2), (3, 4)]`).
    // The handler's one answer over the whole operand type lost the tuple
    // arm (`q^2` typed `list<number>` for a list of points, whose squares
    // are points), so each arm of the cell is typed as its own cell, the
    // answers of one element's arms are joined, and the list is shaped back
    // once (`[1, (1, 2)]` squared is one `list<number | tuple<…>>`), under
    // the same heads as above. Every trigger must be typed arm by arm for
    // the combination to be typed at all; a trigger of a fixed shape
    // (`vector<2>`) is not, and keeps the typing below. When every arm is
    // rejected (`L + 1` for a list of points) the application is `error`,
    // as the one-cell typing already answered for such a list: the empty
    // list, whose sum is `[]`, is left out on purpose, as it was.
    //
    // The same typing takes a trigger with a point as a top-level arm
    // (`U: tuple<real, real> | list<real>`) beside a trigger that is not a
    // union (`W: list<real>`), which the typing above does not take (it
    // needs every trigger to be a union), under the heads of
    // `typesPointArmTrigger`. Typed arm by arm, the point arm beside a number
    // cell has no sum and is left out, and `U + W` is `list<real>`.
    //
    // Not under `Multiply` or `Divide` for a union of collections only
    // (`isCollectionOnlyUnion`) beside another collection operand, when a
    // trigger is an `indexed_collection` of numbers (`holdsNumericPoint`):
    // such a trigger can hold a point, which these heads scale by each cell
    // of the other operand (with `a: list<number> | list<tuple<number,
    // number>>`, `a · u` for `u := (1, 2, 3)` and `a := [1, 2]` is a list of
    // points of length 3), and the arms of its element (`number`) do not
    // describe that value. The typing below adds those lists of points
    // (`asIndexedCollectionResult`), as it did before such a union was typed
    // arm by arm.
    const scalesPointByCollectionUnion =
      (input.operator === 'Multiply' || input.operator === 'Divide') &&
      types.some((t) => holdsNumericPoint(t)) &&
      types.some((t) => isCollectionOnlyUnion(t)) &&
      types.length + fixedShapeLists.filter((t) => t !== undefined).length > 1;
    if (
      (!fixedShapeBesideTriggers || readsFixedShape) &&
      input.armwiseTupleArms === true &&
      input.armCellResult !== undefined &&
      !scalesPointByCollectionUnion
    ) {
      // A `broadcastable<E>` trigger that holds a collection now holds the
      // collection arm of the broadcastable (`broadcastCollectionArm`):
      // `tensor<E>`, of any rank, when `E` cannot hold a list (a tuple, a
      // number), so that `P` declared `broadcastable<tuple<number, number>>`
      // can hold `[[(3, 4)], [(6, 8)]]`. A rank-1 `list<E>` does not hold
      // that value.
      //
      // Beside a trigger with a point arm, a trigger that is a list of rank 1
      // with a length (`vector<2>` that holds a value) is read as the plain
      // list of its elements, as a collection of a fixed shape beside the
      // triggers is (`readsFixedShape`).
      const armedTypes = types.map((t) => {
        const elements = broadcastableElementsOf(t);
        if (elements !== undefined)
          return broadcastCollectionArm(elements) as Type;
        return readsFixedShape ? (plainRankOneList(t) ?? t) : t;
      });
      const fixedLists = readsFixedShape
        ? fixedShapeLists.filter(
            (t): t is Type => t !== undefined && t !== null
          )
        : [];
      if (
        [...armedTypes, ...fixedLists].some(
          (t) => hasTupleCell(t) || (typesPointArmTrigger && hasTupleBranch(t))
        ) &&
        [...armedTypes, ...fixedLists].every((t) => isArmedOperandType(t))
      ) {
        const armwise = armwiseUnionBroadcastResultType(
          views.map((v, i) => {
            const k = broadcasting.indexOf(v);
            if (k !== -1) return armedTypes[k];
            return readsFixedShape
              ? (fixedShapeLists[i] ?? undefined)
              : undefined;
          }),
          input.armCellResult
        );
        if (armwise !== undefined && readsFixedShape) {
          // The length that every list read as a plain list states, if they
          // agree (`readsFixedShape`).
          const lengths = new Set(
            [
              ...types,
              ...views
                .filter((_, i) => fixedShapeLists[i] != null)
                .map((v) => v.type),
            ]
              .map((t) => rankOneLength(t))
              .filter((n): n is number => n !== undefined)
          );
          if (lengths.size === 1)
            return withRankOneLength(armwise, [...lengths][0]);
        }
        if (armwise !== undefined) return armwise;
      }
    }
    // Every trigger a LONE scalar-or-collection union (a valueless
    // `u: number | list<number>`): the result carries the union through
    // instead of claiming the definite `list<E>` that `u := 5` contradicts.
    // The handler typed the cell from the whole union, which is not a
    // number type, so it answered a wide cell (`2u` gave `number` for
    // `u: real | list<real>`). Typed again from the union's cell, it answers
    // the narrow one (`real`).
    // A per-element result that is a collection is the cell as it stands,
    // and is not unwrapped (`perElementCollection`).
    const elementCollection = perElementCollection((v) =>
      broadcasting.includes(v)
    );
    const unionCell =
      elementCollection === undefined &&
      input.unionCellResult !== undefined &&
      types.every((t) => scalarOrListUnionCellType(t) !== undefined)
        ? input.unionCellResult()
        : undefined;
    // An operand typed `broadcastable<E>` is not a trigger (it may be a
    // scalar), but it may also hold a tensor of any rank, and the broadcast
    // then maps the other operands against it: with `U: vector<real^3>` and
    // `B: broadcastable<number>` holding a 3 by 2 matrix, `U + B` is a 3 by
    // 2 matrix, not a `vector<3>`. Such an operand takes part in the shape
    // as its collection arm (`tensor<E>`), so the result is a tensor of
    // unknown rank. A union of such a type with scalars
    // (`broadcastable<real> | integer`) takes part in the same way.
    const possibleTensors = views.flatMap((v, i) => {
      if (!mappable(i) || broadcasting.includes(v)) return [];
      const cell = possibleTensorCell(v.type);
      return cell === undefined ? [] : [broadcastCollectionArm(cell) as Type];
    });
    const loneUnionCell =
      elementCollection ??
      (unionCell === undefined
        ? visibleCellResult
        : // A tuple result is the structured value of one cell, as for
          // `cellResult` above: it is not unwrapped.
          hasTupleBranch(unionCell)
          ? resolveTypeAlias(unionCell)
          : broadcastElementTypeOf(unionCell));
    const loneUnionResult = loneUnionBroadcastResultType(types, loneUnionCell);
    // Beside a possible tensor, the value has the shape of that tensor
    // whichever arm of the union holds: with `s: number | list<number>` and
    // `b: broadcastable<number>` holding a 2 by 2 matrix, `s / b` is a 2 by
    // 2 matrix for `s := [1, 2]` as for `s := 1`. The tensor arm joins the
    // union. A union arm `indexed_collection<number>` can hold a point,
    // which a product or a quotient scales by each cell of the tensor
    // (`pointScaledByCollectionsTypes`): with `a: indexed_collection<number>
    // | number`, `a := (1, 2)` and `b := [1, 2]`, `a · b` is
    // `[(1, 2), (2, 4)]`.
    if (loneUnionResult !== undefined) {
      if (possibleTensors.length === 0) return loneUnionResult;
      const arms = [
        loneUnionResult,
        shapedBroadcastResultType(possibleTensors, loneUnionCell),
      ];
      if (
        input.armwiseTupleArms === true &&
        (input.operator === 'Multiply' || input.operator === 'Divide')
      ) {
        const positions = broadcasting.map((v) => views.indexOf(v));
        arms.push(
          ...pointScaledByCollectionsTypes(
            [...types, ...possibleTensors],
            (k) =>
              k < types.length &&
              (input.operator === 'Multiply' || positions[k] === 0)
          )
        );
      }
      return reduceType({ kind: 'union', types: arms });
    }

    // A handler that owns its collection typing and answered a SHAPED
    // collection (`Negate` of a matrix IS the operand's matrix) is not
    // re-wrapped; a shapeless collection result (`indexed_collection<…>` of
    // `-Range(1,5)`) is upgraded by the wrapper below.
    if (
      deferToHandler &&
      isSubtype(sigResult, COLLECTION_SHAPE_TYPE) &&
      handlerAnswerStatesShape(sigResult)
    )
      return resolveTypeAlias(sigResult);

    // A list of points under a tuple-broadcasting head: each cell is a
    // tuple of the per-component result. A per-component result that is a
    // collection or a tuple is such a component too
    // (`perElementCollection`); a collection or tuple `cellResult` is not
    // known to be one, and is not wrapped.
    const perComponent = elementCollection ?? visibleCellResult;
    // For an operator that propagates absence, the result is shaped from
    // the PRESENT cells of the operands: an absent cell is given the marker
    // of its result cell afterwards (`absorbOperandAbsence`). Read with its
    // `missing` arm, the cell type `list<integer> | missing` is a union that
    // has no rank, and the shaping gave the scalar `list<R>` for a list of
    // rows, or mirrored the absent cell as a cell of `R`
    // (`list<list<R> | R>`) instead of a cell of the marker.
    const propagates = def.resolvedMissingBehavior === 'propagate';
    const absentCells = types.some((t) => typeContainsMissing(t));
    // The shape of the result also reads each possible tensor
    // (`possibleTensors` above).
    const shapeTypes = [
      ...(propagates && absentCells
        ? types.map((t) =>
            typeContainsMissing(t) ? stripMissingFromType(t, 'keep') : t
          )
        : types),
      ...possibleTensors,
    ];
    // For an operator that does not propagate absence, the result for an
    // absent cell is what its handler answers for a `missing` cell: `Missing`
    // for `Less` (`Less(Missing, 2)` is `Missing`), a boolean for `And`
    // (`And(Missing, False)` is `False`). The shaping mirrors an absent cell
    // of a ragged list as that answer (`broadcastShapedResultType`).
    const absentCell =
      !propagates && absentCells
        ? input.abstractCellResult?.(
            views.map((v) => (broadcasting.includes(v) ? 'missing' : undefined))
          )
        : undefined;
    // A handler answer `broadcastable<S>` over a list whose elements may be
    // tensors (`U + M` with `M: list<broadcastable<number>>`) is the answer
    // for one ELEMENT of the list, which may be a tensor, not for one cell.
    // The shape typing reads its per-element type as the result for one
    // cell, so the handler is asked again with each trigger typed as its
    // cell and each possible tensor (`possibleTensors`) typed as its element
    // type, and a scalar answer of that call is the result for one cell. A
    // declared per-element result (`sigResultIsPerElement`, a function whose
    // result for one number is a `broadcastable<number>`) is the result for
    // one cell already, and stays. So does the answer when an operand that
    // may be a collection cannot be typed as its cell (an application typed
    // `unknown`): the shape typing does not see that operand.
    let cellComponent = perComponent;
    if (
      elementCollection === undefined &&
      input.sigResultIsPerElement !== true &&
      broadcastableElementsOf(perComponent) !== undefined &&
      !views.some(
        (v, i) =>
          mappable(i) &&
          !broadcasting.includes(v) &&
          !isFixedShapeCollectionTypeOf(v.type) &&
          isPossiblyCollectionTypedView(v) &&
          possibleTensorCell(v.type) === undefined
      )
    ) {
      const answer = input.abstractCellResult?.(
        views.map((v, i) => {
          if (!mappable(i)) return undefined;
          // A collection of a fixed shape is not a trigger under a handler
          // that owns its collection typing (`deferToHandler`), but it is
          // mapped cell by cell all the same (`U` in `U + M`).
          if (broadcasting.includes(v) || isFixedShapeCollectionTypeOf(v.type))
            return broadcastCellTypeOf(v.type);
          return possibleTensorCell(v.type);
        })
      );
      if (
        answer !== undefined &&
        answer !== 'error' &&
        answer !== 'never' &&
        cannotHoldAList(answer)
      )
        cellComponent = answer;
    }
    // The operands' shape is kept when the per-element result may carry
    // dimensions, that is, when it cannot be a list (`Sin(M)` is a
    // `matrix<2x2>`, `M < 3` is a `matrix<boolean^(2x2)>`), and spelled as
    // nested plain lists otherwise.
    const shaped = shapedBroadcastResultType(
      shapeTypes,
      cellComponent,
      absentCell
    );
    if (input.armwiseTupleArms === true)
      return asIndexedCollectionResult(
        shaped,
        input.operator,
        types,
        broadcasting.map((v) => views.indexOf(v)),
        shapeTypes,
        // A collection of a fixed shape, mapped cell by cell but not a
        // trigger under a handler that owns its collection typing
        // (`u · [1, 2]` under `Multiply`).
        views
          .filter((_, i) => fixedShapeLists[i] !== undefined)
          .map((v) => v.type),
        absentCell
      );
    // The signature is read only for an operator that maps every operand
    // and is not user code: the
    // signature of a function literal can be derived when it is read.
    if (
      input.def._mapsEveryOperand === true &&
      !input.def.isUserFunctionDefinition &&
      someParameterNamesTupleBesideNumbers(input.def)
    )
      return withPointNormResult(input.operator, shaped, types);
    return shaped;
  }

  // Arm 2 (possibly a collection): the operand's collection-ness is not
  // statically knowable — it might broadcast at runtime or stay scalar, so
  // the honest result is `broadcastable<E>`.
  //
  // An operand of an ABSTRACT collection type (`collection<T>`, see
  // `isAbstractCollectionTypeOf`) is such an operand too, and so is an
  // operand whose type is such a collection with an absence arm or with
  // scalar arms (`abstractCollectionCell` lists the spellings). The declaration
  // admits a list or a range, over which the operator maps (the value is a
  // list), and a set, over which it does not map. So neither the scalar
  // result nor a list type is true for every value the declaration admits,
  // and `broadcastable<E>` (the scalar `E` or a list of `E`)
  // is. An operand that holds a list or a range NOW is a
  // `finiteBroadcastParticipant`, and arm 1 above has already typed the
  // application as a list from that value, as it does for any symbol. An
  // operand that holds a set NOW (`holdsUnindexedCollection`) is not mapped
  // over, and the application keeps the scalar type the handler computed
  // over it: for such an operand `broadcastable<E>` can be wrong, because
  // the result is not an element-wise result (`Abs` of a set is not the
  // absolute value of an element). Arm 1
  // also wins when another operand is an indexed collection (`P + [1, 2]`).
  // That is sound: the element-wise map then either gives a list or does not
  // apply at all (a set against a list gives an error value, not a scalar),
  // so the result is never the scalar `E`.
  //
  // The handler typed the cell from the COLLECTION type of the abstract
  // operand, which is not the type of any cell, so the cell is typed again
  // with each trigger typed as its cell (`abstractCellResult`). Only the
  // triggers are retyped: an operand at a slot that takes the whole
  // collection, and an operand that holds a set now, keep their own type.
  //
  // The predicates are tested in order of cost: the slot, then the type,
  // and only then the value-level predicates, which are getters over the
  // operand's value.
  const abstractCells = views.map((v, i) => {
    if (!mappable(i)) return undefined;
    const cell = abstractCollectionCell(v.type);
    if (cell === undefined) return undefined;
    if (v.finiteBroadcastParticipant || v.holdsUnindexedCollection)
      return undefined;
    return cell;
  });
  const abstractTrigger = abstractCells.some((c) => c !== undefined);
  if (
    abstractTrigger ||
    views.some((v, i) => mappable(i) && isPossiblyCollectionTypedView(v))
  ) {
    // A top-typed trigger (a symbol declared `any`, a call typed `any`) may
    // hold a point or a matrix as well as a list, and a NUMERIC application
    // over it is then a point or a matrix too (`\sin (1, 2)` is `(\sin 1,
    // \sin 2)`), which no `broadcastable<T>` admits: the application takes
    // the top type (user decision 2026-10-17, Tycho ledger row 379). A
    // result that is not numeric (a comparison, a predicate) is never a
    // point, and keeps the `broadcastable<T>` reading. The cell of an
    // abstract collection declared `collection<any>` is such a trigger too:
    // it may be a point, and `P + 1` already answers `any` for it.
    const top = topTypeOfTriggers(
      [
        ...views.filter(
          (v, i) => mappable(i) && isPossiblyCollectionTypedView(v)
        ),
        ...abstractCells.flatMap((c) =>
          c === undefined ? [] : [{ type: c.cell }]
        ),
      ],
      cellResult
    );
    if (top !== undefined) return top;
    // Every trigger typed `broadcastable<E>` (a declared parameter, a symbol
    // declared `broadcastable<number | tuple>`), and some `E` — or a plain
    // tuple-arm union operand beside them (`isScalarUnionWithTupleArm`) —
    // has a TUPLE arm: the per-element result is typed arm by arm over the
    // elements, as the visible-collection lift types a union with a tuple
    // arm, and wrapped once. The handler's one answer for the whole element
    // union lost the tuple arm: `p^2` for `p: broadcastable<number | tuple>`
    // typed `broadcastable<number>`, a type the value `(1, 4)` (the square
    // of a point `p`) does not have, since a tuple is not an indexed
    // collection. Arm by arm it types `broadcastable<number | tuple>`. Only
    // under a head whose tuple arm is a cell of its own (`armwiseTupleArms`):
    // a norm (`|p|`) or a comparison reads a point as one value, and keeps
    // the one answer. An arm combination the handler rejects contributes
    // nothing (`p + 1` is `broadcastable<number>`: a point plus a number is
    // refused at boxing), and when every combination is rejected the
    // application is an error whatever the value, not a broadcast of one.
    // An abstract collection trigger (`collection<E>`) keeps the typing
    // below, which shapes its nested element.
    if (
      input.armwiseTupleArms === true &&
      input.armCellResult !== undefined &&
      !abstractTrigger
    ) {
      const armed = views.map((v, i) =>
        mappable(i) ? armedOperandType(v) : undefined
      );
      if (
        armed.some((t) => t !== undefined && hasTupleArm(t)) &&
        views.every(
          (v, i) =>
            !mappable(i) ||
            !isPossiblyCollectionTypedView(v) ||
            broadcastableElementsOf(v.type) !== undefined
        )
      ) {
        const armwise = armwiseUnionBroadcastResultType(
          armed,
          input.armCellResult
        );
        // Every arm rejected (`d + 1` for `d: broadcastable<tuple<…> |
        // tuple<…>>`): `error`, as a list of points plus a number is typed
        // (arm 1); the empty collection is left out on purpose there too.
        if (armwise === 'error' || armwise === 'never') return armwise;
        if (armwise !== undefined) return broadcastableOf(armwise);
      }
    }
    const abstractCell = abstractTrigger
      ? input.abstractCellResult?.(abstractCells.map((c) => c?.cell))
      : undefined;
    // The handler typed `abstractCell` at the leaf cells, so a collection or
    // a tuple answer is the result for one element and is not unwrapped. A
    // declared per-element result that is a collection is kept the same way
    // (`perElementCollection`, which calls no handler when no operand is
    // retyped).
    let elements =
      abstractCell === undefined
        ? (perElementCollection(() => false) ?? cellResult)
        : broadcastElementType(abstractCell) === abstractCell
          ? abstractCell
          : resolveTypeAlias(abstractCell);
    // A trigger whose element is itself an indexed collection is mapped to
    // its leaves, so the per-leaf result is wrapped back to the rank of that
    // element (`AbstractCollectionCell.nestedElement`).
    const nested = abstractCells.flatMap((c) =>
      c?.nestedElement === undefined ? [] : [c.nestedElement]
    );
    if (nested.length > 0)
      elements = nestedBroadcastResultType(nested, elements);
    // A trigger whose type says nothing about its value (an application
    // typed `unknown`, such as an element read `L[1]` of `L: list<unknown>`
    // or a call of an undeclared function, or a trigger of a top type that
    // the numeric rule above did not answer) can hold a ragged list. The
    // operator maps such a list at its leaves, and `broadcastable<E>`
    // (`E | tensor<E>`) does not hold the value: with `L := [[[1], [2, 3]]]`,
    // `2·L[1]` is `[[2], [4, 6]]`. The answer is then `E | list<E |
    // list<any>>`, which holds a list of any depth and shape. A trigger
    // typed `broadcastable<T>` whose `T` can hold a list of an open length
    // (`list<integer>`) can hold a ragged list too (`[[1, 2], [3]]`), and
    // gets the same answer when the per-element result cannot hold such a
    // list (`v < 2` is `[[True, False], [False]]`, which `broadcastable<
    // boolean>` does not hold). A per-element result that can hold it
    // (`list<integer>` for `-v`) keeps `broadcastable<E>`, which holds the
    // value. Such a trigger holds a point only when `T` has a tuple arm, so
    // only then does the answer get the `tuple` arm of a top-typed trigger
    // (`sin(v)` is `number | list<number | list<any>>`).
    const triggerViews = views.filter(
      (v, i) => mappable(i) && isPossiblyCollectionTypedView(v)
    );
    const openTop = triggerViews.some((v) => hasOpenTopType(v));
    const ragged = openTop
      ? []
      : triggerViews.filter((v) => mayHoldRaggedList(v.type));
    if (
      openTop ||
      (ragged.length > 0 && !mayHoldOpenLengthList(elements, undefined))
    )
      return openTriggerBroadcastType(
        elements,
        input.armwiseTupleArms === true &&
          (openTop ||
            ragged.some((v) => {
              const t = broadcastableElementsOf(v.type);
              return t !== undefined && hasTupleArm(t);
            }))
      );
    return broadcastableOf(elements);
  }

  // No collection trigger, visible or possible, and some operand a union of
  // scalar arms with a TUPLE arm (a symbol declared
  // `number | tuple<number, number>` and left valueless): typed arm by arm,
  // for the same reason as a `broadcastable<E>` trigger above. The handler's
  // one answer for the whole union lost the tuple arm: `u^2` typed `number`,
  // which the value `(1, 4)` (the square of a point `u`) does not have. Arm
  // by arm it types `number | tuple<number, number>`.
  if (
    input.armwiseTupleArms === true &&
    input.armCellResult !== undefined &&
    views.some((v, i) => mappable(i) && isScalarUnionWithTupleArm(v.type))
  ) {
    // A whole-value `missing` arm (`missing | tuple<number, number>`, a
    // `Which` with no default) is not a cell: the operator gives `Missing`
    // for it, so it is removed before the typing and added to the result.
    let absent = false;
    const armwise = armwiseUnionBroadcastResultType(
      views.map((v, i) => {
        if (!mappable(i) || !isScalarUnionWithTupleArm(v.type))
          return undefined;
        const present = withoutMissingArm(v.type);
        if (present === v.type) return v.type;
        absent = true;
        return present;
      }),
      input.armCellResult
    );
    if (armwise !== undefined)
      return absent && armwise !== 'error' && armwise !== 'never'
        ? reduceType({ kind: 'union', types: [armwise, 'missing'] })
        : armwise;
  }

  return undefined;
}

/** The union `t` without its `missing` arm, or `t` itself when it has no
 * such arm. The arms are read through a transparent alias. */
function withoutMissingArm(t: Type): Type {
  const r = resolveTypeAlias(t);
  if (typeof r !== 'object' || r.kind !== 'union') return t;
  const arms = r.types.filter((x) => resolveTypeAlias(x) !== 'missing');
  if (arms.length === r.types.length || arms.length === 0) return t;
  return arms.length === 1 ? arms[0] : { kind: 'union', types: arms };
}

/** Whether a type has a tuple arm the arm-by-arm typing can shape: a
 * structural tuple (`tuple<number, number>`) whose components are scalars,
 * the bare `tuple` (a point of unknown arity), or a union with such an arm.
 * `hasTupleBranch` reads structural tuples only, which is what the cell
 * result and the point-or-point-list bypass need; the arm-by-arm typing
 * treats a bare `tuple` arm as a cell too. A tuple with a component that
 * could be a collection (`tuple<number, number | list<number>>`) is not
 * such an arm: the point arithmetic would then hold a collection
 * in a component the shaped tuple type does not admit, so the one-cell
 * typing stands for it (as the point-list lift declines it,
 * `pointLeafArity`). */
function hasTupleArm(t: Type, seen?: AliasDescent): boolean {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`): a
  // self-referential alias (`type alias cyc = cyc | tuple<number, number>`)
  // stops when it reaches itself again, and that arm contributes no members
  // (`false`, the neutral answer for "some arm is a tuple"). Without the
  // guard the walk overflows the stack.
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  if (r === 'tuple') return true;
  if (typeof r === 'string') return false;
  if (r.kind === 'tuple')
    return !r.elements.some((c) => typeCouldBeCollection(c.type));
  return (
    r.kind === 'union' && r.types.some((m) => hasTupleArm(m, unfolded.seen))
  );
}

/** Whether a trigger of the visible-collection lift has a tuple arm in its
 * CELL: a dimensionless list whose element has one, a union with a tuple
 * arm or with such a list branch, or a tuple itself. */
function hasTupleCell(t: Type, seen?: AliasDescent): boolean {
  // The alias unfolds under the descent guard (`unfoldAliasOnDescent`), as in
  // `hasTupleArm`: a self-referential alias stops when it reaches itself
  // again, and that arm answers `false`, the neutral answer for "some arm".
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return false;
  const r = unfolded.type;
  // A union of collections only (`list<number> | list<tuple^2>`): the cell
  // is that of the branch that holds, so each branch is read, a branch with
  // dimensions too. `dimensionlessIndexedElement` answers the element of
  // the first branch.
  if (typeof r !== 'string' && r.kind === 'union' && isCollectionOnlyUnion(r))
    return r.types.some((m) => {
      const element = dimensionlessIndexedElement(m, unfolded.seen, true);
      return element !== undefined && hasTupleArm(element, unfolded.seen);
    });
  const element = dimensionlessIndexedElement(r);
  if (element !== undefined) return hasTupleArm(element, unfolded.seen);
  if (typeof r !== 'string' && r.kind === 'union')
    return r.types.some((m) => hasTupleCell(m, unfolded.seen));
  return hasTupleArm(r, unfolded.seen);
}

/**
 * The result `list<C>` of the visible-collection lift as
 * `indexed_collection<C>` when a trigger is typed `indexed_collection<E>`
 * with numeric elements `E`, and `result` unchanged otherwise.
 *
 * Such a trigger can hold a list or a point (`u := [1, 2]` or
 * `u := (1, 2)`), and a head whose tuple operand is a cell of its own
 * (`armwiseTupleArms`) maps a point to a point: with
 * `u: indexed_collection<number>` and `u := (1, 2)`, `u/5` is `(0.2, 0.4)`.
 * So `list<C>` does not hold the point, and `indexed_collection<C>`, which
 * holds both, does. The result keeps no dimensions.
 *
 * A trigger or a collection of a fixed shape (`fixedShapes`) typed as a
 * plain list never holds a point, and the result is then a list: `result` is
 * kept, and is not widened to `indexed_collection<C>`.
 *
 * Under `Multiply` and `Divide`, which scale a point by a number, a list
 * beside a trigger that holds a point gives a list of points: with
 * `u := (1, 2)`, `u / [1, 2]` is `[(1, 2), (0.5, 1)]`. The result is then
 * joined with the shape of the other collection operands (`shapeTypes`
 * without that trigger, and `fixedShapes`) with a point of unknown length,
 * `tuple`, as its cell (`pointScaledByCollectionsTypes`): `u / [1, 2]` is
 * `list<number> | list<tuple^2>`. Only the numerator of a `Divide` gives
 * this arm: a quotient by a point is an error. The other heads read a point
 * beside a list by position, and give a list of `C`.
 *
 * `triggers[k]` is the type of the operand at position `positions[k]`, and
 * `shapeTypes[k]` its type in the shape of the result. `fixedShapes` are
 * the types of the collections of a fixed shape that are mapped cell by
 * cell but are not triggers.
 */
function asIndexedCollectionResult(
  result: Type,
  operator: string,
  triggers: ReadonlyArray<Type>,
  positions: ReadonlyArray<number>,
  shapeTypes: ReadonlyArray<Type>,
  fixedShapes: ReadonlyArray<Type>,
  absentCell: Type | undefined
): Type {
  if (!triggers.some((t) => holdsNumericPoint(t))) return result;
  const elements = numericListResultBesidePoint(result, triggers);
  const besideList = [...triggers, ...fixedShapes].some((t) => {
    const r = resolveTypeAlias(t);
    return typeof r !== 'string' && r.kind === 'list';
  });
  // A result of a rank higher than 1 (beside `n: list<list<number>>`) is
  // kept, and gets the arms of the lists of points below. A tensor of
  // unknown rank (beside `b: broadcastable<number>`) is kept beside
  // `indexed_collection<C>`: `b` can hold a matrix, and the value is then a
  // matrix, or a number, and the value is then a point.
  const arms: Type[] = [];
  if (besideList || elements === undefined) arms.push(result);
  else {
    arms.push({ kind: 'indexed_collection', elements });
    const r = resolveTypeAlias(result);
    if (typeof r !== 'string' && r.kind === 'list' && r.dimensions === null)
      arms.push(result);
  }
  if (operator === 'Multiply' || operator === 'Divide')
    arms.push(
      ...pointScaledByCollectionsTypes(
        [...shapeTypes, ...fixedShapes],
        (k) =>
          k < triggers.length &&
          (operator === 'Multiply' || positions[k] === 0),
        absentCell
      )
    );
  return arms.length === 1
    ? arms[0]
    : reduceType({ kind: 'union', types: arms });
}

/**
 * The result `list<C>` of the visible-collection lift as `N | C | list<C>`,
 * where `N` is the type of the norm of a point, under a norm head (a head
 * with a parameter that names a tuple beside numbers,
 * {@link someParameterNamesTupleBesideNumbers}) when a trigger is typed
 * `indexed_collection<E>` with numeric elements `E`, and `result` unchanged
 * otherwise.
 *
 * Such a trigger can hold a point (`u := (1, 2)`), and a norm head reads a
 * point as one value whose norm is a number: with
 * `u: indexed_collection<number>`, `|u|` is `√5`. The scalar arm is `C`
 * joined with the type of that value, not `C` alone, because `C` is the
 * handler's answer for one element (`integer` elements could give a type
 * that `√5` is not), and it leaves out `NaN`, the norm of a point with a
 * `NaN` coordinate. The norm of a point of numbers is a nonnegative real,
 * `+∞` or `NaN`. `Hypot` takes the norm as one leg, so its result for a
 * point is a number, or a list of `C` beside a list leg.
 */
function withPointNormResult(
  operator: string,
  result: Type,
  triggers: ReadonlyArray<Type>
): Type {
  const elements = numericListResultBesidePoint(result, triggers);
  if (elements === undefined) return result;
  const norm = operator === 'Abs' ? POINT_NORM_TYPE : 'number';
  return reduceType({ kind: 'union', types: [elements, norm, result] });
}

/** The type of the norm of a point of numbers. */
const POINT_NORM_TYPE: Type = parseType('nan | real<0..> | signed_infinity');

/**
 * The elements `C` of `result` when `result` is a list of rank 1 of numbers
 * `list<C>` and some trigger is typed `indexed_collection<E>` with numeric
 * elements `E`, which can hold a point as well as a list. `undefined`
 * otherwise.
 */
function numericListResultBesidePoint(
  result: Type,
  triggers: ReadonlyArray<Type>
): Type | undefined {
  if (!triggers.some((t) => holdsNumericPoint(t))) return undefined;
  const r = resolveTypeAlias(result);
  if (typeof r === 'string' || r.kind !== 'list') return undefined;
  if (r.dimensions != null && r.dimensions.length !== 1) return undefined;
  if (!isSubtype(r.elements, 'number')) return undefined;
  return r.elements;
}

/** The cell type `E` of an operand that may be a scalar or a tensor of `E`
 * cells: a `broadcastable<E>`, or a union of such types and of scalar types
 * (`broadcastable<real> | integer` gives `real`), when no value of `E` is a
 * list (`cannotHoldAList`). `undefined` for any other type. */
function possibleTensorCell(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  const arms =
    typeof r !== 'string' && r.kind === 'union' ? r.types : [r as Type];
  let broadcastable = false;
  const cells: Type[] = [];
  for (const arm of arms) {
    const elements = broadcastableElementsOf(arm);
    if (elements !== undefined) broadcastable = true;
    cells.push(elements ?? resolveTypeAlias(arm));
  }
  if (!broadcastable) return undefined;
  const cell = reduceType({ kind: 'union', types: cells });
  return cannotHoldAList(cell) ? cell : undefined;
}

/** The element type of a `broadcastable<E>` type, `undefined` for any other
 * type. */
function broadcastableElementsOf(t: Type): Type | undefined {
  const r = resolveTypeAlias(t);
  return typeof r !== 'string' && r.kind === 'broadcastable'
    ? r.elements
    : undefined;
}

/** The type an operand of the possibly-a-collection lift is typed arm by arm
 * from: the element of a `broadcastable<E>` operand (the arms of `E`, or `E`
 * itself as one arm), or a union of scalar arms with a tuple arm as it
 * stands. `undefined` for an operand typed neither way, which the handler
 * sees as it is. */
function armedOperandType(v: BroadcastOperandView): Type | undefined {
  const elements = broadcastableElementsOf(v.type);
  if (elements !== undefined) return elements;
  return isScalarUnionWithTupleArm(v.type) ? v.type : undefined;
}

/**
 * The widest top type (`any`, else `value`) among the operands whose type is
 * one, when the per-element result of the application is numeric or a top
 * type; `undefined` otherwise. It is the type of an element-wise numeric
 * application over such an operand (see the use in `broadcastLiftType`).
 */
export function topTypeOfTriggers(
  triggers: ReadonlyArray<{ readonly type: Type }>,
  cellResult: Type
): 'any' | 'value' | undefined {
  const r = resolveTypeAlias(cellResult);
  if (r !== 'any' && r !== 'value' && !isSubtype(r, 'number')) return undefined;
  let result: 'any' | 'value' | undefined = undefined;
  for (const v of triggers) {
    const t = resolveTypeAlias(v.type);
    if (t === 'any') return 'any';
    if (t === 'value') result = 'value';
  }
  return result;
}

/** The plain list of any elements, for the shape test of a list operand. */
const LIST_OF_ANY: Type = Object.freeze({
  kind: 'list',
  elements: 'any',
}) as Type;

/** Whether the type of the operand is a top type `any` or `value` (for an
 * application, also beside absence markers, `topTypeBesideAbsence`), or a
 * `broadcastable` of such cells. */
function hasDeclaredTopType(v: BroadcastOperandView): boolean {
  const resolved = resolveTypeAlias(v.type);
  const t =
    (v.isApplication ? topTypeBesideAbsence(resolved) : undefined) ?? resolved;
  if (t === 'any' || t === 'value') return true;
  const elements = broadcastableElementsOf(t);
  if (elements === undefined) return false;
  const e = resolveTypeAlias(elements);
  return e === 'any' || e === 'value';
}

/**
 * Whether the operand of a broadcast has a type that says nothing about its
 * value: `unknown`, `any` or `value` (for an application, also such a type
 * beside absence markers, `topTypeBesideAbsence`), a `Block` local typed by
 * a top type, a parameter of type `unknown` that the body of its literal
 * assigns, the open form (`openDepthScalarArms`), or a
 * `broadcastable<E>` whose cells `E` are a top type
 * (`broadcastable<unknown>`, which is `unknown | list<unknown>`). The value
 * of such an operand can be a ragged list.
 */
export function hasOpenTopType(v: BroadcastOperandView): boolean {
  if (v.topTypedBlockLocal) return true;
  const resolved = resolveTypeAlias(v.type);
  const t =
    (v.isApplication ? topTypeBesideAbsence(resolved) : undefined) ?? resolved;
  if (t === 'unknown' || t === 'any' || t === 'value') return true;
  if (openDepthScalarArms(t) !== undefined) return true;
  const elements = broadcastableElementsOf(t);
  if (elements === undefined) return false;
  const e = resolveTypeAlias(elements);
  return e === 'unknown' || e === 'any' || e === 'value';
}

/**
 * The type of an element-wise application with the per-element result `R`
 * over an operand whose type says nothing about its value
 * (`hasOpenTopType`). The value of the operand can be a scalar, or a list of
 * any depth and shape, which the operator maps at its leaves, so the result
 * is `R | list<R | list<any>>`. `broadcastable<R>` (`R | tensor<R>`) does
 * not hold a ragged result.
 *
 * When `tupleArm` is true (the operator combines points,
 * `typesTupleArmsAsCells`) and `R` is numeric, the value of
 * the operand can also be a point, at the top level or as an element of a
 * list at any depth, and the result is then a point there: `2·(1, 2)` is
 * `(2, 4)`. The answer then has a `tuple` arm, at the top level and in the
 * elements of its list arm: `R | tuple | list<R | tuple | list<any>>`.
 * (ROADMAP CE-502.)
 */
export function openTriggerBroadcastType(
  elements: Type,
  tupleArm: boolean
): Type {
  let r = resolveTypeAlias(elements);
  if (r === 'any' || r === 'value') return r;
  // A per-element result that is itself a `broadcastable<E>` or of the open
  // form is read by its cells `E`: the open form of `E` holds every value
  // of such a result. A `tuple` arm of an open result is kept.
  const open = openDepthScalarArms(r);
  if (open !== undefined) {
    if (
      typeof r !== 'string' &&
      r.kind === 'union' &&
      r.types.some((m) => {
        const a = resolveTypeAlias(m);
        return a === 'tuple' || (typeof a !== 'string' && a.kind === 'tuple');
      })
    )
      tupleArm = true;
    elements = open;
    r = resolveTypeAlias(open);
  } else if (typeof r !== 'string' && r.kind === 'broadcastable') {
    elements = r.elements;
    r = resolveTypeAlias(r.elements);
  }
  // A result whose cells can be lists (`unknown`, `list<unknown>`) already
  // holds a list of any depth in `broadcastable<R>` (`R | list<R>`), and it
  // is kept. The join below is neutral in `unknown`, and it would drop the
  // scalar arm of such a result.
  if (broadcastableHoldsListsOfAnyDepth(elements))
    return broadcastableOf(elements);
  // A point is a value of the operand at any depth: an element of a list
  // can be a point too (`2·L[1]` for `L := [[(1, 2)]]` is `[(2, 4)]`), so
  // the `tuple` arm is also an arm of the list elements.
  const cell: Type =
    tupleArm && isSubtype(r, 'number') ? widen(elements, 'tuple') : elements;
  return widen(cell, {
    kind: 'list',
    elements: widen(cell, { kind: 'list', elements: 'any' }),
  });
}

/** Whether a value of type `t` can be a list whose rows differ in length:
 * `any`, `value`, or a `broadcastable<T>` whose `T` can hold a list of an
 * open length (`list<integer>`, an alias `lcyc = lcyc | list<integer>`). A
 * `broadcastable<list<integer^2>>` is regular: its rows have two cells. */
export function mayHoldRaggedList(t: Type): boolean {
  const r = resolveTypeAlias(t);
  if (r === 'any' || r === 'value') return true;
  return (
    typeof r !== 'string' &&
    r.kind === 'broadcastable' &&
    mayHoldOpenLengthList(r.elements, undefined)
  );
}

/** Whether a value of the element type `t` can be a list whose length the
 * type does not fix. Read as `mayBeListElement()`, except that a list of
 * fixed dimensions is read through its cells. */
export function mayHoldOpenLengthList(t0: Type, seen0: AliasDescent): boolean {
  const unfolded = unfoldAliasOnDescent(t0, seen0);
  if (unfolded === undefined) return true;
  const t = unfolded.type;
  if (typeof t === 'object' && t.kind === 'list') {
    const dims = t.dimensions;
    if (dims !== undefined && dims !== null && dims.every((d) => d >= 0))
      return mayHoldOpenLengthList(t.elements, unfolded.seen);
    return true;
  }
  if (typeof t === 'object' && t.kind === 'union')
    return t.types.some((m) => mayHoldOpenLengthList(m, unfolded.seen));
  return mayBeListElement(t, unfolded.seen);
}

/** Whether a value of the element type `t` may be a list: a top type, a
 * bare collection name, a list or an abstract indexed collection, or a
 * union with such an arm. The alias is unfolded under the descent guard
 * `seen`, and an alias that the guard cuts (it names itself as a union arm)
 * answers `true`: nothing is known about its values. */
export function mayBeListElement(t0: Type, seen0: AliasDescent): boolean {
  const unfolded = unfoldAliasOnDescent(t0, seen0);
  if (unfolded === undefined) return true;
  const t = unfolded.type;
  const seen = unfolded.seen;
  if (typeof t === 'string')
    return (
      t === 'any' ||
      t === 'unknown' ||
      t === 'value' ||
      t === 'expression' ||
      t === 'list' ||
      t === 'collection' ||
      t === 'indexed_collection'
    );
  if (
    t.kind === 'list' ||
    t.kind === 'collection' ||
    t.kind === 'indexed_collection' ||
    t.kind === 'broadcastable'
  )
    return true;
  if (t.kind === 'union') return t.types.some((m) => mayBeListElement(m, seen));
  return false;
}

/**
 * Whether `broadcastable<R>` (`R | list<R>` when `R` can hold a list) holds
 * a list of any depth and shape, so that a broadcast with the per-element
 * result `R` over an operand of open depth can be typed `broadcastable<R>`:
 * the innermost cell of `R`, under its list and `broadcastable` wrappers,
 * can be a list (`unknown`, `list<unknown>`). A tuple is one cell here, as
 * it is for broadcasting. `broadcastCellTypeOf` reads a tuple through its
 * components, and gives `unknown` for `tuple<unknown, unknown>` and for
 * `list<tuple<unknown, unknown>>`, but `broadcastable<tuple<unknown,
 * unknown>>` holds only points and tensors of points, not the ragged
 * `[(1, 1), [(2, 2)]]`, and `broadcastable<list<tuple<unknown, unknown>>>`
 * holds at most two list levels of points (CE-1290, CE-1514).
 */
export function broadcastableHoldsListsOfAnyDepth(r: Type): boolean {
  let t = resolveTypeAlias(r);
  // The guard stops an alias that names a list of itself.
  for (let depth = 0; depth < 64; depth += 1) {
    if (
      typeof t === 'string' ||
      (t.kind !== 'list' && t.kind !== 'broadcastable')
    )
      break;
    t = resolveTypeAlias(t.elements);
  }
  return !cannotHoldAList(t);
}

/**
 * `broadcastable<T>` for a per-element result `T`, or `T` itself when it is
 * a top type: `broadcastable<any>` is `any | list<any>`, which
 * is `any`, and `broadcastable<value>` is `value`. A top-typed element comes
 * from a top-typed operand (a symbol declared `any`, a call typed `any`),
 * whose value may be a point or a matrix as well as a list, and the bare top
 * type is the one that admits them all (user decision 2026-10-17, Tycho
 * ledger row 379).
 */
export function broadcastableOf(elements: Type): Type {
  const r = resolveTypeAlias(elements);
  if (r === 'any' || r === 'value') return r;
  return { kind: 'broadcastable', elements };
}
