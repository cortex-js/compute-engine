import {
  installOperatorCalleeDerivation,
  installSignatureResultDerivation,
} from './callee-type-derivation.js';
import { deriveSignatureResultType } from './signature-result-type.js';
import {
  callResultType,
  componentwiseTupleCallType,
  wildcardRecursiveSignature,
} from './call-result-type.js';
import type {
  BoxedDefinition,
  BoxedOperatorDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
  OperandDescriptor,
  TypeHandlerContext,
} from '../global-types.js';
import { reduceType } from '../../common/type/reduce.js';
import {
  freeTypeVariables,
  paramAt,
  readTypeVariablesAsBounds,
} from '../../common/type/instantiate.js';
import {
  cannotHoldAList,
  couldMatchNonEmpty,
  isSubtype,
  provablyDisjoint,
  widen,
} from '../../common/type/subtype.js';
import { COLLECTION_SHAPE_TYPE } from '../../common/type/primitive.js';
import {
  acceptsAbsentOrNaNTypeAt,
  appliesToListCoordinateTuple,
  addsPointToNumberCollection,
  isPointArithmeticError,
  isPointParameterType,
  isTupleShapedType,
  scalarOrListUnionCellType,
  typeCouldBeUnkeyedCollection,
} from '../collection-utils.js';
import type { FunctionSignature, Type } from '../../common/type/types.js';
import { BoxedType } from '../../common/type/boxed-type.js';
import {
  functionResult,
  hasKindArm,
  isUninhabitedWithoutKinds,
  kindArmNames,
  resolveTypeAlias,
  stripMissingFromType,
  typeContainsMissing,
  withoutKindArms,
  isNumericParameter,
  withoutTupleArms,
  withoutKindArmsDeep,
  type KindTypeNames,
} from '../../common/type/utils.js';
import {
  kindTypeHasHook,
  kindTypeInfo,
  kindTypeNames,
  someKindHasResultType,
} from './value-kinds.js';
import {
  admitsThroughCarrier,
  armAdmitsKindsByType,
  carrierKindTypeNames,
  carrierParamAt,
  groupOneHookOf,
  handlesKindsByHooks,
  hasCarrierKindArm,
  isApplySite,
  kindCarrierOperands,
  kindTypeNamesWithHook,
  withKindCarriers,
} from './kind-admission.js';
import { residueResultType, typeWithoutShape } from './residue-class.js';
import {
  describe,
  describeType,
  guardedTypeHandlerCall,
} from './operand-descriptor.js';
import {
  absentPredicateAnswer,
  collectionCellsProvablyNonNumeric,
  numericOperandTypeRefused,
  setOperandRefused,
  tupleOperandRefused,
} from './validate.js';
import {
  functionLiteralParameterName,
  functionLiteralParameters,
  isDestructuringParameter,
  isRestParameter,
} from './function-literal.js';
import { isIndexReadTuple } from './index-read-tuple.js';
import { isFunction } from './type-guards.js';
import { describesSpreadArgument } from './spread-argument.js';
import { shadowsLibraryName } from '../library-shadowing.js';
import { numericCanonicalHandlerName } from './numeric-canonical-registry.js';
import {
  instantiateSolvedArm,
  instantiatedResultTypeOverActuals,
  isThreadableAt,
  solveArmOverActuals,
  type SolveActual,
  type Threadable,
} from './generic-instantiation.js';
import {
  arityBounds,
  exceedsSurplusArity,
  isMoreSpecific,
  overloadArms,
} from './overload.js';
import {
  ABSENT_CELLS_STAY_MISSING,
  absentCellsPresentType,
  absorbOperandAbsence,
  broadcastLiftType,
  holdsIntegerValuedFloat,
  movesAbsentCells,
  passesAbsentCellsThrough,
  threadedPresentType,
  viewOfDescriptor,
  withPresentCellAbsence,
  withThreadedAbsence,
} from './broadcast-lift-type.js';

/**
 * The readings of an operator definition the broadcast lift needs,
 * installed by `boxed-function.ts` at module load
 * (`installBroadcastLiftHooks`). They live there, next to the value-path
 * code that shares their private helpers, and `boxed-function.ts` already
 * imports this module for `typeHandlerContext`: importing them here would
 * close a cycle, which the module graph forbids. Until they are installed —
 * only while `boxed-function.ts` itself is still loading — the descriptor
 * route derives without the lift, as it did before the lift was shared.
 */
export interface BroadcastLiftHooks {
  /** The declared `broadcastable<T>` slot plan of a definition. */
  readonly mappableSlot: (
    def: BoxedOperatorDefinition
  ) => ((i: number) => boolean) | undefined | 'no-plan';
  /** The slots of a definition that map exactly one rank
   * (`BroadcastLiftInput.mapsOneRank`). */
  readonly mapsOneRank: (
    def: BoxedOperatorDefinition
  ) => ((i: number) => boolean) | undefined;
  /** The `T` of each `broadcastable<T>` slot of a definition
   * (`BroadcastLiftInput.slotElement`). */
  readonly slotElement: (
    def: BoxedOperatorDefinition
  ) => ((i: number) => Type | undefined) | undefined;
  /** `isElementWiseHead(operator, def)`. */
  readonly isElementWiseHead: (
    operator: string,
    def: BoxedOperatorDefinition
  ) => boolean;
  /** `typesTupleArmsAsCells(def)`: the tuple arm of a
   * scalar-or-collection union operand is typed as a cell of its own. */
  readonly typesTupleArmsAsCells: (def: BoxedOperatorDefinition) => boolean;
  /** A lambda-literal definition, typed by its own broadcast arm. */
  readonly isLambda: (def: BoxedOperatorDefinition) => boolean;
  /** The type of a call of a user function literal, from the steps of the
   * expression route that type such a call before the derivation from the
   * body: a tuple at a `broadcastable<T>` parameter that maps tuples, a
   * partial application,
   * and the broadcast over a collection operand
   * (`lambdaCallTypeOverDescriptors`, `boxed-function.ts`). `undefined` when
   * no step applies. */
  readonly lambdaCallType: (
    engine: ComputeEngine,
    operator: string,
    binding: BoxedDefinition,
    operands: ReadonlyArray<OperandDescriptor>
  ) => Type | undefined;
}
/**
 * The operators whose library canonical form checks each operand with
 * `checkNumericArgs` (`canonicalNumericOperator()`, `canonical-numeric.ts`,
 * and the `canonical` handlers of `Subtract`, `Exp2`, `PlusMinus` and
 * `Conjugate`). `'residue'` marks an arithmetic operator of the value
 * kinds, which admits a value of a kind whose head declares the matching
 * hook (`groupOneHookOf()`, `kind-admission.ts`): a residue class, a `GF8`
 * element. `'carrier'` marks an operator whose parameters admit a real
 * number (`Exp`, `Ln`, `Log`): its canonical form admits a value of a kind
 * admitted as a number (`admittedAs: 'real'` or `'number'`,
 * `carrierKindTypeNames()`), as `checkNumericArgs` does with its `carrier`
 * option. `'carrier'` also marks `Conjugate`, whose canonical handler
 * passes `carrier: true`. `'carrier-power'` marks `Exp2`, whose canonical
 * handler passes `carrier: 'power'`: it admits a value of a kind admitted
 * as a number only when the heads of that kind also declare the `power`
 * hook (`Exp2(x)` is `2^x`). `'number'` admits no kind value.
 */
const NUMERIC_OPERAND_CHECK: Readonly<
  Record<string, 'residue' | 'carrier' | 'carrier-power' | 'number'>
> = {
  Add: 'residue',
  Subtract: 'residue',
  Multiply: 'residue',
  Divide: 'residue',
  Negate: 'residue',
  Square: 'residue',
  Sqrt: 'residue',
  Power: 'residue',
  Root: 'residue',
  Exp: 'carrier',
  Ln: 'carrier',
  Log: 'carrier',
  Exp2: 'carrier-power',
  PlusMinus: 'number',
  Conjugate: 'carrier',
};

/**
 * The heads of one operand whose library canonical form is a call of a
 * different head, and which have no `evaluate` handler, so a value of a kind
 * admitted through its carrier is typed by the head of the canonical form
 * (`deriveApplicationType()`). Each entry is that head and, when the
 * canonical form has a second operand, that operand: the base of `Power`,
 * which comes first, or the base of `Log`, which comes second. The canonical
 * handlers are in `library/arithmetic.ts`.
 */
const CANONICAL_HEAD_OF_KIND_CARRIER_CALL: Readonly<
  Record<
    string,
    readonly [string, ((engine: ComputeEngine) => Expression) | undefined]
  >
> = {
  Exp: ['Power', (engine) => engine.symbol('ExponentialE')],
  Exp2: ['Power', (engine) => engine.number(2)],
  Lb: ['Log', (engine) => engine.number(2)],
  Log2: ['Log', (engine) => engine.number(2)],
  // `Log(x)` is the base-10 logarithm.
  Lg: ['Log', undefined],
  Log10: ['Log', undefined],
};

/** Whether parameter `i` of the function literal that `def` holds has no
 * annotation. `false` when `def` holds no literal. */
function isUnannotatedParameter(
  def: BoxedOperatorDefinition,
  i: number
): boolean {
  const literal = (def as { _lambdaLiteral?: Expression })._lambdaLiteral;
  if (literal === undefined) return false;
  const params = functionLiteralParameters(literal);
  return i < params.length && params[i].type === undefined;
}

/**
 * True when the ground, one-arm signature of `def` has a parameter that is
 * provably disjoint from the type of its operand in `operands`, so that the
 * boxed application is refused (`deriveApplicationType()`).
 *
 * A point parameter (a tuple type) of an INFERRED signature refuses no
 * operand. The engine inferred the parameter type from the uses in the body
 * (`d(a) := a[1] + a[2]` types `a` as `tuple<number, number>` from the
 * index reads), so it is not a contract: the call binds the operand whole,
 * and the body computes with it. `d([u, u])` is a number,
 * `d([[1, 2], [3, 4]])` is `[4, 6]`, and with
 * `f(a, b) := If(b, a[1] + a[2], 42)`, `f(3, False)` is `42`. The type of
 * such a call is derived from the body (`inferredPointCallType`,
 * `call-result-type.ts`).
 */
