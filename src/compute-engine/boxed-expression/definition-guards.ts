/**
 * The two tag guards over a `BoxedDefinition` — is it a VALUE binding, is it
 * an OPERATOR binding. A leaf module on purpose: they are needed by modules
 * that `utils.ts` (transitively, through `boxed-operator-definition.ts` and
 * `function-utils.ts`) depends on, and keeping them here is what lets
 * `collection-element-memo.ts` — which `function-utils.ts` imports for the
 * pure-application memo — use them without closing a cycle through
 * `utils.ts`. `utils.ts` re-exports both, so every existing import site is
 * unchanged.
 */
import type {
  BoxedDefinition,
  BoxedOperatorDefinition,
  Expression,
  TaggedOperatorDefinition,
  TaggedValueDefinition,
} from '../global-types.js';
import type { TypeReference } from '../../common/type/types.js';
import { DEFAULT_COMPLEXITY } from './constants.js';

export function isValueDef(
  def: BoxedDefinition | undefined
): def is TaggedValueDefinition {
  return def !== undefined && 'value' in def;
}

export function isOperatorDef(
  def: BoxedDefinition | undefined
): def is TaggedOperatorDefinition {
  return def !== undefined && 'operator' in def;
}

/**
 * Whether the value stored in the definition `def` is a function, whatever the
 * declared type: a variable declared `any` can hold a function now and a
 * number later.
 */
export function holdsFunction(def: BoxedDefinition | undefined): boolean {
  if (!isValueDef(def)) return false;
  const type = def.value.storedValue?.type;
  return (
    type !== undefined &&
    !type.isUnknown &&
    type.type !== 'never' &&
    type.matches('function')
  );
}

/**
 * Whether the operator `def` has a definition: an `evaluate`, an
 * `evaluateAsync` or a `canonical` handler. A declaration with a signature
 * only (`ce.declare('h', { signature: '(number) -> number' })`) has none, so
 * `h_2` is the name `h_2`, not the call `h(2)` (CE-2744).
 */
export function isDefinedOperator(def: TaggedOperatorDefinition): boolean {
  const op = def.operator;
  return (
    op.evaluate !== undefined ||
    op.evaluateAsync !== undefined ||
    op.canonical !== undefined
  );
}

/**
 * Whether an application of the operator `def` maps over every collection
 * operand, element by element: element `k` of the result depends only on
 * element `k` of each list operand, so `Sin([1, 2, 3])` is
 * `[Sin(1), Sin(2), Sin(3)]` and `[1, 2] + [3, 4]` is `[4, 6]`.
 *
 * The engine derives the answer from the signature of the definition. It
 * is `true` for:
 *
 * - a standard-library operator whose every parameter is declared
 *   `broadcastable<T>` (`Add`, `Multiply`, `Sin`, `Less`, `And`);
 * - an operator declared with an `evaluate` handler, neither `lazy` nor
 *   `scoped`, whose every parameter (required, optional and variadic) is
 *   declared `broadcastable<T>` with a `T` that holds neither a list nor a
 *   tuple;
 * - a function defined by clauses with one signature of that form, when it
 *   holds no argument and binds no variable;
 * - a copy or an extension of such a definition, while the types of its
 *   parameters are the same, or it only adds overloads that take no list
 *   and no tuple whole.
 *
 * It is `false` for every other definition: one with a parameter that takes
 * its argument whole (`Max`, `Take`, `At`), a host operator whose `T` can
 * hold a list or a tuple (`broadcastable<value>`,
 * `broadcastable<tuple<number, number>>`), a function literal, and
 * `undefined`. A `false` answer does not say that no parameter maps.
 *
 * The answer is a statement about the definition, not about one call. The
 * handlers of three standard-library operators take collection operands
 * whole in one case: `Equal` and `NotEqual` compare two collections whole,
 * and `Multiply` with a matrix operand is the matrix product (a matrix by a
 * matrix, a vector by a matrix, a matrix by a vector:
 * `[1, 2, 3] * [[1, 2], [3, 4], [5, 6]]` is `[22, 28]`). A caller that
 * rewrites the operands of a call must also check their types.
 *
 * @category Definitions
 */
export function mapsEveryOperand(
  def: BoxedOperatorDefinition | undefined
): boolean {
  return def?._mapsEveryOperand === true;
}

