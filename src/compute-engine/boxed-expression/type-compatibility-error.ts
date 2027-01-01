import type { BoxedType } from '../../common/type/boxed-type.js';
import { typeToString } from '../../common/type/serialize.js';
import type { Type } from '../../common/type/types.js';

import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';
import {
  isDictionary,
  isExpression,
  isFunction,
} from './type-guards.js';
import { errorValue } from './error-value.js';

/**
 * Raised when a value cannot be installed under a symbol's DECLARED type:
 * either the value's type does not fit the declaration (per-axis, see
 * `matchesDeclaredTypeAxes`), or the symbol is a minted type constructor,
 * which no value may clobber (nominal-types design, D5).
 *
 * The `ce.assign` / `ce.declare` HOST routes let this throw, matching every
 * other registration-time conflict. The `Assign` / `Declare` OPERATOR routes
 * turn it into an `incompatible-type` error VALUE — the errors-are-values
 * posture programs rely on — through {@link typeCompatibilityErrorValue}. This
 * is the same throw/value split the effect-contract check makes with
 * `EffectContractError` (`effects-inference.ts`).
 */
export class TypeCompatibilityError extends Error {
  /** Identifies the class by STRING, not `instanceof`: a plugin bundle
   * re-bundles the engine, so a cross-bundle `instanceof` check fails (see the
   * cross-bundle identity hazard in ARCHITECTURE.md). */
  readonly name = 'TypeCompatibilityError';

  constructor(
    readonly symbol: string,
    /** The type the symbol is declared with — for a minted constructor, the
     * constructor's own signature. */
    readonly declaredType: BoxedType,
    /** The type of the offending value, when one was boxed. */
    readonly valueType: BoxedType | undefined,
    /** `'constructor'` for the minted-constructor guard, `'value'` for a
     * declared-type mismatch, `'generic-overload-literal'` for G11. */
    readonly kind: 'value' | 'constructor' | 'generic-overload-literal',
    message: string,
    /** An actionable near-miss explanation ({@link unboundSignatureHint}),
     * carried so the `Assign`/`Declare` error-value route can repeat it. */
    readonly hint?: string,
    /** The first error in the body of a function literal value whose body
     * holds an error, with its breadcrumb. The `DefineFunction` operator
     * route answers with it: the body is the problem, not the type of the
     * literal. */
    readonly bodyError?: Expression
  ) {
    super(message);
  }
}

/**
 * Raised when a definition that read a name before the name was a function is
 * rebuilt when the name becomes a function, and the rebuilt body is invalid.
 * With `g(t) := 2a(t)` defined first, `a(t)` is read as a product; the
 * definition `a(x, y) := x + y` rebuilds the body of `g`, where `a(t)` is now
 * a partial application (a function), so `2a(t)` is a type error. The
 * dependent keeps its previous definition (`repairWave`, `provisional-repair.ts`).
 *
 * The host routes (`ce.assign`, `ce.declare`) let this throw. The
 * `DefineFunction` and `Assign` operator routes answer with `errorValue`, the
 * first error of the rebuilt body, so a program gets the same error value in
 * either order of the two definitions: when `a` is defined first, the
 * definition of `g` evaluates to that error.
 */
export class DependentRebuildError extends Error {
  /** Identifies the class by STRING, not `instanceof` (see
   * {@link TypeCompatibilityError}). */
  readonly name = 'DependentRebuildError';

  constructor(
    /** The first error of the rebuilt body, with its breadcrumb. */
    readonly errorValue: Expression,
    message: string
  ) {
    super(message);
  }
}

/** True when `e` is a {@link DependentRebuildError}, checked by name so the
 * test survives a host/plugin bundle boundary. */
export function isDependentRebuildError(
  e: unknown
): e is DependentRebuildError {
  return (
    e instanceof Error &&
    (e as Error).name === 'DependentRebuildError' &&
    'errorValue' in e
  );
}

/** True when `e` is a {@link TypeCompatibilityError}, checked by name so the
 * test survives a host/plugin bundle boundary. */