function signatureRefusesOperandType(
  engine: ComputeEngine,
  def: BoxedOperatorDefinition,
  operands: ReadonlyArray<OperandDescriptor>
): boolean {
  const sig = def.signature.type;
  if (typeof sig !== 'object' || sig.kind !== 'signature') return false;
  if (sig.typeParams !== undefined || freeTypeVariables(sig).size > 0)
    return (
      !def.inferredSignature &&
      def.isUserFunctionDefinition &&
      genericSignatureRefusesOperand(sig, operands)
    );
  return operands.some((d, i) => {
    const declared = paramAt(sig, i);
    if (declared === undefined) return false;
    // As in checkThreadableOperand, check numeric cells at a mapped
    // library parameter even when a sibling binds its argument whole.
    const mapped =
      def._standardLibrary &&
      typeof declared === 'object' &&
      declared.kind === 'broadcastable';
    const param = mapped ? declared.elements : declared;
    let t = d.type;
    if (def.stripsMissingAt(i)) t = stripMissingFromType(t);
    if (t === 'unknown' || t === 'any' || t === 'error' || t === 'never')
      return false;
    // A value of a value kind declared with `admittedAs: 'real'` or
    // `'number'` is admitted where its carrier is, at an operator with a
    // handler (`admitsThroughCarrier()`, `kind-admission.ts`), as on the
    // boxed route; a function with a body admits it only by type. Otherwise
    // the operand type is checked as it is: `umeasurement` at `integer` is
    // refused, `integer | umeasurement` overlaps it.
    if (
      !def.isUserFunctionDefinition &&
      admitsThroughCarrier(
        engine,
        t,
        param,
        def._mapsEveryOperand === true && typeCouldBeUnkeyedCollection(t),
        false,
        true
      )
    )
      return false;
    if (def.inferredSignature && isPointParameterType(param)) return false;
    // A parameter of a user function declared with a type other than
    // `broadcastable<T>` is strict (P2 of
    // `docs/plans/2026-11-28-parameter-binding-model.md`): a list of points
    // at a point parameter, and a tuple or a collection at a scalar one, are
    // refused (`operandTypeRefusedAt`), as on the boxed route.
    //
    // A parameter with no annotation binds its argument whole (P1), also in
    // a literal that annotates another parameter: the type that its uses
    // in the body give it (the index-read tuple of `p` in
    // `(n: number, p) ↦ p[1] + n`) is not a contract. A signature declared
    // on the name is one, whatever the literal annotates: with `g` declared
    // `(real) -> integer` and `evaluate: s ↦ 5`, `g([1, 2])` is refused.
    if (def.isUserFunctionDefinition && !def.inferredSignature)
      return (
        !isIndexReadTuple(param) &&
        !(def._derivedSignature && isUnannotatedParameter(def, i)) &&
        operandTypeRefusedAt(t, param)
      );
    // A tuple at a scalar parameter of an operator is judged where the
    // operator is applied.
    if (isTupleShapedType(t)) return false;
    // A collection at a numeric parameter of an operator that broadcasts
    // maps over its cells, and the boxed application refuses it when its
    // cells are provably not numbers (`Sin(L)` with `L: list<string>`, the
    // check of `validateThreadableOperand`, `validate.ts`). Any other
    // collection is admitted, as at the boxed route.
    // The parameter is read without the kind types it names beside its
    // numbers (`complex | quantity` is numeric), and those kinds are cells
    // like numbers, as the boxed route reads them.
    if ((def._mapsEveryOperand || mapped) && typeCouldBeUnkeyedCollection(t)) {
      const kinds = kindTypeNames(engine);
      return (
        isNumericParameter(param, kinds) &&
        collectionCellsProvablyNonNumeric(
          t,
          new Set(kindArmNames(param, kinds))
        )
      );
    }
    // A number at a numeric parameter is admitted, `NaN` and the infinities
    // included: the operator answers for such a point (`Hypot(NaN, +oo)` is
    // `+oo`), as the signature promises under Contract B
    // (`docs/ERROR-MODEL.md` §4). A tuple arm beside the numbers does not
    // make the parameter less numeric (`withoutTupleArms`).
    if (isSubtype(t, 'number') && isSubtype(withoutTupleArms(param), 'number'))
      return false;
    return provablyDisjoint(t, param);
  });
}

/**
 * True when the DECLARED signature `sig` of a function symbol (a ground
 * signature with one arm) refuses the type of an operand in `operands`. The
 * boxed call checks each argument against a declared signature
 * (`validateArguments`, `validate.ts`) and is typed `error` when the check
 * refuses one. The value branch of `deriveApplicationType()` applies this
 * test, so that the two routes give the same type: with `k` declared
 * `(tuple<number, number>) -> number`, the boxed `k(3)` is `error`, and the
 * derived `k(3)` was `number`.
 *
 * The test reads the operand types only, and it refuses an operand only
 * when every value of its type is refused (`operandTypeRefusedAt`). A
 * type that the boxed check admits for some values (a union with an arm
 * that fits) is not refused, and the caller keeps its own type.
 */
export function declaredSignatureRefusesOperand(
  sig: Type,
  operands: ReadonlyArray<OperandDescriptor>
): boolean {
  if (typeof sig !== 'object' || sig.kind !== 'signature') return false;
  if (sig.typeParams !== undefined || freeTypeVariables(sig).size > 0)
    return genericSignatureRefusesOperand(sig as FunctionSignature, operands);
  return operands.some((d, i) => {
    const param = paramAt(sig, i);
    return param !== undefined && operandTypeRefusedAt(d.type, param);
  });
}

/**
 * True when a generic signature `sig` of a function with a body refuses the
 * type of an operand, as the boxed call refuses it: a parameter with no type
 * variable is judged as in a ground signature (`operandTypeRefusedAt`), and
 * a parameter that is a type variable `T` whose bound cannot hold a list
 * refuses a list or a tuple (`T: number` is strict, P2 of the
 * parameter-binding model). With `(T, real) -> T where T`, `f(3, (1, 2))` is
 * an error, and with `(T) -> T where T: number`, so is `g([1, 2])`.
 */
function genericSignatureRefusesOperand(
  sig: FunctionSignature,
  operands: ReadonlyArray<OperandDescriptor>
): boolean {
  return operands.some((d, i) => {
    const param = paramAt(sig, i);
    if (param === undefined) return false;
    if (freeTypeVariables(param).size === 0)
      return operandTypeRefusedAt(d.type, param);
    if (typeof param !== 'object' || param.kind !== 'variable') return false;
    const bound = sig.typeParams?.find((p) => p.name === param.name)?.bound;
    if (bound === undefined || !cannotHoldAList(bound)) return false;
    return operandTypeRefusedAt(d.type, bound);
  });
}

/**
 * True when every value of the type `t0` is refused at the parameter
 * `param` of a declared signature, as the boxed call refuses it
 * (`declaredSignatureRefusesOperand`):
 *
 * - `unknown`, `any`, `error` and `never` are not refused: the type does not
 *   show the value.
 * - A numeric or point parameter accepts an absent value (`missing`).
 *   The call then gives `Missing` without running the body.
 * - A number is not refused at a numeric parameter (`NaN` included): the
 *   function answers for such a value.
 * - At a point parameter (a tuple type), a list of points is refused, and
 *   at a scalar parameter (a number, a boolean, a string), a tuple or a
 *   collection is refused: such a parameter is strict (P2 of
 *   `docs/plans/2026-11-28-parameter-binding-model.md`).
 * - At a parameter declared `broadcastable<T>`, a tuple or a collection is
 *   mapped, and is not refused; any other type is judged at `T`.
 * - A union is refused when each of its arms is refused. At a point
 *   parameter only the present arms decide whether the argument fits.
 * - Any other type is refused when it is provably disjoint from the
 *   parameter.
 */
function operandTypeRefusedAt(t0: Type, param: Type): boolean {
  if (t0 === 'unknown' || t0 === 'any' || t0 === 'error' || t0 === 'never')
    return false;
  // A parameter declared `broadcastable<T>` maps over a tuple or a
  // collection, whose cells are judged where the call is applied, and binds
  // any other value whole, as a `T`.
  if (typeof param === 'object' && param.kind === 'broadcastable') {
    const r = resolveTypeAlias(stripMissingFromType(t0));
    if (
      isTupleShapedType(r) ||
      (typeCouldBeUnkeyedCollection(r) && !isSubtype(r, 'string'))
    )
      return false;
    return operandTypeRefusedAt(t0, param.elements);
  }
  if (t0 === 'missing')
    return !acceptsAbsentOrNaNTypeAt(t0, param) && provablyDisjoint(t0, param);
  const scalarParam =
    !isPointParameterType(param) &&
    (isSubtype(param, 'number') ||
      isSubtype(param, 'boolean') ||
      isSubtype(param, 'string'));
  const isCompound = (x: Type): boolean =>
    isTupleShapedType(x) ||
    (typeCouldBeUnkeyedCollection(x) && !isSubtype(x, 'string'));
  // The arms of a union are read before the `missing` arm is removed, so
  // that `tuple<integer, integer> | missing` at a `string` parameter keeps
  // its tuple arm, which the boxed check admits.
  const u = resolveTypeAlias(t0);
  if (typeof u === 'object' && u.kind === 'union')
    // A bare Missing propagates at a point parameter. In a union the
    // present value must still fit, as on the boxed route.
    return u.types.every(
      (arm) =>
        (arm === 'missing' && isPointParameterType(param)) ||
        operandTypeRefusedAt(arm, param)
    );
  // A value of type `broadcastable<T>` is a `T` or a collection of `T`: it
  // is refused only when both are. With `x: broadcastable<number>` and
  // `f := (u: real) ↦ u^2`, `f(x)` is not typed `error`: `x` can hold a
  // number.
  if (typeof u === 'object' && u.kind === 'broadcastable')
    return (
      operandTypeRefusedAt(u.elements, param) &&
      operandTypeRefusedAt({ kind: 'list', elements: u.elements }, param)
    );
  const t = resolveTypeAlias(stripMissingFromType(u));
  if (t === 'never') return false;
  if (isSubtype(t, 'number') && isSubtype(param, 'number')) return false;
  // A point parameter takes one point, and a scalar parameter one scalar
  // (P2): a list of points, a tuple or a collection there is refused.
  // A point of `NaN` coordinates is the absent point: a point parameter of
  // its arity takes it (`acceptsAbsentOrNaNTypeAt`), as a numeric parameter
  // takes `NaN`.
  if (isPointParameterType(param))
    return !acceptsAbsentOrNaNTypeAt(t, param) && provablyDisjoint(t, param);
  if (scalarParam && isCompound(t)) return true;
  // A list whose shape proves that it is not empty, at a collection
  // parameter, is refused when no value that is not empty fits both types
  // (`couldMatchNonEmpty`). The two types can share only the empty list,
  // which such a list is not, so `provablyDisjoint` below does not refuse
  // it. With `g` declared `(list<integer>) -> integer`, the boxed
  // `g([[1, 2], [3, 4]])` is `error`, since a matrix is a list of rows, not
  // a list of integers, and the derived call with a
  // `matrix<integer^(2x2)>` operand was `integer`.
  if (
    isSubtype(param, COLLECTION_SHAPE_TYPE) &&
    isProvablyNonEmptyListType(t) &&
    !couldMatchNonEmpty(t, param)
  )
    return true;
  // A tuple or a collection at a parameter that cannot hold one (a
  // function type) may be mapped, and the type does not say how.
  if (cannotHoldAList(param) && isCompound(t)) return false;
  return provablyDisjoint(t, param);
}