/** An inferred, unassigned binding is a guess that external facts may replace.
 * Explicit declarations, including an unknown local binding, shadow the
 * external environment. */
export function isInferredDefinition(
  def: BoxedDefinition | undefined
): boolean {
  return (
    isValueDef(def) &&
    def.value.inferredType &&
    def.value.storedValue === undefined
  );
}

/**
 * True when an operator definition can be replaced by a second declaration of
 * its name: its signature is inferred, and it holds nothing that an author
 * gave. This is the case of a host that declared a name with only
 * `{ signature, inferredSignature: true }` to mark it as an operator before it
 * gives a definition.
 *
 * An inferred signature alone is not sufficient. An operator that the author
 * declared without a `signature` also has an inferred signature, and so does a
 * function literal given to `ce.assign()`. So the definition must also have no
 * handler (each function-valued field of an operator definition), and each
 * flag and each documentation field must have its default value: for example,
 * `ce.declare('f', { lazy: true })` is a definition, not a shell, and a second
 * `ce.declare('f', …)` must not replace it.
 *
 * A flag has a default value, so a declaration that gives exactly the default
 * (`{ lazy: false }`, the default complexity) cannot be told from one that
 * gives none. Such a declaration is replaceable.
 */
export function isReplaceableOperatorShell(
  def: BoxedOperatorDefinition
): boolean {
  return (
    def.inferredSignature &&
    def.complexity === DEFAULT_COMPLEXITY &&
    def.type === undefined &&
    def.sgn === undefined &&
    // The definition class stores the `even` handler of the declaration,
    // but the `BoxedOperatorDefinition` interface does not list it.
    (def as { even?: unknown }).even === undefined &&
    def.canonical === undefined &&
    def.evaluate === undefined &&
    def.evaluateAsync === undefined &&
    def.evaluateMod === undefined &&
    def.evalDimension === undefined &&
    def.derivative === undefined &&
    def.compile === undefined &&
    def.eq === undefined &&
    def.neq === undefined &&
    def.collection === undefined &&
    def.canEnumerate === undefined &&
    def.elementCount === undefined &&
    def.inferOperandTypes === undefined &&
    def.definedWhen === undefined &&
    def.requires === undefined &&
    def.commutativeOrder === undefined &&
    def.operands === undefined &&
    isDefaultOperatorFlags(def)
  );
}

/**
 * True when each flag and each documentation field of an operator definition
 * has the value that `_BoxedOperatorDefinition` gives it when the declaration
 * does not state it.
 */
function isDefaultOperatorFlags(def: BoxedOperatorDefinition): boolean {
  // Some fields that the definition class stores are not listed by the
  // `BoxedOperatorDefinition` interface.
  const d = def as BoxedOperatorDefinition & {
    keywords?: unknown;
    examples?: unknown;
    parameters?: unknown;
    url?: unknown;
    broadcastExemptions?: ReadonlyArray<unknown>;
    missingStrip?: unknown;
    frameProtocol?: unknown;
    invokes?: unknown;
    keeps?: unknown;
    discharges?: unknown;
    holdClass?: unknown;
    readsRandomFrame?: unknown;
    inspectsErrors?: unknown;
    selectsOperands?: unknown;
    evaluatesOperands?: unknown;
    namedArgumentsRequired?: unknown;
    commutativeMatch?: unknown;
  };
  return (
    // Documentation fields
    d.description === undefined &&
    d.keywords === undefined &&
    d.examples === undefined &&
    d.parameters === undefined &&
    d.url === undefined &&
    d.wikidata === undefined &&
    // Evaluation and binding flags
    !d.lazy &&
    !d.scoped &&
    d.bindingSites === undefined &&
    !d.inspectsErrors &&
    !d.selectsOperands &&
    !d.evaluatesOperands &&
    !d.namedArgumentsRequired &&
    // Broadcast and threading flags
    !d._mapsEveryOperand &&
    (d.broadcastExemptions === undefined ||
      d.broadcastExemptions.length === 0) &&
    d.threadsConditionals === false &&
    // Error-model flags
    d.missingBehavior === undefined &&
    (d.missingStrip === undefined || d.missingStrip === 'all') &&
    d.nanBehavior === undefined &&
    d.partiality === undefined &&
    // Algebraic flags. `commutativeMatch` defaults to `commutative`, so it is
    // false when neither flag is set.
    !d.associative &&
    !d.commutative &&
    !d.commutativeMatch &&
    !d.idempotent &&
    !d.involution &&
    // Effect flags. `pure: false` sets the effect set to `'any'` without
    // setting `effectsDeclared`, so the effect set is also checked.
    !d.effectsDeclared &&
    d.effects === undefined &&
    d.frameProtocol === undefined &&
    (d.invokes === undefined || d.invokes === true) &&
    (d.keeps === undefined || d.keeps === true) &&
    d.discharges === undefined &&
    (d.holdClass === undefined || d.holdClass === 'evaluate') &&
    !d.readsRandomFrame
  );
}