export function isTypeCompatibilityError(
  e: unknown
): e is TypeCompatibilityError {
  return (
    e instanceof Error &&
    (e as Error).name === 'TypeCompatibilityError' &&
    'declaredType' in e
  );
}

/**
 * The near-miss behind most declared-FUNCTION-type mismatches: the declared
 * type is a signature but the value is not a function — typically
 * `f : (number) -> number = x^2 + 1`, where the author read the annotation as
 * if it bound `x`. A signature's parameters bind only when they are NAMED
 * (the Epsil "lambda lift" — see
 * `docs/LANGUAGE-MODEL.md`), so with an unnamed
 * annotation the initializer stays an ordinary expression: `x^2 + 1` is a
 * *number* in the unknown `x`, not a function of `x`. The mistake is
 * invisible to readers, who mentally auto-insert the missing name — the
 * message must spell out the contrast.
 *
 * Returns an actionable explanation — naming the exact rewrite when the
 * value's unknowns line up one-to-one with the signature's unnamed
 * parameters — or `undefined` when the mismatch is not this shape (the value
 * is a function, or the declared type is not a plain signature).
 */
export function unboundSignatureHint(
  value: {
    toString(): string;
    type: BoxedType;
    unknowns?: ReadonlyArray<string>;
  },
  declaredType: BoxedType
): string | undefined {
  const declared = declaredType.type;
  if (typeof declared === 'string' || declared.kind !== 'signature')
    return undefined;
  // A function-valued mismatch (wrong arity, wrong parameter types) is a
  // different problem with its own, better messages. A function literal is
  // a function, also when its body holds an error under an `If`, which types
  // it `unknown`: the error inside it is the problem to report.
  if (isExpression(value) && isFunction(value, 'Function')) return undefined;
  const actual = value.type.type;
  if (actual === 'function') return undefined;
  // An invalid value (for example a lambda whose body holds an `Error`) has
  // the type `error`. It may well be a function, so the "not a function" hint
  // would be wrong; the error inside the value is the problem to report.
  if (actual === 'error') return undefined;
  if (typeof actual !== 'string' && actual.kind === 'signature')
    return undefined;

  const args = declared.args ?? [];
  const allUnnamed = args.length > 0 && args.every((a) => a.name === undefined);
  const unknowns = value.unknowns ?? [];
  const valueText = value.toString();
  const short = valueText.length <= 40 ? valueText : '…';

  const inUnknowns =
    unknowns.length === 0
      ? ''
      : unknowns.length === 1
        ? ` — an expression in the unknown \`${unknowns[0]}\`, not a function of \`${unknowns[0]}\``
        : ` — an expression in the unknowns ${unknowns.map((u) => `\`${u}\``).join(', ')}, not a function of them`;
  const lead = `The declared type is a function signature, but the initializer is not a function: a signature's parameters bind only when they are named, so nothing in \`${declaredType}\` binds and \`${short}\` is an ordinary value${inUnknowns}`;

  // The exact rewrite, when the unknowns pair off with the unnamed
  // parameters (positionally — a guess beyond one parameter, but the
  // mechanism it demonstrates is what matters).
  if (
    allUnnamed &&
    declared.optArgs === undefined &&
    declared.variadicArg === undefined &&
    declared.typeParams === undefined &&
    unknowns.length === args.length
  ) {
    const named = `(${args.map((a, i) => `${unknowns[i]}: ${typeToString(a.type)}`).join(', ')}) -> ${typeToString(declared.result)}`;
    return `${lead}. Name the parameters — \`${named}\` — to bind them and make the initializer the function's body, or provide a function literal: \`(${unknowns.join(', ')}) => ${short}\``;
  }
  if (allUnnamed)
    return `${lead}. Name the signature's parameters to bind them and make the initializer the function's body, or provide a function literal (\`(x) => …\`)`;
  return `${lead}. Provide a function literal (\`(x) => …\`) or a function-valued expression`;
}

/** The check of the successful parts of a value, installed after the
 * validator and function application have both been initialized. */
type SuccessfulPartCheck = (value: Expression, type: Type) => boolean;
type PartialValueCheck = (
  value: Expression,
  type: Type,
  settled?: boolean,
  checkSuccessful?: SuccessfulPartCheck
) => boolean;
let checkParts: PartialValueCheck | undefined;
export function _setPartialValueCheck(check: PartialValueCheck): void {
  checkParts = check;
}