/** True when `t` is a list type with a shape whose every axis has a length
 * greater than 0 (`matrix<integer^(2x2)>`, `vector<real^3>`): each of its
 * values has at least one element. */
function isProvablyNonEmptyListType(t: Type): boolean {
  return (
    typeof t === 'object' &&
    t.kind === 'list' &&
    Array.isArray(t.dimensions) &&
    t.dimensions.length > 0 &&
    t.dimensions.every((d) => d > 0)
  );
}

let broadcastLiftHooks: BroadcastLiftHooks | undefined;
export function installBroadcastLiftHooks(hooks: BroadcastLiftHooks): void {
  broadcastLiftHooks = hooks;
}

/**
 * The components of a numeric tuple: a number, or an absence marker. An
 * absent component (`Missing`) does not stop the tuple from being a point:
 * the arithmetic computes each component, and an operator over `Missing`
 * gives `Missing`, so `-(1, Missing)` is `(-1, Missing)`. This is the rule
 * that the arithmetic handlers apply (`couldBeNumericElement`,
 * `collection-utils.ts`). A union of the two (`integer | missing`, the
 * component of an index read that can be out of range) is also accepted.
 */
const NUMERIC_TUPLE_COMPONENT: Type = {
  kind: 'union',
  types: ['number', 'missing'],
};

/** Whether `t` is a tuple whose every component is a number or an absence
 * marker (see `NUMERIC_TUPLE_COMPONENT`). */
export function isNumericTupleType(t0: Type): boolean {
  const t = resolveTypeAlias(t0);
  return (
    typeof t === 'object' &&
    t.kind === 'tuple' &&
    t.elements.every((e) => isSubtype(e.type, NUMERIC_TUPLE_COMPONENT))
  );
}

/**
 * Whether `t` is a tuple type that is not provably a numeric tuple, but that
 * is one when its open components hold numbers: every component is a number
 * type, an absence marker (see `NUMERIC_TUPLE_COMPONENT`) or the open
 * `unknown`/`any`, and at least one is open. The tuple
 * `(a, a)` in the body of `g := a ↦ f((a, a))` has the type
 * `tuple<unknown, unknown>` when `g` is defined, and `g(1)` binds `(1, 1)`
 * to the parameter of `f`. A numeric-tuple argument at a scalar or open
 * parameter makes the signature result of a function literal wrong (see
 * `lambdaBroadcastType`, `boxed-function.ts`), so the callers that check for
 * a numeric tuple check for this type too. A tuple that is already numeric
 * answers false.
 *
 * The bare type `tuple` names no component, so every component is open: a
 * symbol declared `tuple` can hold `(1, 2)`, and `f := x ↦ (-x, x)` then
 * makes `f(w)` a pair of pairs.
 */
export function mayBeNumericTupleType(t0: Type): boolean {
  const t = resolveTypeAlias(t0);
  if (t === 'tuple') return true;
  if (typeof t !== 'object' || t.kind !== 'tuple') return false;
  const open = (e: Type) => e === 'unknown' || e === 'any';
  return (
    t.elements.some((e) => open(e.type)) &&
    t.elements.every(
      (e) => open(e.type) || isSubtype(e.type, NUMERIC_TUPLE_COMPONENT)
    )
  );
}

/**
 * Whether an argument of type `t` binds as a numeric tuple at a scalar or
 * open parameter of a function literal: `t` is a numeric tuple
 * (`isNumericTupleType`) or may be one (`mayBeNumericTupleType`), or `t` is
 * such a tuple with a whole-value `missing` arm.
 *
 * The `missing` arm comes from an argument that may be absent as a whole:
 * an index read that can be out of range (`L[k]` over a list of points is
 * `missing | tuple<integer, integer>`). An explicitly constructed tuple
 * remains present even when all its coordinates are absent. Each arm of the
 * argument types the call on its own, and the call is the union of the arms. With
 * `f := x ↦ (-x, x)`, the `missing` arm gives `tuple<number, missing>`, as
 * `f(Missing)` is `(NaN, Missing)`, and the tuple arm gives `any`, as
 * `f((1, 2))` does. The union of the two is `any`, so the callers answer
 * `any` for such an argument, the same as for a numeric tuple. Without the
 * `missing` arm read here, the call kept the signature result
 * `tuple<number, number>`, which the pair of pairs that a present argument
 * gives does not fit. An argument that is only `missing` is not a tuple and
 * answers false.
 *
 * The callers apply this rule only after the derivation from the body
 * (`callResultType`) declined. That derivation types each arm from the
 * body, and it is more precise for a body that passes the argument through:
 * `p ↦ p` over `L[k]` is `missing | tuple<number, number, number>`.
 */
export function isNumericTupleArgumentType(t: Type): boolean {
  const present = stripMissingFromType(resolveTypeAlias(t), 'keep');
  return isNumericTupleType(present) || mayBeNumericTupleType(present);
}

/**
 * Whether parameter `i` of the function literal `literal` can reach the
 * value of its body: true when the body mentions the parameter's name, and
 * true when that cannot be told (no literal, a rest or destructuring
 * parameter, a position past the fixed parameters). A numeric tuple bound
 * whole to a parameter that the body never reads does not change the value,
 * so the signature result still describes it: `outer := P ↦ (PointX(q),
 * PointY(q))`, where `q` is read from elsewhere, gives the same value for
 * any argument.
 */
export function parameterReachesBody(
  literal: Expression | undefined,
  i: number
): boolean {
  if (literal === undefined || !isFunction(literal, 'Function')) return true;
  const param = literal.ops[i + 1];
  if (
    param === undefined ||
    isRestParameter(param) ||
    isDestructuringParameter(param)
  )
    return true;
  const name = functionLiteralParameterName(param);
  return name === '' || literal.op1.has(name);
}

/**
 * Whether an argument of type `t` is a tuple that is bound whole at an open
 * parameter of a function literal (no declared type, or a
 * `broadcastable<T>` whose `T` can hold it): a numeric tuple, a tuple that
 * may be one (`mayBeNumericTupleType`), or any other tuple (a tuple with a
 * tuple or a list component, or a component that is not a number). An
 * argument that may be absent as a whole (`missing | tuple<…>`) is not one:
 * the derivation from the body types each arm first
 * (`isNumericTupleArgumentType`).
 *
 * The signature result of the literal describes a scalar argument, so it
 * does not describe the value for such an argument. With `h := x ↦ 2x`,
 * `h(((1, 2), 3))` is `((2, 4), 6)`, not a `number`.
 */
export function isTupleArgumentType(t: Type): boolean {
  if (isNumericTupleType(t) || mayBeNumericTupleType(t)) return true;
  return isTupleShapedType(resolveTypeAlias(t));
}

/** Whether parameter `i` of the signature `ft` is typed to take a tuple
 * (a tuple, a collection, or any type a tuple inhabits other than the open
 * `unknown`/`any`, which bind a tuple whole whatever it is). */
export function parameterAdmitsTuple(
  ft: Type,
  i: number,
  kinds: KindTypeNames
): boolean {
  if (typeof ft !== 'object' || ft.kind !== 'signature') return false;
  const param =
    ft.args?.[i]?.type ??
    ft.optArgs?.[i - (ft.args?.length ?? 0)]?.type ??
    ft.variadicArg?.type;
  if (param === undefined || param === 'unknown' || param === 'any')
    return false;
  // A parameter that admits a kind value beside its numbers (the
  // arithmetic operators admit a residue class) binds a tuple as a scalar
  // parameter does.
  if (isSubtype(withoutKindArms(param, kinds), 'number')) return false;
  return true;
}

/**
 * The exponent `k` of `Power(A, k)` when canonicalization writes that power
 * as a matrix power: `A` is typed a matrix and `k` is a number LITERAL with
 * an integer value. `undefined` otherwise. This is the test that
 * `canonicalPower()` (`arithmetic-power.ts`) makes on the expression: a
 * symbol or a function exponent (`A^n`, `A^(n+1)`) is not rewritten there.
 * The empty bottom type `never` is a subtype of every type, so it is
 * excluded before the matrix test.
 */
function matrixPowerLiteralExponent(
  base: OperandDescriptor,
  exponent: OperandDescriptor
): number | undefined {
  if (base.type === 'never' || !isSubtype(base.type, 'matrix'))
    return undefined;
  if (!isSubtype(exponent.type, 'integer')) return undefined;
  const structure = exponent.structureOf?.();
  if (structure?.kind !== 'number') return undefined;
  const rational = structure.rational;
  if (rational === undefined || rational[1] !== 1n) return undefined;
  return Number(rational[0]);
}

/**
 * Whether the operand `d` is provably a scalar number, as canonicalization
 * reads it when it rejects `point + scalar` (`isProvablyScalarNumber`,
 * `collection-utils.ts`): its type is a number type, and it is known only
 * by that type (`describeType`: the type was computed by the derivation, so
 * nothing can retract it), or it is a number literal, or a symbol whose type
 * was declared rather than inferred. An application is not read here: the
 * expression route decides it when it canonicalizes the application, and
 * canonicalization does not count an application of a broadcastable
 * operator over an operand that may be a point.
 */
function isProvablyScalarDescriptor(d: OperandDescriptor): boolean {
  if (!isSubtype(d.type, 'number')) return false;
  if (d.structureOf === undefined) return true;
  const s = d.structureOf();
  return s?.kind === 'number' || (s?.kind === 'symbol' && s.inferred !== true);
}

/**
 * Whether boxing an application of `operator` runs the library `canonical`
 * handler of `operator` (`canonicalAdd`, `canonicalDivide`, …), with the
 * same test as the boxing code (`makeNumericFunction()` in `box.ts`):
 * the definition that the name resolves to is the library definition, or a
 * copy of it that keeps the library `canonical` handler. A user definition
 * that replaces the operator (`ce.declare('Divide', …)`, a `function` named
 * `Divide`) does not run it, and neither does a parameter with the name of
 * the operator.
 */
export function runsLibraryCanonicalForm(
  engine: ComputeEngine,
  operator: string,
  def: BoxedOperatorDefinition
): boolean {
  if (!shadowsLibraryName(engine, operator)) return true;
  if (engine._isShadowedParameter(operator)) return false;
  return numericCanonicalHandlerName(def.canonical) === operator;
}

