import type { Type } from '../../common/type/types.js';
import { resolveTypeReference } from '../../common/type/subtype.js';
import type {
  BoxedValueDefinition,
  Expression,
  ExpressionInput,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';
import { lookup, lookupApplicable } from '../function-utils.js';
import { isOperatorDef, isValueDef } from './utils.js';
import { isFunction, isSymbol } from './type-guards.js';
import { _BoxedExpression } from './abstract-boxed-expression.js';
import {
  heldValueType,
  qualifiedFieldParts,
  sameParameterList,
  unionCalleeSignature,
} from './named-arguments.js';
import { constantFieldValue } from './constant-field.js';

/**
 * A call through a field of a record or a dictionary: `bob.S(3, factor: 5)`
 * in Epsil, which canonicalizes to `Apply(Field(bob, "S"), 3, factor: 5)`,
 * and the same `Apply(Field(…), …)` written directly on the `ce.box()` or
 * `ce.function()` routes.
 *
 * `Apply` is normally excluded from named-argument matching: its first
 * operand IS the callee, and a callee that is an arbitrary expression has no
 * parameter names that can be known while the call is made canonical. For a
 * `Field` callee two facts can make them known, and this function finds them:
 *
 * 1. **The receiver is a constant.** When the receiver is a symbol declared
 *    with `isConstant: true` whose value is a dictionary (a record value is a
 *    dictionary too), the field's value can never change, so reading it here
 *    is safe. (The rule that a canonical fold reads number literals only
 *    exists because a reassignment would make a folded result out of date. A
 *    constant cannot be reassigned.) Two field values are resolved:
 *    - a symbol that names an operator: the result is `kind: 'operator'`, and
 *      the caller replaces the whole call with the direct call
 *      `bob_S(3, factor: 5)`, BEFORE any argument is made canonical. The call
 *      then gets everything a direct call gets: named arguments, `lazy`
 *      (held arguments), the static argument checks, its result type and
 *      compilation.
 *    - a `Function` literal, in a call with a named argument: the result is
 *      `kind: 'literal'`, and the caller replaces the callee with the
 *      literal. The names are then matched by the inline-literal rule, as for
 *      `((x) => x + 1)(x: 5)`. A call without names keeps its `Field`
 *      callee: a literal cannot be `lazy`, so the replacement gives nothing.
 * 2. **The receiver's type is a record whose field has a signature.** When
 *    the call has a named argument and the receiver symbol's type is
 *    `record{S: (x: number, factor: number?) -> number}`, the names are
 *    matched against that signature (`kind: 'signature'`). The call stays
 *    `Apply(Field(bob, "S"), …)` with the arguments in declaration order. The
 *    receiver may hold another value later: a DECLARED type is a contract
 *    that every value assigned to it satisfies, so the match never depends on
 *    the value held now. An INFERRED type is not a contract: it describes the
 *    value held now, and an assignment can replace it with a record whose
 *    field has other parameter names (`S(y, x)` in place of `S(x, y)`). The
 *    result then gives the receiver's definition (`receiver`), and the caller
 *    keeps the names as written, so that the call is matched again after
 *    such an assignment, as a named call through a variable with an inferred
 *    type is (`BoxedFunction._reboxedForCallee()`). The inferred type is
 *    also not widened to the names of a later value: subtyping ignores the
 *    names of the parameters, so after `{S: sub}` with `(x, y)` and then
 *    `{S: rev}` with `(y, x)`, the type keeps `(x, y)`. The names of an
 *    inferred type are therefore matched only when the field of the value
 *    held now has the same parameter list. A signature TYPE has no
 *    `lazy` flag, so on this route the arguments are always evaluated.
 *
 * Anything else returns `undefined`, and the call is made canonical as
 * before: a named argument then reports `argument-names-unavailable`. This
 * includes a receiver that is not constant and whose type does not give the
 * field's parameter names (a `dictionary<function>`, or a field whose type is
 * a union of signatures with different parameter lists, `(x, y)` and
 * `(y, x)`), and a `Field` whose receiver is not a symbol.
 *
 * Design decision of 2026-10-01 (GitHub issue #390); the rule text is in
 * `docs/TYPE_SYSTEM_ROADMAP.md`, Appendix C, sub-ruling R4.
 */
export type FieldCallee =
  | { kind: 'operator'; name: string }
  | { kind: 'literal'; literal: Expression }
  | { kind: 'signature'; signature: Type; receiver?: BoxedValueDefinition };

export function resolveFieldCallee(
  ce: ComputeEngine,
  callee: ExpressionInput | undefined,
  scope: Scope,
  named: boolean
): FieldCallee | undefined {
  const parts = qualifiedFieldParts(callee);
  if (parts === undefined) return undefined;
  const receiver = receiverDefinition(ce, parts.receiver, parts.base, scope);
  if (receiver === undefined) return undefined;

  const stored = constantFieldValue(receiver, parts.member);
  if (stored !== undefined) {
    // A literal is put in place of the callee only so that the names can be
    // matched against its parameters. A literal cannot be `lazy`, so a call
    // without names gains nothing, and keeps its `Field` callee.
    if (named && isFunction(stored, 'Function'))
      return { kind: 'literal', literal: stored };
    if (isSymbol(stored)) {
      // The direct call is boxed by NAME, so the name must denote, here, the
      // operator the stored symbol denotes. Two bindings would make the
      // direct call reach something else, and the rewrite is then not made:
      // a local binding of the same name (a function parameter called
      // `bob_S`, or an operator `g` declared in an inner scope), when the
      // stored symbol is bound to a VALUE (a global `g` that holds a
      // function), or to another operator.
      const def = lookupApplicable(stored.symbol, scope, ce);
      if (
        def !== undefined &&
        isOperatorDef(def) &&
        stored.valueDefinition === undefined &&
        (stored.operatorDefinition === undefined ||
          stored.operatorDefinition === def.operator)
      )
        return { kind: 'operator', name: stored.symbol };
    }
  }

  // Without a named argument there is nothing to match: the call is made
  // canonical as before.
  if (!named) return undefined;
  const signature = recordFieldSignature(
    receiver.type.type,
    parts.member,
    receiver.inferredType ? { held: heldValueType(receiver) } : undefined
  );
  if (signature === undefined) return undefined;
  // A constant cannot be given another value, so its inferred type cannot
  // change either.
  return receiver.inferredType && !receiver.isConstant
    ? { kind: 'signature', signature, receiver }
    : { kind: 'signature', signature };
}

/** The value definition of the receiver symbol `name` of the `Field` callee.
 *
 * A receiver operand that is an already-boxed symbol bound to a CONSTANT
 * gives that binding, whether the `Field` itself is boxed or is raw MathJSON
 * that holds the boxed symbol (`['Field', bob, "'S'"]`): when the call is
 * evaluated, a symbol bound to a constant reads that binding, even in a scope
 * that declares the same name again. Otherwise the name is looked up in
 * `scope`: a symbol bound to a variable, or to a binding with no value, reads
 * the innermost binding of its name when it is evaluated (the ruling of
 * 2026-08-22 on shadowing declarations, `docs/SCOPING-MODEL.md`), and the
 * names of the call must be matched against the function that it reaches. A
 * name that is a parameter of the construct being made canonical
 * (`(bob) => bob.S(…)`) may not be declared yet, and the walk up the scope
 * chain would then find an outer `bob` of the same name: its own binding is
 * used when it has one, and else no definition is returned. */
function receiverDefinition(
  ce: ComputeEngine,
  receiver: ExpressionInput,
  name: string,
  scope: Scope
): BoxedValueDefinition | undefined {
  if (
    receiver instanceof _BoxedExpression &&
    isSymbol(receiver) &&
    receiver.valueDefinition?.isConstant === true
  )
    return receiver.valueDefinition;
  const def = ce._isShadowedParameter(name)
    ? ce._shadowedParameterDef(name)
    : lookup(name, scope);
  return def !== undefined && isValueDef(def) ? def.value : undefined;
}

/** The type of the field `member` of the record type `t`, with a type alias
 * or a nominal reference followed to its body, or `undefined` when `t` is
 * not a record type or has no such field. */
function recordFieldType(
  t: Type | undefined,
  member: string
): Type | undefined {
  const record = t === undefined ? undefined : resolveTypeReference(t);
  if (record === undefined || typeof record === 'string') return undefined;
  if (record.kind !== 'record') return undefined;
  const field = record.elements[member];
  return field === undefined ? undefined : resolveTypeReference(field);
}

/** The type of the field `member` that a record type declares, when it is a
 * function signature or an overload set (an intersection of signatures), or
 * `undefined`. A field whose type is a union of signatures that all have the
 * same parameter list gives one of them (`unionCalleeSignature()`,
 * named-arguments.ts). A type alias or a nominal reference is followed to its
 * body. A dictionary type, any other union, or a field that is not a function
 * gives no parameter names.
 *
 * `inferred` is given when the type of the receiver was inferred: `held` is
 * the type of the value that the receiver holds now. A union then gives
 * names only when the field of that value has the same parameter list. */
function recordFieldSignature(
  t: Type,
  member: string,
  inferred?: { held: Type | undefined }
): Type | undefined {
  const fieldType = recordFieldType(t, member);
  if (fieldType === undefined || typeof fieldType === 'string')
    return undefined;
  // A union of signatures that all have the same parameter list: a field
  // whose inferred type was widened by the assignment of a record with a
  // function of another result type, or a field declared with such a type.
  if (fieldType.kind === 'union') {
    if (inferred === undefined) return unionCalleeSignature(fieldType);
    const held = recordFieldType(inferred.held, member);
    return held === undefined
      ? undefined
      : unionCalleeSignature(fieldType, held);
  }
  if (fieldType.kind !== 'signature' && fieldType.kind !== 'intersection')
    return undefined;
  // A signature that names none of its parameters (the type inferred for an
  // unannotated function, `(unknown, unknown) -> number`) gives no names to
  // match: the call reports `argument-names-unavailable`, as it did before,
  // rather than `argument-name-unknown` for every name written.
  // An arm of an overload set can itself be a type alias: resolve it, so
  // that the names of its body are seen, here and by the caller.
  const arms =
    fieldType.kind === 'signature'
      ? [fieldType]
      : fieldType.types.map((arm) => resolveTypeReference(arm) ?? arm);
  const named = arms.some(
    (arm) =>
      typeof arm === 'object' &&
      arm.kind === 'signature' &&
      [...(arm.args ?? []), ...(arm.optArgs ?? [])].some(
        (a) => a.name !== undefined
      )
  );
  if (!named) return undefined;
  // An inferred type keeps the names of the first function assigned when a
  // later assignment gives a function of a subtype with the names in another
  // order (subtyping ignores the names of the parameters). The names of the
  // type are then used only when the field of the value held now has the
  // same parameter list. With no value held, the names are not used, as for
  // a union.
  if (
    inferred !== undefined &&
    !heldFieldAgrees(arms, recordFieldType(inferred.held, member))
  )
    return undefined;
  return fieldType.kind === 'intersection'
    ? { ...fieldType, types: arms }
    : fieldType;
}

/** True when `held`, the type of the field of the value held now, has the
 * parameter list of `arms`, the signature or the arms of the overload set of
 * the inferred type of the field, in the same order: a signature, or a union
 * of signatures that all have that parameter list, for one arm; an overload
 * set with as many arms, each with the parameter list of the arm at its
 * position, for an overload set. */
function heldFieldAgrees(arms: Type[], held: Type | undefined): boolean {
  if (held === undefined || typeof held === 'string') return false;
  const heldArms =
    held.kind === 'intersection'
      ? held.types.map((arm) => resolveTypeReference(arm) ?? arm)
      : [held.kind === 'union' ? unionCalleeSignature(held) : held];
  if (heldArms.length !== arms.length) return false;
  return arms.every((arm, i) => {
    const heldArm = heldArms[i];
    return (
      typeof arm === 'object' &&
      arm.kind === 'signature' &&
      typeof heldArm === 'object' &&
      heldArm.kind === 'signature' &&
      sameParameterList(arm, heldArm)
    );
  });
}