/**
 * The marker on the operator definition of a protocol DISPATCHER (the one
 * definition that a member name of a protocol has), and the marker that
 * holds its library twin: the standard library operator that a bare call
 * falls back to. `engine-protocols.ts` stamps both after the install. They
 * are here, in a leaf module, for the modules that `engine-protocols.ts`
 * imports and that read them.
 */
export const PROTOCOL_DISPATCHER_MARK = '_protocolDispatcher';
export const PROTOCOL_LIBRARY_TWIN_MARK = '_protocolLibraryTwin';

/** The declared member and its library twin for a protocol dispatcher.
 * An import can bind the same definition under another name. Only the
 * call uses the alias. Implementations are keyed by the declared name. */
export function protocolDispatcherMarks(def: BoxedOperatorDefinition): {
  member: string | undefined;
  twin: string | undefined;
} {
  const marks = def as unknown as {
    name: string;
    [PROTOCOL_DISPATCHER_MARK]?: true;
    [PROTOCOL_LIBRARY_TWIN_MARK]?: string;
  };
  return {
    member: marks[PROTOCOL_DISPATCHER_MARK] === true ? marks.name : undefined,
    twin: marks[PROTOCOL_LIBRARY_TWIN_MARK],
  };
}

/**
 * The names of the built-in function members of a value (today those of a
 * colour, `COLOR_MEMBERS` of `library/colors.ts`; a test compares the two).
 * A member call of such a name whose bare name is a protocol dispatcher
 * keeps the head `MemberCall` until its receiver has a value
 * (`canonicalMemberCall()` of `library/collections.ts`). They are here, in a
 * leaf module, for the effects analyses, which cannot import the library.
 */
export const BUILT_IN_FUNCTION_MEMBERS: ReadonlySet<string> = new Set([
  'matches',
  'update',
]);

/**
 * Whether `def` is the definition that a member call of the name `member`
 * that waits for the value of its receiver would call for a value that is
 * not a colour: the dispatcher of a protocol function member whose name is
 * also a built-in function member.
 */
export function waitingMemberDispatcher(
  member: string,
  def: BoxedOperatorDefinition | undefined
): boolean {
  return (
    def !== undefined &&
    BUILT_IN_FUNCTION_MEMBERS.has(member) &&
    protocolDispatcherMarks(def).member !== undefined
  );
}

/**
 * Whether `def` is a function of the host: a definition that the host gave
 * (`ce.declare()`, a library of the host) with an `evaluate` function, that
 * is not of the standard library, not lazy, and not a function literal, a
 * definition with clauses or the dispatcher of a protocol method (those are
 * the program's own functions). The compiler calls such a function through
 * the engine (`hostCall()` of `compilation/ir/lower.ts`), and the
 * interpreter lists each argument of it that is a finite lazy indexed
 * collection (`listedHostArguments()` of `listed-element.ts`), so that both
 * pass the same value.
 *
 * With `orAsync`, a definition with an `evaluateAsync` function and no
 * `evaluate` function is one too: the asynchronous route of the
 * interpreter lists the arguments of such a function as well (compiled
 * code cannot call it).
 */
export function isHostFunctionDefinition(
  def: BoxedOperatorDefinition | undefined,
  orAsync = false
): boolean {
  const d = def as
    | {
        evaluate?: unknown;
        evaluateAsync?: unknown;
        lazy?: boolean;
        _standardLibrary?: boolean;
        _isLambda?: boolean;
        _isMultiClause?: boolean;
        [PROTOCOL_DISPATCHER_MARK]?: unknown;
      }
    | undefined;
  return (
    d !== undefined &&
    (typeof d.evaluate === 'function' ||
      (orAsync && typeof d.evaluateAsync === 'function')) &&
    d.lazy !== true &&
    d._standardLibrary !== true &&
    d._isLambda !== true &&
    d._isMultiClause !== true &&
    d[PROTOCOL_DISPATCHER_MARK] === undefined
  );
}