/**
 * The type of applying `operator` to operands a handler holds only as
 * DESCRIPTORS — the recursive entry point a `type` handler needs to type an
 * application it does not have in hand: the body of a mapping literal
 * (`Map`, `Pipe`), a set comprehension's element, a broadcast per element.
 * Reachable from every `'types'`-shape handler as `context.derive`.
 *
 * The derivation is the handler-visible core of what the engine does for a
 * real application: the operator's own `type` handler answers first (run
 * under the same purity guard as a top-level call, so a state write inside
 * it is reported the same way); otherwise the declared signature's result
 * stands, with a polytype arm instantiated against the operands through
 * the same solver the expression route uses. An operand typed `never` (the
 * empty type) makes the application `never`, as at the call site. A call of
 * a user function literal is typed first by the steps of the call site that
 * type such a call (`BroadcastLiftHooks.lambdaCallType`): its map over a
 * collection operand, a tuple at a `broadcastable<T>` parameter that maps
 * tuples, and a partial
 * application.
 *
 * Absent operands are handled as at the call site: for a `propagate`
 * operator, an operand whose type carries a `missing` arm is handed to the
 * handler with that arm stripped (a bare `missing` keeps its type), and the
 * result absorbs the absence — every `missing` arm stripped, every numeric
 * cell widened to admit the `NaN` an absent numeric operand contributes.
 * Without that, `Map(k ↦ k + 1, xs)` over `integer | missing` elements
 * would advertise elements no evaluation produces. The one exception is a
 * whole-value absence that reaches a result that is not numeric (a
 * restricted point under `Sin`): the result keeps a `missing` arm, because
 * the value is then `Missing` (`absorbOperandAbsence`).
 *
 * It deliberately stops there. The other boxing-time steps that need the
 * expression — argument validation and its error types, the Contract B
 * widening of a signature result, the broadcast wrap of a threadable
 * operator's declared result — are not reproduced: the handlers that
 * matter for a mapping body (`Add`, `Multiply`, the comparison and
 * collection heads) derive their broadcast shape themselves, and a caller
 * that gets `undefined` keeps its own conservative answer. Reads nothing
 * but definitions and types, so it is pure by construction.
 *
 * Returns `undefined` when `operator` has no operator definition.
 */