/** The admission of an error or a container with failed parts. Other
 * expressions take the ordinary check for the position where they are used. */
export function partialValueFits(
  value: Expression,
  type: Type,
  settled = false,
  checkSuccessful?: SuccessfulPartCheck
): boolean | undefined {
  if (value.isValid) return undefined;
  if (isFunction(value, 'Error')) return true;
  if (
    isDictionary(value) ||
    isFunction(value, 'List') ||
    isFunction(value, 'Set') ||
    isFunction(value, 'Tuple')
  )
    return checkParts?.(value, type, settled, checkSuccessful);
  return undefined;
}

/** The error of a store whose successful value contradicts its declaration. */
export function declaredTypeError(
  symbol: string,
  value: {
    toString(): string;
    type: BoxedType;
    unknowns?: ReadonlyArray<string>;
  },
  declaredType: BoxedType
): TypeCompatibilityError {
  const hint = unboundSignatureHint(value, declaredType);
  return new TypeCompatibilityError(
    symbol,
    declaredType,
    value.type,
    'value',
    [
      `Symbol \`${symbol}\``,
      `The value \`${value.toString()}\` of type \`${value.type}\` is not compatible with the type \`${declaredType}\``,
      ...(hint !== undefined ? [hint] : []),
    ].join('\n|   '),
    hint,
    isExpression(value) && isFunction(value, 'Function')
      ? (errorValue(value) ?? value.errors[0])
      : undefined
  );
}

/**
 * G11 (§2.4 of
 * `docs/TYPE-SYSTEM.md`) — the
 * single-arm restriction.
 *
 * A function literal may implement a polymorphic declared type only when that
 * type is a SINGLE-ARM signature. An intersection (an overload set) with a
 * polymorphic arm has no single erased body that could satisfy every arm's
 * clause, bounds and result, so generic overload arms stay evaluate-handler
 * territory in this milestone.
 *
 * This constant supersedes the retired v1 `GENERIC_FUNCTION_LITERAL_MESSAGE`
 * (D7), whose whole-feature rejection the generic-literal install path
 * replaced.
 */
export const GENERIC_OVERLOAD_LITERAL_MESSAGE =
  'A generic OVERLOAD SET cannot take a function-literal body; supply an `evaluate` handler, or declare a single generic signature';

/**
 * The rule a rejected generic spelling on a function LITERAL states
 * (`docs/TYPE-SYSTEM.md`).
 *
 * A type variable enters a literal ONLY through a whole-signature `where`
 * clause (G6) — never through a per-parameter annotation, which would be a
 * rank-2 spelling.
 */
export const TYPE_VARIABLE_INTRODUCTION_MESSAGE =
  'Type variables are introduced by a whole-signature `where` clause on the function literal (or by the `function f<T>(…)` form), never by a per-parameter annotation';

/**
 * A whole-signature marker on a literal that is not well-formed (§2.3): the
 * marker is the literal's contract of record — quantified or ground — so its
 * shape is checked: a plain signature, with as many arguments as the literal
 * has fixed parameters, a variadic argument only for a rest parameter, and an
 * optional argument only where the literal's parameter is `Optional` with
 * the same default value. (A
 * return type that merely HAPPENS to be an arrow is spelled GROUPED and is
 * not a marker at all.)
 */
export const INVALID_SIGNATURE_MARKER_MESSAGE =
  'A function-literal signature marker must be a plain signature with one argument per fixed literal parameter, a variadic argument only for a rest parameter, and an optional argument only for a parameter with the same default value';

/**
 * §2.4 rule 4, on the E2 route — a GROUND parameter annotation sitting at a
 * QUANTIFIED marker position that does not COVER the variable's bound.
 *
 * Erasure drops such an annotation in favour of the marker, so the coverage
 * question has to be answered before it is dropped: by the time the
 * declaration boundary (`acceptsGenericFunctionLiteral`) reads the literal's
 * parameters, the contradicting annotation is gone. `(x: integer)` at a
 * `where T: number` position must not silently become "accepts every
 * number".
 */