/**
 * Whether `def` is a function of the program: a function made from a
 * function literal (an Epsil `function f(x) { … }`, `_isLambda`) or a
 * function of several clauses (`_isMultiClause`). The interpreter lists
 * each argument of such a function that is a finite lazy collection with
 * an effect (`listedHostArguments()` of `listed-element.ts`, CE-3190).
 */
export function isProgramFunctionDefinition(
  def: BoxedOperatorDefinition | undefined
): boolean {
  const d = def as
    | { lazy?: boolean; _isLambda?: boolean; _isMultiClause?: boolean }
    | undefined;
  return (
    d !== undefined &&
    d.lazy !== true &&
    (d._isLambda === true || d._isMultiClause === true)
  );
}

/**
 * The nominal type that the operator definition `def` constructs, when `def`
 * is a user constructor function (a function that has the name of a nominal
 * type, installed by `installConstructorFunction()` in
 * `type-constructors.ts`); else `undefined`. That function stores the type
 * on the definition, and this guard reads it here so that argument
 * validation need not import `type-constructors.ts`.
 */
export function constructorFunctionType(
  def: BoxedOperatorDefinition | undefined
): TypeReference | undefined {
  const d = def as
    | {
        _mintedTypeConstructor?: string;
        _constructorFunction?: { type: TypeReference };
      }
    | undefined;
  if (d?._mintedTypeConstructor !== 'constructor') return undefined;
  return d._constructorFunction?.type;
}

/**
 * Whether the operator definition `def` is the constructor that a type
 * declaration minted for a nominal type and that has no `evaluate` handler
 * (`mintTypeConstructor()` in `type-constructors.ts`). An application of
 * such a constructor is an inert tagged value: its evaluation evaluates the
 * operands and builds the same application again. The constructor of an
 * object type is minted with an `evaluate` handler, which builds an object,
 * and a user constructor function has a marker of its own.
 */
export function isInertTagConstructor(
  def: BoxedOperatorDefinition | undefined
): boolean {
  const d = def as { _mintedTypeConstructor?: string } | undefined;
  return (
    d?._mintedTypeConstructor === 'nominal' &&
    def!.evaluate === undefined &&
    def!.evaluateAsync === undefined
  );
}

/**
 * Whether an application of the operator definition `def` can be a tagged
 * value of a nominal type: `def` is the constructor that the type declaration
 * minted (`isInertTagConstructor()`), or a user constructor function. The
 * operands of a tagged value are the parts of a value, as those of a `Tuple`
 * literal are.
 */
export function isTagConstructor(
  def: BoxedOperatorDefinition | undefined
): boolean {
  return (
    isInertTagConstructor(def) || constructorFunctionType(def) !== undefined
  );
}

/** The function literal of each clause of `opDef`, the definition of a function
 * with `hold` parameters or with several clauses (`multi-clause.ts`, which this
 * module cannot import). Empty for another definition. */
export function clauseLiterals(opDef: object): ReadonlyArray<Expression> {
  const { _multiClauseFunction: state } = opDef as {
    _multiClauseFunction?: {
      clauses?: ReadonlyArray<{ literal: Expression }>;
    };
  };
  return (state?.clauses ?? []).map((clause) => clause.literal);
}

/**
 * The function literal of the user constructor function that the operator
 * definition `def` holds (see `constructorFunctionType()`); else
 * `undefined`. Such a definition has no `lambda`: its `evaluate` handler
 * applies the literal, so a walk that follows the body of each function a
 * call can run (the dependency snapshot of a memo) reads the literal here.
 */
export function constructorFunctionLiteral(
  def: BoxedOperatorDefinition | undefined
): Expression | undefined {
  const d = def as
    | {
        _mintedTypeConstructor?: string;
        _constructorFunction?: { literal: Expression };
      }
    | undefined;
  if (d?._mintedTypeConstructor !== 'constructor') return undefined;
  return d._constructorFunction?.literal;
}