export function deriveApplicationType(
  engine: ComputeEngine,
  operator: string,
  operands: ReadonlyArray<OperandDescriptor>,
  ownBinding?: BoxedDefinition
): Type | undefined {
  const binding = ownBinding ?? engine.lookupDefinition(operator);
  if (binding === undefined) return undefined;

  // Coalesce derives reachability itself: a failing fallback may be skipped.
  if (
    !(
      operator === 'Coalesce' &&
      'operator' in binding &&
      binding.operator.selectsOperands
    ) &&
    operands.some((d) => d.type === 'never')
  )
    return 'never';

  // A declared function SYMBOL (`f: (integer) -> real`, a symbol holding a
  // function literal) has no operator definition: its application types from
  // its function type alone, a polytype instantiated against the operands.
  if (!('operator' in binding)) {
    // A transparent alias of a signature is unfolded, so that a symbol
    // declared `Fn` with `Fn` an alias of `(integer) -> list<real>` types
    // its calls as the written-out declaration does.
    let ft = resolveTypeAlias(binding.value.type.type);
    if (typeof ft !== 'object' || ft.kind !== 'signature') {
      // A bare `function` declaration later assigned a literal (the
      // document-manager route of a consumer that declares every function
      // `function` and lets the assignment infer the signature): the
      // declared type says nothing, and the literal's own type is the
      // signature the engine inferred from the body. Without this fallback
      // a call to such a function inside another function's body could not
      // be derived, and the enclosing call fell back to its declared
      // result, in which a pass-through parameter reads `unknown`.
      // A recursive literal is read with the signature the binding derives
      // with the recursion check (`wildcardRecursiveSignature`): the
      // literal's own type reads its recursive call as the type the literal
      // had before it was assigned.
      const literal = binding.value.value;
      const lt =
        literal === undefined
          ? undefined
          : (wildcardRecursiveSignature(binding.value) ?? literal.type.type);
      if (typeof lt !== 'object' || lt.kind !== 'signature') return undefined;
      ft = lt;
    } else if (
      engine.strict &&
      !binding.value.inferredType &&
      declaredSignatureRefusesOperand(ft, operands)
    )
      // A declared signature is a contract: the boxed call checks each
      // argument against it and is typed `error` when it refuses one
      // (`declaredSignatureRefusesOperand`). A signature that the engine
      // inferred is not a contract, and keeps the rules of
      // `inferredCallSignature()` (`call-result-type.ts`).
      return 'error';
    // A call of a function literal over a collection operand maps the
    // literal over the collection, and is typed as the expression route
    // types it, before the derivation from the body: that derivation binds
    // the whole collection to the parameter, and its result describes one
    // element of the value (`f := x ↦ (-x, x)` over a `list<integer>` is a
    // `list<tuple<integer, integer>>`, not a `tuple<number, number>`).
    const lambdaCall = broadcastLiftHooks?.lambdaCallType(
      engine,
      operator,
      binding,
      operands
    );
    if (lambdaCall !== undefined) return lambdaCall;
    const inferred = callResultType(
      engine,
      operator,
      operands,
      functionResult(ft) ?? 'unknown',
      (h, a) => deriveApplicationType(engine, h, a),
      binding
    );
    if (inferred !== undefined) return inferred;
    // A numeric tuple binds WHOLE to a parameter the signature types as a
    // scalar or leaves open, and the body's arithmetic then decides the
    // shape of the value (`(a, a)` through `x ↦ (−x, x)` is a pair of
    // pairs), which the signature result, written for a scalar argument,
    // does not describe. The application-site typing of a lambda answers
    // `any` for this case (`lambdaBroadcastType`), and so does this route.
    // A tuple with an open component (`mayBeNumericTupleType`) is one such
    // tuple when the component holds a number, and so is such a tuple with a
    // whole-value `missing` arm (`isNumericTupleArgumentType`).
    // Any other tuple binds whole too (`isTupleArgumentType`), and a body
    // that computes a numeric tuple component by component gives a tuple of
    // numbers (`componentwiseTupleCallType`).
    if (
      operands.some(
        (d, i) =>
          (isNumericTupleArgumentType(d.type) || isTupleArgumentType(d.type)) &&
          !parameterAdmitsTuple(ft, i, kindTypeNames(engine)) &&
          parameterReachesBody(binding.value.value, i)
      )
    )
      return (
        componentwiseTupleCallType(
          binding.value.value,
          operands.map((d) => d.type)
        ) ?? 'any'
      );
    return (
      instantiatedResultTypeOverActuals(ft, operands.map(actualOfDescriptor), {
        threadable: true,
        resolver: engine._typeResolver,
      }) ??
      functionResult(ft) ??
      'unknown'
    );
  }
  const def = binding.operator;

  // Canonicalization writes a power of a matrix to an integer literal as
  // the matrix power (`canonicalPower()`, `arithmetic-power.ts`): `A^1` is
  // `A`, `A^-1` is `Inverse(A)`, and any other `A^k` is `MatrixPower(A,
  // k)`. The expression route therefore types the rewritten node, never
  // `Power` over those operands. This route types the same node, so that
  // the two routes give the same type for a matrix base. Without this, the
  // broadcast lift of `Power` typed the power element by element.
  if (operator === 'Power' && operands.length === 2) {
    const k = matrixPowerLiteralExponent(operands[0], operands[1]);
    if (k === 1) return operands[0].type;
    if (k === -1)
      return deriveApplicationType(engine, 'Inverse', [operands[0]]);
    if (k !== undefined)
      return deriveApplicationType(engine, 'MatrixPower', operands);
  }

  // The library canonical form of `Exp(x)` is `Power(ExponentialE, x)`, and
  // `Exp` has no `evaluate` handler, so it is never an apply site of a value
  // kind: the expression route types the `Power` node, whose `power` hook
  // answers for a kind value (`Exp(U)` is `umeasurement`). This route types
  // the same node for an operand that may be a kind value admitted through
  // its carrier. Other operands keep the typing of `Exp`.
  //
  // The other heads whose library canonical form is a different head get
  // the same treatment: `Exp2(x)` is `Power(2, x)`, `Lb(x)` and `Log2(x)`
  // are `Log(x, 2)`, `Lg(x)` and `Log10(x)` are `Log(x)` (base 10). These
  // heads have no `evaluate` handler either, so without this rule a
  // measurement operand was typed with the declared `number`, while the
  // boxed call is `measurement | number`.
  //
  // The test does not ask whether the engine holds a kind value yet
  // (`someKindAdmittedByCarrier()`): an operand TYPE that names a kind type
  // is the evidence. A derivation in an engine that has not boxed a
  // measurement yet gave `number` for `Exp(m)` with `m: measurement`.
  const canonicalHead = CANONICAL_HEAD_OF_KIND_CARRIER_CALL[operator];
  if (
    canonicalHead !== undefined &&
    operands.length === 1 &&
    hasCarrierKindArm(engine, operands[0].type) &&
    runsLibraryCanonicalForm(engine, operator, binding.operator)
  ) {
    const [head, other] = canonicalHead;
    const x = operands[0];
    return deriveApplicationType(
      engine,
      head,
      other === undefined
        ? [x]
        : head === 'Power'
          ? [describe(other(engine)), x]
          : [x, describe(other(engine))]
    );
  }

  // Arithmetic over a tuple with a list coordinate always evaluates to an
  // error, and is typed `error`, as at the call site (`type()` in
  // `boxed-function.ts`, `appliesToListCoordinateTuple`).
  if (
    broadcastLiftHooks !== undefined &&
    appliesToListCoordinateTuple(
      operator,
      broadcastLiftHooks.isElementWiseHead(operator, def),
      operands.map((d) => d.type)
    )
  )
    return 'error';
  // A sum of a point (or a list of points) and a collection of numbers is
  // typed `error`, as at the call site (`type()` in `boxed-function.ts`,
  // `addsPointToNumberCollection`). This is the behavior of the library
  // `Add` and `Subtract`: a user definition that replaces the operator
  // gives its own result type (`runsLibraryCanonicalForm`).
  if (
    runsLibraryCanonicalForm(engine, operator, def) &&
    addsPointToNumberCollection(
      operator,
      operands.map((d) => d.type)
    )
  )
    return 'error';
  // An operand that is a set, at a numeric parameter of a library operator
  // that maps over its operands, is typed `error`, as at the call site
  // (`type()` in `boxed-function.ts`, `setOperandRefused`).
  if (
    setOperandRefused(
      engine,
      operator,
      def,
      operands.map((d) => d.type)
    )
  )
    return 'error';
  // A tuple at a parameter that does not admit one (`tupleOperandRefused`).
  if (tupleOperandRefused(operator, def, () => operands.map((d) => d.type)))
    return 'error';
  // A sum of a point (or a list of points) and a scalar number, and a
  // quotient by a point, are rejected at canonicalization (`canonicalAdd`,
  // `canonicalDivide`), so the expression route types them `error`. This
  // route never canonicalizes, so it gives the same answer here: with
  // `f := P ↦ P + Norm(P)`, a call `f((1, 1))` derived from argument types
  // was typed `real | tuple<integer, integer>` for a value that is an
  // error. A scalar counts as canonicalization counts it: an operand known
  // only by its type (a computed type, not a guess), a number literal, or a
  // symbol whose type was not inferred (`isProvablyScalarDescriptor`).
  // The refusal is part of the library `canonical` handlers, so it does not
  // apply when a user definition replaces the operator: the expression route
  // then calls the user definition (`runsLibraryCanonicalForm`).
  if (
    runsLibraryCanonicalForm(engine, operator, def) &&
    isPointArithmeticError(
      operator,
      operands.map((d) => d.type),
      (i) => isProvablyScalarDescriptor(operands[i])
    )
  )
    return 'error';
  // The library canonical form of an arithmetic operator checks that each
  // operand can be a number (`checkNumericArgs`, `validate.ts`), and the
  // boxed application of an operand it refuses (a string, a boolean) is
  // typed `error`. This route never canonicalizes, so it applies the same
  // test to the operand types: with `s: string` and `n: integer`,
  // `Add(s, n)` was typed `integer | string` here, and so was
  // `Map((a, b) ↦ a + b, ss, ys)` over lists of them, while every cell of
  // its value is an `incompatible-type` error (CE-452, CE-40.1).
  const numericCheck = NUMERIC_OPERAND_CHECK[operator];
  if (
    numericCheck !== undefined &&
    runsLibraryCanonicalForm(engine, operator, def) &&
    operands.some((d) =>
      numericOperandTypeRefused(
        d.type,
        numericCheck === 'residue'
          ? kindTypeNamesWithHook(engine, groupOneHookOf(operator)!)
          : numericCheck === 'carrier'
            ? carrierKindTypeNames(engine)
            : numericCheck === 'carrier-power'
              ? {
                  has: (name: string) =>
                    carrierKindTypeNames(engine).has(name) &&
                    kindTypeNamesWithHook(engine, 'power').has(name),
                }
              : undefined
      )
    )
  )
    return 'error';
  // The other operators check their operands against the declared
  // signature (`validateArguments`, `validate.ts`), which refuses an operand
  // whose type is provably disjoint from its parameter: `Sin(s)` with
  // `s: string` is typed `error` when boxed. The same test is applied here
  // to a ground signature with one arm. An operand that the check does not
  // decide from its type alone is not refused: `unknown`, `any`, an absent
  // operand at a position that strips `missing`, and an operand that could
  // be a collection or a tuple at an operator that broadcasts.
  if (
    numericCheck === undefined &&
    !def.lazy &&
    signatureRefusesOperandType(engine, def, operands)
  )
    return 'error';

  // An APPLY SITE of a value kind (a measurement at `Sin`) and a parameter
  // that names a kind type are typed by the rules of the kinds, as at the
  // call site (`applySiteResultType()`, `apply-site.ts`): the `apply` hook
  // of the kind answers in place of the operator's handler.
  const kindType = kindCallResultType(engine, operator, def, operands);
  if (kindType !== undefined) return kindType;

  const propagate = def.resolvedMissingBehavior === 'propagate';
  // An operand absent only in its cells, at an operator that reorders or
  // selects cells without computing from them, takes no part in the
  // absorption, as at the call site (`passesAbsentCellsThrough`).
  const passedThrough = operands.map((d) =>
    passesAbsentCellsThrough(operator, d.type)
  );
  // An operand that can be absent as a whole, at such an operator, is typed
  // from its present type, absent cells kept, as at the call site
  // (`absentCellsPresentType`).
  // Only at a position that strips `missing` of an operator that propagates
  // absence, as at the call site.
  const cellsPresent =
    propagate && movesAbsentCells(operator)
      ? operands.map((d, i) =>
          def.stripsMissingAt(i) && typeContainsMissing(d.type)
            ? absentCellsPresentType(operator, d.type)
            : undefined
        )
      : undefined;
  const hasCellsPresent = cellsPresent?.some((t) => t !== undefined) === true;
  const absorbMissing =
    propagate &&
    operands.some(
      (d, i) =>
        // Only a position that strips `missing` (`missingStrip`) makes the
        // result absent, as at the call site.
        def.stripsMissingAt(i) &&
        typeContainsMissing(d.type) &&
        !passedThrough[i]
    );
  // An operator that threads conditional values without propagating absence
  // (`threadsConditionals`): a threaded operand that can be absent as a
  // whole is typed from its present value, and the result of a `handle`
  // operator gains a `missing` arm, as at the call site
  // (`threadedPresentType`).
  const threadedPresent =
    !propagate && def.threadsConditionals !== false
      ? operands.map((d, i) =>
          def.threadsConditionalsAt(i) && typeContainsMissing(d.type)
            ? threadedPresentType(d.type)
            : undefined
        )
      : undefined;
  const threadedPresence =
    threadedPresent?.some((t) => t !== undefined) === true;
  const threadedAbsence =
    threadedPresence && def.resolvedMissingBehavior === 'handle';
  const absorbed = (t: Type): Type => {
    // A boolean predicate that answers a boolean for an absent operand
    // (`Contains(Missing, 3)` is `False`, `absentPredicateAnswer`) gains no
    // `missing` arm, as at the call site.
    if (absentPredicateAnswer(operator) !== undefined) return t;
    const r = absorbOperandAbsence(
      t,
      // A position that does not strip `missing` (`missingStrip`) takes no
      // part in the absorption, and an operand typed from its present type
      // takes part with its whole absence only, as at the call site.
      operands.map((d, i): Type => {
        if (passedThrough[i] || !def.stripsMissingAt(i))
          return stripMissingFromType(d.type);
        const present = cellsPresent?.[i];
        if (present !== undefined)
          return {
            kind: 'union',
            types: ['missing', stripMissingFromType(present)],
          };
        return d.type;
      }),
      ABSENT_CELLS_STAY_MISSING.has(operator),
      def._mapsEveryOperand
    );
    return hasCellsPresent ? withPresentCellAbsence(t, r) : r;
  };
  const absorb = (t: Type): Type =>
    absorbMissing ? absorbed(t) : threadedAbsence ? withThreadedAbsence(t) : t;

  // The operands as the type handler sees them. Set by the main handler call
  // below, and read again by the per-cell calls of the broadcast lift
  // (`cellHandlerResult`), so that every call of the handler sees the same
  // operand types.
  let handlerOperandsSeen: ReadonlyArray<OperandDescriptor> = operands;
  // A call with a spread argument is not typed by the handler, as at the call
  // site.
  const callsTypeHandler =
    typeof def.type === 'function' &&
    !describesSpreadArgument(operator, operands);
  if (typeof def.type === 'function' && !callsTypeHandler) {
    const declared = spreadCallResultType(def);
    return declared === 'unknown' ? declared : absorb(lift(declared, true));
  }
  if (callsTypeHandler) {
    const handlerOperands = propagate
      ? operands.map((d, i) => {
          if (
            !def.stripsMissingAt(i) ||
            !typeContainsMissing(d.type) ||
            passedThrough[i]
          )
            return d;
          // An operand typed from its present type is given to the handler
          // with that type, as at the call site.
          const present = cellsPresent?.[i];
          if (present !== undefined)
            return {
              type: present,
              facts: d.facts,
              structureOf: d.structureOf,
            };
          // An absent coordinate of a point (a `missing` tuple component) is
          // kept for an operator that reads coordinates, and is `nan` for one
          // that computes with them, as at the call site.
          const stripped = stripMissingFromType(
            d.type,
            ABSENT_CELLS_STAY_MISSING.has(operator) ? 'keep' : 'nan'
          );
          // A bare `missing` strips to `never`; the descriptor keeps its own
          // type there, as at the call site.
          if (stripped === 'never') return d;
          return { type: stripped, facts: d.facts, structureOf: d.structureOf };
        })
      : threadedPresence
        ? operands.map((d, i) => {
            const present = threadedPresent![i];
            return present === undefined
              ? d
              : { type: present, facts: d.facts, structureOf: d.structureOf };
          })
        : operands;
    handlerOperandsSeen = handlerOperands;
    const raw = guardedTypeHandlerCall(engine, operator, () =>
      def.type!(handlerOperands, typeHandlerContext(engine))
    );
    const answered = BoxedType.forResult(raw, engine._typeResolver)?.type;
    if (answered !== undefined)
      return absorb(
        lift(
          withCodomainForAbsentAnswer(
            answered,
            def,
            operands.map((d) => d.type)
          ),
          false
        )
      );
  }

  // A call of a function literal held by an operator definition, over a
  // collection operand: as on the value-definition branch above.
  const lambdaCall = broadcastLiftHooks?.lambdaCallType(
    engine,
    operator,
    binding,
    operands
  );
  if (lambdaCall !== undefined) return lambdaCall;
  const sig = def.signature.type;
  const inferred = callResultType(
    engine,
    operator,
    operands,
    functionResult(sig) ?? 'unknown',
    (h, a) => deriveApplicationType(engine, h, a),
    binding
  );
  if (inferred !== undefined) return absorb(inferred);
  // A function literal held by an operator definition (a literal assigned
  // to an undeclared name): a numeric tuple at a parameter its signature
  // types as a scalar or leaves open binds whole, as on the value-definition
  // branch above, and the signature result does not describe the value. The
  // application-site typing (`lambdaBroadcastType`, `boxed-function.ts`)
  // answers `any` when the result was inferred or is a number type, and
  // keeps any other declared result (a declared tuple result describes the
  // tuple argument). This branch applies the same rule.
  if (
    broadcastLiftHooks?.isLambda(def) === true &&
    (def.inferredSignature ||
      isSubtype(functionResult(sig) ?? 'unknown', 'number')) &&
    operands.some(
      (d, i) =>
        (isNumericTupleArgumentType(d.type) || isTupleArgumentType(d.type)) &&
        !parameterAdmitsTuple(sig, i, kindTypeNames(engine)) &&
        parameterReachesBody(
          (def as { _lambdaLiteral?: Expression })._lambdaLiteral,
          i
        )
    )
  )
    return (
      componentwiseTupleCallType(
        (def as { _lambdaLiteral?: Expression })._lambdaLiteral,
        operands.map((d) => d.type)
      ) ?? 'any'
    );
  // An operand typed from its present type binds the type variables, and
  // takes part in the choice of an overload arm, with that type, as at the
  // call site.
  const solvedOperands = hasCellsPresent
    ? operands.map((d, i) => {
        const present = cellsPresent?.[i];
        return present === undefined
          ? d
          : { type: present, facts: d.facts, structureOf: d.structureOf };
      })
    : operands;
  const actuals: SolveActual[] = solvedOperands.map(actualOfDescriptor);
  const stripsAt = (i: number): boolean =>
    def.stripsMissingAt(i) &&
    !passedThrough[i] &&
    cellsPresent?.[i] === undefined;
  return absorb(
    lift(
      instantiatedResultTypeOverActuals(sig, actuals, {
        threadable: def._mapsEveryOperand,
        stripMissing: stripsAt,
        lazy: def.lazy,
        resolver: engine._typeResolver,
      }) ??
        overloadResultType(engine, sig, solvedOperands, actuals, {
          threadable: def._mapsEveryOperand,
          stripMissing: stripsAt,
          lazy: def.lazy,
        }) ??
        functionResult(sig) ??
        'unknown',
      true
    )
  );

  // The broadcast lift the expression route applies after its handler
  // (`BoxedFunction.type`, "Honest typing for list broadcast"): a
  // broadcastable operator over a collection operand evaluates element-wise,
  // so the handler's scalar per-element result is re-shaped to the
  // collection. Shared logic, `broadcast-lift-type.ts`.
  // `fromSignature` is `true` when `perElement` is the declared result of
  // the signature, which is solved against the cells of a collection
  // operand, and `false` when a type handler answered it from the whole
  // operands (`BroadcastLiftInput.sigResultIsPerElement`).
  function lift(perElement: Type, fromSignature: boolean): Type {
    const hooks = broadcastLiftHooks;
    if (hooks === undefined) return perElement;
    const mappable = hooks.mappableSlot(def);
    if (!(def._mapsEveryOperand || mappable !== 'no-plan')) return perElement;
    if (hooks.isLambda(def)) return perElement;
    // A call with a surplus operand evaluates to one error, so its value is
    // not a collection: it keeps the per-element type, as on the expression
    // route (`BoxedFunction.type`).
    if (exceedsSurplusArity(def, operands.length)) return perElement;
    const views = operands.map(viewOfDescriptor);
    // The type handler called again with the operands in `cells` typed as
    // one cell of a broadcast (`cells[i]`), for the per-cell results the
    // lift reads, as on the expression route (`BoxedFunction.type`). Every
    // other operand is the descriptor of the main handler call
    // (`handlerOperandsSeen`), and an answer that strips to `never` takes the
    // declared codomain (`withCodomainForAbsentAnswer`), as the main answer
    // does. The facts of a retyped operand are read from its cell type
    // (`describeType`): the operand's own facts describe the whole
    // collection or union, and would contradict the narrower type (a
    // possible collection beside a scalar type).
    // With `byTypeOnly`, a retyped operand is described by its cell type
    // alone, without the operand's structure: the cell is one ARM of a
    // declared union (`armwiseUnionBroadcastResultType`), so it states what
    // the value is, where the structure (an application of `Negate` over
    // the union-typed symbol) would say the value is unproven and keep a
    // handler from rejecting an arm it rejects at boxing.
    const cellHandlerResult = (
      cells: ReadonlyArray<Type | undefined>,
      byTypeOnly = false
    ): Type | undefined => {
      if (!callsTypeHandler) return undefined;
      if (cells.every((c) => c === undefined)) return undefined;
      const cellOperands = handlerOperandsSeen.map((d, i) =>
        cells[i] === undefined
          ? d
          : byTypeOnly
            ? describeType(cells[i]!, d.facts.closed)
            : {
                ...describeType(cells[i]!, d.facts.closed),
                structureOf: d.structureOf,
              }
      );
      const raw = guardedTypeHandlerCall(engine, operator, () =>
        def.type!(cellOperands, typeHandlerContext(engine))
      );
      const t = BoxedType.forResult(raw, engine._typeResolver)?.type;
      if (t === undefined) return undefined;
      return withCodomainForAbsentAnswer(
        t,
        def,
        operands.map((d) => d.type)
      );
    };
    return (
      broadcastLiftType({
        def,
        operator,
        integerValuedFloat: (i) =>
          handlerOperandsSeen[i] !== undefined &&
          holdsIntegerValuedFloat(handlerOperandsSeen[i]),
        views,
        sigResult: perElement,
        sigResultIsPerElement: fromSignature,
        mappable: mappable === 'no-plan' ? undefined : mappable,
        mapsOneRank: hooks.mapsOneRank(def),
        slotElement: hooks.slotElement(def),
        armwiseTupleArms: hooks.typesTupleArmsAsCells(def),
        hasTensors: views.some((v) => v.tensorShape),
        // The handler typed again with each scalar-or-list union operand
        // typed as its cell, as on the expression route
        // (`BoxedFunction.type`).
        unionCellResult: () =>
          cellHandlerResult(
            operands.map((d) => scalarOrListUnionCellType(d.type))
          ),
        // The handler typed again with each trigger of the abstract
        // collection lift typed as its cell (`abstractCollectionCell`), as
        // on the expression route.
        abstractCellResult: (cells) => cellHandlerResult(cells),
        // The handler typed with each union trigger typed as one of its
        // arms, by type alone (`armwiseUnionBroadcastResultType`).
        armCellResult: (cells) => cellHandlerResult(cells, true),
      }) ?? perElement
    );
  }
}