export const GENERIC_ANNOTATION_COVERAGE_MESSAGE =
  'A parameter annotation at a quantified position must accept every admitted instantiation: the type variable’s bound must be a subtype of the annotation';

/**
 * G5 (§2.5) — currying a generic function literal is not supported.
 *
 * A variable consumed by the supplied prefix cannot be recovered in the
 * residual arrow: `(T, U) -> U where T, U` curried at one argument leaves a
 * clause whose `T` occurs nowhere, which is unsolvable. Partial INSTANTIATION
 * (solve the prefix, substitute, prune the clause) is the principled lift.
 */
export const GENERIC_PARTIAL_APPLICATION_MESSAGE =
  'Partial application of a generic function is not supported: supply every argument';

/** G11 — a function-literal body assigned to a symbol declared at a
 * polymorphic OVERLOAD SET. */
export function genericOverloadLiteralError(
  symbol: string,
  valueType: BoxedType | undefined,
  declaredType: BoxedType
): TypeCompatibilityError {
  return new TypeCompatibilityError(
    symbol,
    declaredType,
    valueType,
    'generic-overload-literal',
    [
      `Symbol \`${symbol}\``,
      `The declared type \`${declaredType}\` is a generic overload set. ${GENERIC_OVERLOAD_LITERAL_MESSAGE}`,
    ].join('\n|   ')
  );
}

/** The minted-constructor guard (D5). */
export function constructorAssignmentError(
  symbol: string,
  declaredType: BoxedType
): TypeCompatibilityError {
  return new TypeCompatibilityError(
    symbol,
    declaredType,
    undefined,
    'constructor',
    `Cannot assign a value to the constructor of type \`${symbol}\``
  );
}

const DECLARATION_TYPE_ERRORS = new WeakMap<Expression, Expression>();

/** Whether this value is a refusal by the Declare initialization owner. */
export function isDeclarationTypeErrorValue(
  value: Expression,
  target: Expression
): boolean {
  return (
    isFunction(value, 'Error') &&
    DECLARATION_TYPE_ERRORS.get(value.op1) === target
  );
}

/**
 * The `incompatible-type` error VALUE a rejected declared type yields on the
 * `Assign` / `Declare` operator routes — the same shape and channel as the
 * call-boundary type check (`createTypeErrorExpression`), so Epsil's
 * diagnostic machinery classifies it as `incompatible-type` rather than an
 * opaque message string.
 */
export function typeCompatibilityErrorValue(
  ce: ComputeEngine,
  e: TypeCompatibilityError,
  declarationTarget?: Expression
): Expression {
  // G11 keeps the `incompatible-type` code and its three-part payload
  // (Epsil's diagnostic machinery keys on both), but carries the DEDICATED
  // sentence in the `where` slot so the message is the same on every route —
  // a host throw and an `Assign`/`Declare` error value read alike.
  const where =
    e.kind === 'generic-overload-literal'
      ? `${e.symbol}: ${GENERIC_OVERLOAD_LITERAL_MESSAGE}`
      : e.hint !== undefined
        ? `${e.symbol}: ${e.hint}`
        : e.symbol;
  const result = ce.typeError(e.declaredType.type, e.valueType, where);
  if (declarationTarget !== undefined && isFunction(result, 'Error'))
    DECLARATION_TYPE_ERRORS.set(result.op1, declarationTarget);
  return result;
}

/**
 * The error value of an assignment or a declaration that refused `value` with
 * the error `e`: `value` itself when it is an `Error`, because the failure of
 * the value is the cause and its type `error` says nothing about it, and
 * otherwise the type mismatch (`typeCompatibilityErrorValue()`).
 *
 * A write to a constructor is refused for every value, so it keeps its own
 * error.
 */
export function refusedValueError(
  ce: ComputeEngine,
  e: TypeCompatibilityError,
  value: Expression | undefined,
  declarationTarget?: Expression
): Expression {
  if (e.kind !== 'constructor' && isFunction(value, 'Error')) return value;
  return typeCompatibilityErrorValue(ce, e, declarationTarget);
}