/**
 * The result type of applying an OVERLOAD SET `sig` (an intersection of
 * signatures) to operands known only by their types. `undefined` when `sig`
 * is not an overload set, or when no arm can take the operands.
 *
 * The expression route resolves an overload set with `resolveOverload`
 * (`overload.ts`), which reads boxed operands. A type handler that types a
 * call it does not hold (the completed call of a pipe stage, `xs |>
 * Take(2)`) has only descriptors, and without this resolution the call was
 * typed `unknown`. The rule is the same as on the expression route, read
 * from types only:
 *
 * - Each generic arm is first solved against the operand types
 *   (`instantiateArmOverActuals`), and the tests below read the solved
 *   parameters. An arm whose bound the operands violate is not taken.
 * - An arm takes the operands when it admits their count, and when no
 *   operand is provably disjoint from the parameter that it binds. An
 *   operand of a lazy operator, an `unknown` or `any` operand, and a
 *   collection operand at a threadable position refute no arm.
 * - When every operand is a subtype of its parameter in every arm that
 *   takes the operands, the types decide the arm, ranked as
 *   `resolveOverload` ranks it: the arm whose solved parameters are more
 *   specific (`isMoreSpecific`) wins, a ground arm wins over a generic arm
 *   with the same solved parameters, and the first one declared wins a tie
 *   that remains. So `((T) -> T where T) & ((number) -> number)` over an
 *   `integer` operand is `integer`: the generic arm solves to `(integer) ->
 *   integer`, which is more specific than `(number) -> number`.
 * - Otherwise the types do not decide the arm, and the result is the join
 *   of the results of every arm that takes the operands. A result `unknown`
 *   makes the join `unknown`, as on the expression route (`resolvedArm`,
 *   `boxed-function.ts`).
 *
 * The result of each arm is its declared result, with the type variables of
 * a generic arm solved against the operands. In the join, a variable that
 * the operands leave unsolved is read as its declared bound.
 */
function overloadResultType(
  engine: ComputeEngine,
  sig: Type,
  operands: ReadonlyArray<OperandDescriptor>,
  actuals: ReadonlyArray<SolveActual>,
  options: {
    threadable: Threadable | undefined;
    stripMissing: (i: number) => boolean;
    lazy: boolean | undefined;
  }
): Type | undefined {
  const arms = overloadArms(sig);
  if (arms === undefined) return undefined;
  const n = operands.length;
  const ctx = { ...options, resolver: engine._typeResolver };
  const taken: {
    arm: FunctionSignature;
    instance: FunctionSignature;
    generic: boolean;
    undecidedConformance: boolean;
    subtypes: boolean;
  }[] = [];
  const threadableAt = (i: number) =>
    isThreadableAt(options.threadable, i) && actuals[i].liftable === true;
  for (const arm of arms) {
    const { min, max } = arityBounds(arm);
    if (n < min || n > max) continue;
    const solved = instantiateArmOverActuals(arm, actuals, ctx);
    if (solved === undefined) continue;
    const { instance, undecidedConformance } = solved;
    let takes = true;
    let subtypes = true;
    for (let i = 0; i < n && takes; i++) {
      const param = paramAt(instance, i);
      if (param === undefined) {
        takes = false;
        break;
      }
      const t = operands[i].type;
      if (isSubtype(t, param)) continue;
      // A value of a value kind admitted through its carrier decides the arm
      // as a subtype does (`admitsThroughCarrier()`, `kind-admission.ts`).
      if (
        !options.lazy &&
        admitsThroughCarrier(engine, t, param, threadableAt(i))
      )
        continue;
      subtypes = false;
      if (options.lazy || t === 'unknown' || t === 'any') continue;
      if (isThreadableAt(options.threadable, i) && actuals[i].liftable === true)
        continue;
      // A number beside the kind value that is outside the parameter
      // (`enclosure | nan` at `real`) leaves the arm open, as an overlap does.
      if (admitsThroughCarrier(engine, t, param, false, false, true)) continue;
      if (provablyDisjoint(t, param)) takes = false;
    }
    if (!takes) continue;
    taken.push({
      arm,
      instance,
      generic: isGenericSignature(arm),
      undecidedConformance,
      subtypes,
    });
  }
  if (taken.length === 0) return undefined;
  // An arm that only a subtype of the operand's type satisfies does not
  // compete with an arm without it, as on the boxed route
  // (`resolveOverload`, `overload.ts`). It stays in the join below, and an
  // operand that leaves it open makes the join.
  const conforming = taken.filter((c) => !c.undecidedConformance);
  const preferred = conforming.length > 0 ? conforming : taken;
  const decided = taken.every((c) => c.subtypes);
  const resultOf = (arm: FunctionSignature): Type =>
    instantiatedResultTypeOverActuals(arm, actuals, {
      ...options,
      resolver: engine._typeResolver,
    }) ??
    functionResult(arm) ??
    'unknown';
  if (decided) {
    // The ranking of `resolveOverload` (`outranks`, `overload.ts`): an arm
    // wins when its instance is more specific, and, when the two instances
    // have the same parameters, a ground arm wins over a generic one. A tie
    // that remains goes to the arm declared first.
    const outranks = (a: (typeof taken)[number], b: (typeof taken)[number]) =>
      isMoreSpecific(a.instance, b.instance, n) ||
      (!a.generic &&
        b.generic &&
        sameParameters(a.instance, b.instance, n) &&
        !isMoreSpecific(b.instance, a.instance, n));
    // An arm that admits each kind operand by type is preferred over an arm
    // that admits one only through its carrier, as on the boxed route
    // (`armsAdmittingKindsByType`, `overload.ts`).
    const byType = options.lazy
      ? preferred
      : preferred.filter((c) =>
          armAdmitsKindsByType(
            engine,
            c.instance,
            operands.map((d) => d.type),
            threadableAt
          )
        );
    const ranked = byType.length > 0 ? byType : preferred;
    let selected = ranked[0];
    for (const candidate of ranked.slice(1))
      if (outranks(candidate, selected)) selected = candidate;
    return resultOf(selected.arm);
  }
  // An operand that does not decide the arm gives no solution to a type
  // variable that it binds, and the solve answers `unknown`. The result of
  // the arm is then read with each variable as its declared bound, as the
  // expression route reads it: `Take(u, 2)` for an `unknown` operand `u` is
  // `list<unknown> | string`.
  const results = taken.map(({ arm }) => {
    const r = resultOf(arm);
    return r === 'unknown'
      ? (functionResult(readTypeVariablesAsBounds(arm)) ?? 'unknown')
      : r;
  });
  if (results.some((r) => r === 'unknown')) return 'unknown';
  return widen(...results);
}

/**
 * The signature `arm` at a call whose operands are `actuals`: each type
 * variable of a generic arm solved against the operands, as the expression
 * route does (`instantiateArm`, `overload.ts`). A variable that the solve
 * leaves open is read as its declared bound. `undefined` when the operands
 * violate a bound of the arm, which the call then cannot take. A ground arm
 * is returned unchanged. `undecidedConformance` is the one of the solve
 * (`TypeInferenceResult`).
 */
function instantiateArmOverActuals(
  arm: FunctionSignature,
  actuals: ReadonlyArray<SolveActual>,
  ctx: Parameters<typeof solveArmOverActuals>[2]
): { instance: FunctionSignature; undecidedConformance: boolean } | undefined {
  if (!isGenericSignature(arm))
    return { instance: arm, undecidedConformance: false };
  const solved = solveArmOverActuals(arm, actuals, ctx);
  if (solved.failures.length > 0) return undefined;
  return {
    instance: instantiateSolvedArm(arm, solved),
    undecidedConformance: solved.undecidedConformance === true,
  };
}

/** Whether `arm` has a `where` clause. */
function isGenericSignature(arm: FunctionSignature): boolean {
  return arm.typeParams !== undefined && arm.typeParams.length > 0;
}

/** Whether `a` and `b` have parameters that are subtypes of each other at
 * each of the `n` positions of a call. */
function sameParameters(
  a: FunctionSignature,
  b: FunctionSignature,
  n: number
): boolean {
  for (let i = 0; i < n; i++) {
    const pa = paramAt(a, i);
    const pb = paramAt(b, i);
    if (pa === undefined || pb === undefined) return false;
    if (!isSubtype(pa, pb) || !isSubtype(pb, pa)) return false;
  }
  return true;
}

/**
 * The result type of a call with a spread argument of an operator that has a
 * type handler. The handler reads its operands by position, and a spread
 * stands for any number of them, so the type is the declared result of the
 * operator, with no arm or type variable solved against the operands.
 *
 * `unknown` when the declared result does not describe the value:
 * - a type that admits any list, set, tuple or dictionary (`value` for `Add`,
 *   `set` for `Intersection`), which the argument check of an enclosing call
 *   would refuse (`First(Add(...vs))`);
 * - the result of an operator that also computes with points, whose declared
 *   result is `number` (`Subtract`);
 * - the result of an operator that maps over a list and does not give a
 *   number or a boolean (`DigitCount`).
 *
 * The number that an operator that maps over a list gives is typed `number`:
 * a list of a narrower type with a `nan` arm would be refused at a
 * `list<number>` parameter (`Arctan2(...ps)`).
 */
export function spreadCallResultType(def: BoxedOperatorDefinition): Type {
  if (def.broadcastExemptions.includes('tuples')) return 'unknown';
  const declared = functionResult(def.signature.type) ?? 'unknown';
  const mapsOperands =
    def._mapsEveryOperand ||
    (broadcastLiftHooks !== undefined &&
      broadcastLiftHooks.mappableSlot(def) !== 'no-plan');
  if (mapsOperands && declared !== 'boolean')
    return isSubtype(declared, 'number') ? 'number' : 'unknown';
  return ANY_CONTAINER.some((t) => isSubtype(t, declared))
    ? 'unknown'
    : declared;
}

/** The container types that say nothing of their elements. */
const ANY_CONTAINER: ReadonlyArray<Type> = [
  'list',
  'set',
  'tuple',
  'dictionary',
];

/** The context every `'types'`-shape handler call receives. */
export function typeHandlerContext(engine: ComputeEngine): TypeHandlerContext {
  return {
    engine,
    derive: (operator, operands) =>
      deriveApplicationType(engine, operator, operands),
  };
}

/** The solver's view of a descriptor: the same five reads
 * `actualOfOperand` makes on an expression, each answered from the
 * descriptor's type, facts and structure. */
export function actualOfDescriptor(d: OperandDescriptor): SolveActual {
  const structure = d.structureOf?.();
  const isTop = d.type === 'unknown' || d.type === 'any';
  return {
    type: d.type,
    literal: structure?.kind === 'number',
    valid: d.type !== 'error',
    inferable:
      structure?.kind === 'symbol' && structure.inferred === true && isTop,
    // A string never lifts (`typeCouldBeUnkeyedCollection` excludes it); a
    // value known to be a finite indexed collection lifts even when its
    // type is a top type. Read on demand, as the field's contract says.
    get liftable(): boolean {
      return (
        typeCouldBeUnkeyedCollection(d.type) ||
        (d.facts.indexed === true && d.facts.finiteCollection === true)
      );
    },
  };
}

/**
 * A type handler that read an ABSENT operand (`Filter(Missing, p)`; the
 * descriptor of a bare `Missing` keeps its own type) often answers `missing`
 * alone, which strips to `never`, a subtype of everything: the absorption
 * then read it as numeric and typed `Filter(Missing, p)` as `number`, so its
 * marker was `NaN` instead of `Missing`. When the signature's declared result
 * is a COLLECTION or a point, that is the codomain of such an answer
 * (`missing | collection` for `Filter`), and the absorption reads it
 * correctly. A numeric codomain keeps the absorption's reading (`Negate` of an
 * absent operand is a `number`, its marker `NaN`), and a boolean one keeps the
 * handler's own answer.
 */
export function withCodomainForAbsentAnswer(
  answered: Type,
  def: { signature: { type: Type } },
  operandTypes: ReadonlyArray<Type> | (() => ReadonlyArray<Type>)
): Type {
  if (stripMissingFromType(answered) !== 'never') return answered;
  const types =
    typeof operandTypes === 'function' ? operandTypes() : operandTypes;
  // Only when an operand IS absent (typed `missing`, or `never` as a symbol
  // assigned `Missing` is): a handler may answer `never` for a reason of its
  // own — a contradiction it wants surfaced — and that answer is left alone.
  if (!types.some((t) => t === 'never' || stripMissingFromType(t) === 'never'))
    return answered;
  // A polymorphic signature (`-> collection where T`) reads its result
  // through the bounds of its type variables.
  const declared = functionResult(
    readTypeVariablesAsBounds(def.signature.type)
  );
  if (declared === undefined) return answered;
  if (
    !isSubtype(declared, COLLECTION_SHAPE_TYPE) &&
    !isTupleShapedType(declared)
  )
    return answered;
  return reduceType({ kind: 'union', types: ['missing', declared] });
}

/**
 * The result type of a call of the operator `def`, named `operator`, over
 * operands known only by their descriptors, by the rules of the value kinds
 * (`docs/plans/2026-10-26-value-kinds.md`, section 4.5): at an APPLY SITE
 * (a kind operand admitted only through the carrier of its kind,
 * `isApplySite()`, `kind-admission.ts`), {@link kindApplySiteResultType};
 * else, at a parameter that names a kind type,
 * {@link namedKindResultTypeOverTypes}. `undefined` when neither applies,
 * and the ordinary typing applies. The expression route gives the same
 * answer for the boxed call (`applySiteResultType()`, `apply-site.ts`).
 */
function kindCallResultType(
  engine: ComputeEngine,
  operator: string,
  def: BoxedOperatorDefinition,
  operands: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (def.lazy || def.evaluate === undefined || operands.length === 0)
    return undefined;
  // The operand types decide, not whether the engine holds a kind value
  // yet (`someKindAdmittedByCarrier()`): a descriptor typed `measurement` is
  // the evidence. With that gate, `Ln(m)` with `m: measurement` was typed
  // `number` in an engine that had not boxed a measurement yet, and
  // `measurement | number` after.
  const types = operands.map((d) => d.type);
  if (types.some((t) => hasCarrierKindArm(engine, t))) {
    const retype = (i: number, t: Type): OperandDescriptor => ({
      ...describeType(t, operands[i].facts.closed),
      structureOf: operands[i].structureOf,
    });
    const arm = applySiteArmOverTypes(engine, def, types);
    const result =
      arm !== undefined
        ? kindApplySiteResultType(
            engine,
            operator,
            arm,
            operands,
            kindCarrierOperands(engine, def, arm, types),
            retype
          )
        : undecidedSiteResultType(engine, operator, def, operands, retype);
    if (result !== undefined) return result;
  }
  return namedKindResultTypeOverTypes(
    engine,
    operator,
    def,
    operands.map((d) => d.type)
  );
}

/**
 * The signature arm of `def` at which a call with operands of types
 * `types` is an apply site of a value kind, or `undefined` when it is not
 * one. For an overload set, the arm is selected from the types as the
 * expression route selects it (`resolveOverload()`, `overload.ts`): among
 * the arms that take the operands (each operand is a subtype of its
 * parameter, or is admitted through its carrier), an arm that admits each
 * kind operand by type is preferred, and the call is then not an apply
 * site; otherwise the most specific arm is taken.
 * When no arm of the set holds every value of the operands, the answer is
 * `undefined`: see {@link undecidedSiteResultType}.
 */
function applySiteArmOverTypes(
  engine: ComputeEngine,
  def: BoxedOperatorDefinition,
  types: ReadonlyArray<Type>
): Type | undefined {
  const sig = def.signature.type;
  const arms = overloadArms(sig);
  if (arms === undefined)
    return isApplySite(engine, def, sig, types) ? sig : undefined;
  const n = types.length;
  const threadable = (i: number) =>
    def._mapsEveryOperand === true && typeCouldBeUnkeyedCollection(types[i]);
  const taken = arms.filter((arm) => {
    const { min, max } = arityBounds(arm);
    if (n < min || n > max) return false;
    return types.every((t, i) => {
      const param = paramAt(arm, i);
      return (
        param !== undefined &&
        (isSubtype(t, param) ||
          admitsThroughCarrier(engine, t, param, threadable(i)))
      );
    });
  });
  if (taken.length === 0) return undefined;
  if (taken.some((arm) => armAdmitsKindsByType(engine, arm, types, threadable)))
    return undefined;
  let selected = taken[0];
  for (const arm of taken.slice(1))
    if (isMoreSpecific(arm, selected, n)) selected = arm;
  return isApplySite(engine, def, selected, types) ? selected : undefined;
}

/**
 * The static result type of a call of the overloaded operator `def` when no
 * arm holds every value of the operands and one has a kind arm beside
 * numbers (`enclosure | nan` at `((real) -> real) & ((string) -> boolean)`).
 * The values select the arm at evaluation, so the type is the union of the
 * results of every arm that can take the operands: the result of an apply
 * site ({@link kindApplySiteResultType}) at an arm that admits a kind operand
 * through its carrier, else the declared result. A type variable is read as
 * its bound. `undefined`, and the ordinary typing applies, when `def` is not
 * overloaded, when an arm holds every value by type, or when no arm is an
 * apply site. The expression route (`applySiteResultType()`, `apply-site.ts`)
 * and the route from types both call this function.
 */
export function undecidedSiteResultType(
  engine: ComputeEngine,
  operator: string,
  def: BoxedOperatorDefinition,
  operands: ReadonlyArray<OperandDescriptor>,
  retype: (i: number, t: Type) => OperandDescriptor
): Type | undefined {
  const arms = overloadArms(def.signature.type);
  if (arms === undefined) return undefined;
  const n = operands.length;
  const types = operands.map((d) => d.type);
  const results: Type[] = [];
  let hasSite = false;
  for (const declared of arms) {
    const { min, max } = arityBounds(declared);
    if (n < min || n > max) continue;
    const arm = readTypeVariablesAsBounds(declared) as FunctionSignature;
    const params = types.map((_, i) => paramAt(arm, i) ?? 'never');
    if (types.every((t, i) => isSubtype(t, params[i]))) return undefined;
    const possible = types.every((t, i) => {
      const threadable =
        def._mapsEveryOperand === true && typeCouldBeUnkeyedCollection(t);
      return (
        !provablyDisjoint(t, params[i]) ||
        admitsThroughCarrier(engine, t, params[i], threadable, false, true)
      );
    });
    if (!possible) continue;
    if (isApplySite(engine, def, arm, types)) {
      hasSite = true;
      results.push(
        kindApplySiteResultType(
          engine,
          operator,
          arm,
          operands,
          kindCarrierOperands(engine, def, arm, types),
          retype
        )
      );
    } else results.push(functionResult(arm) ?? 'unknown');
  }
  if (!hasSite) return undefined;
  // `widen()` drops `unknown`.
  return results.includes('unknown') ? 'unknown' : widen(...results);
}

/**
 * The static result type of a call of the operator `operator` that is an
 * APPLY SITE of a value kind (`docs/plans/2026-10-26-value-kinds.md`,
 * section 4.5), resolved to the signature arm `arm`, over the operands
 * `operands`; `siteOperands` are the indices of the operands admitted only
 * through the carrier of their kind (`kindCarrierOperands()`,
 * `kind-admission.ts`), and `retype(i, t)` is the descriptor of the operand
 * `i` with the type `t`. The expression route (`applySiteResultType()`,
 * `apply-site.ts`) and the route from types (`deriveApplicationType()`)
 * both call this function, so that the two give the same type. In order:
 *
 * - an operator whose declared result type is not a number type, or a
 *   number type joined with `tuple` (`number | tuple` at `Mean`), keeps it:
 *   `IsInteger(U)` is `boolean`, `Trace(U)` is `number | tensor`;
 * - when no kind type among the operands declares `apply` (the reading per
 *   type: any registered head of the type), the operator's own handler
 *   runs, and the call is typed by the operator's ordinary result over the
 *   operands with each kind arm replaced by its carrier (`h(K(1))` for
 *   `h: (real) -> real` is `real`);
 * - else the CELL type is the union, over the kind types of the operands
 *   (in the elements of a collection operand too), of the answer of the
 *   kind type's `resultType` hook, or of the kind type itself
 *   (`residueResultType()`), put in the cells of the ordinary result, which
 *   gives the shape (`Sin([U1, U2])` is a list of `umeasurement`,
 *   `Mean([U, U])` is `umeasurement`); and when an operand may also be a
 *   value with no kind (`real | umeasurement`), the ordinary result is
 *   joined in; when it may be `NaN` (`umeasurement | nan`), `nan` is.
 */
export function kindApplySiteResultType(
  engine: ComputeEngine,
  operator: string,
  arm: Type,
  operands: ReadonlyArray<OperandDescriptor>,
  siteOperands: ReadonlyArray<number>,
  retype: (i: number, t: Type) => OperandDescriptor
): Type {
  const declared = functionResult(arm);
  if (
    declared !== undefined &&
    declared !== 'unknown' &&
    declared !== 'any' &&
    !hasNumberArm(declared)
  )
    return declared;

  const kinds = carrierKindTypeNames(engine);
  const substituted = operands.map((d, i) => {
    if (!siteOperands.includes(i)) return d;
    // A parameter that is a type variable (`T` of `Conjugate`) is read as its
    // bound. Read as the variable, it admits no carrier, and the operand
    // would keep its kind type and be derived here again without end.
    const param =
      typeof arm === 'object' && arm.kind === 'signature'
        ? carrierParamAt(arm, i)
        : undefined;
    const carrier =
      param === undefined ? undefined : withKindCarriers(engine, d.type, param);
    return retype(i, carrier ?? withoutKindArmsDeep(d.type, kinds));
  });
  const ordinary =
    deriveApplicationType(engine, operator, substituted) ??
    declared ??
    'unknown';

  const names = new Set<string>();
  for (const i of siteOperands)
    for (const name of kindArmNames(operands[i].type, kinds)) names.add(name);
  if (![...names].some((name) => kindTypeHasHook(engine, name, 'apply')))
    return ordinary;

  const cell = residueResultType(operands, engine, operator);
  const certain = siteOperands.every((i) =>
    isUninhabitedWithoutKinds(stripMissingFromType(operands[i].type), kinds)
  );
  // `isUninhabitedWithoutKinds()` reads `enclosure | nan` as a kind value for
  // certain, so the ordinary result does not bring the `NaN` that such an
  // operand gives (`Sin(x)` with `x: enclosure | nan` and the value `NaN`).
  const mayBeNaN =
    certain &&
    siteOperands.some((i) =>
      isSubtype('nan', typeWithoutShape(operands[i].type))
    );
  return withCells(ordinary, mayBeNaN ? widen(cell, 'nan') : cell, !certain);
}

/**
 * `t` is a number type, or a union of a number type and `tuple` types (the
 * mean of numbers or of points at `Mean`). Another union with a number arm
 * (`number | tensor` at `Trace`) keeps its declared result.
 */
function hasNumberArm(t: Type): boolean {
  if (isSubtype(t, 'number')) return true;
  const r = resolveTypeAlias(t);
  return (
    typeof r === 'object' &&
    r.kind === 'union' &&
    r.types.some((arm) => isSubtype(arm, 'number')) &&
    r.types.every((arm) => isSubtype(arm, 'number') || isSubtype(arm, 'tuple'))
  );
}

/** `shape` with every cell replaced by `cell`, or joined with `cell` when
 * `join` is true (a cell that may also be a value with no kind keeps its
 * ordinary type beside the kind type): a list, a tuple, or a union of them
 * keeps its structure; any other type is a cell. */
function withCells(shape: Type, cell: Type, join: boolean): Type {
  return mapCells(shape, (t) => (join ? widen(t, cell) : cell));
}

/** `shape` with every cell replaced by `leaf(cell)`: a list, a tuple, or a
 * union of them keeps its structure; any other type is a cell. */
function mapCells(shape: Type, leaf: (t: Type) => Type): Type {
  if (typeof shape === 'string') return leaf(shape);
  switch (shape.kind) {
    case 'list':
      return { ...shape, elements: mapCells(shape.elements, leaf) };
    case 'tuple':
      return {
        ...shape,
        elements: shape.elements.map((e) => ({
          ...e,
          type: mapCells(e.type, leaf),
        })),
      };
    case 'union':
      return reduceType({
        kind: 'union',
        types: shape.types.map((t) => mapCells(t, leaf)),
      });
    default:
      return leaf(shape);
  }
}

/**
 * The result type of a call of the operator `def`, named `operator`, with
 * its own handler, whose parameter NAMES a kind type
 * (`h2: (real | umeasurement) -> real`, group 2 of
 * `docs/plans/2026-10-26-value-kinds.md`, section 4.2), over operands of
 * types `operandTypes`, when the `resultType` hook of the kind type of an
 * operand at such a parameter answers for the operator (section 4.5, rule
 * 5); else `undefined`, and the declared result type of the operator
 * applies, which is the host's promise. Not for the operators that handle
 * a kind through its hooks (`handlesKindsByHooks()`), which have their own
 * rules, nor for an overload set. The expression route calls this function
 * too (`applySiteResultType()`, `apply-site.ts`).
 */
export function namedKindResultTypeOverTypes(
  engine: ComputeEngine,
  operator: string,
  def: BoxedOperatorDefinition,
  operandTypes: ReadonlyArray<Type>
): Type | undefined {
  // Cheap gate: a kind type with a `resultType` hook is registered.
  if (!someKindHasResultType(engine)) return undefined;
  if (def.lazy || def.evaluate === undefined) return undefined;
  if (handlesKindsByHooks(engine, operator, def)) return undefined;
  const sig = def.signature.type;
  if (typeof sig !== 'object' || sig.kind !== 'signature') return undefined;
  const kinds = kindTypeNames(engine);
  const shapeless = operandTypes.map((t) => typeWithoutShape(t));
  const answers: Type[] = [];
  operandTypes.forEach((t, i) => {
    const param = paramAt(sig, i);
    if (param === undefined || !hasKindArm(param, kinds)) return;
    for (const name of kindArmNames(t, kinds)) {
      const hook = kindTypeInfo(engine, name)?.resultType;
      const answer = hook?.(operator, shapeless);
      if (answer === undefined) continue;
      answers.push(
        typeof answer === 'string' ? engine.type(answer).type : answer
      );
    }
  });
  if (answers.length === 0) return undefined;
  const cell =
    answers.length === 1
      ? answers[0]
      : reduceType({ kind: 'union', types: answers });
  // A collection (or a tuple) at such a parameter of an operator that
  // broadcasts is mapped over its cells, as a collection of numbers is, so
  // the answer of the hook is the CELL type of the result, and the operand
  // keeps its shape: `Sin(list<quantity>)` is `list<number>`,
  // `Abs(list<quantity^2>)` is `list<quantity^2>`. A cell that may also
  // hold a value with no kind (`list<quantity | integer>`) keeps the
  // declared result of the operator beside the answer.
  if (def._mapsEveryOperand === true) {
    const shaped = operandTypes.findIndex((t, i) => {
      const param = paramAt(sig, i);
      return (
        param !== undefined &&
        hasKindArm(param, kinds) &&
        hasKindArm(t, kinds) &&
        (typeCouldBeUnkeyedCollection(t) || isTupleShapedType(t))
      );
    });
    if (shaped >= 0) {
      const declared = functionResult(sig) ?? 'unknown';
      const shape = withoutKindArmsDeep(
        stripMissingFromType(operandTypes[shaped]),
        kinds
      );
      return mapCells(shape, (t) =>
        t === 'never' ? cell : widen(declared, cell)
      );
    }
  }
  return cell;
}

installOperatorCalleeDerivation((engine, head, args, definition) =>
  deriveApplicationType(engine, head, args, { operator: definition })
);
installSignatureResultDerivation((body, params, bodyType) =>
  deriveSignatureResultType(
    body,
    params,
    bodyType,
    typeHandlerContext(body.engine)
  )
);
