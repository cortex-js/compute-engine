import type { Type } from '../../common/type/types.js';
import { freeTypeVariables } from '../../common/type/instantiate.js';
import { isSubtype } from '../../common/type/subtype.js';
import {
  collectionElementType,
  unfoldAliasOnDescent,
  type AliasDescent,
} from '../../common/type/utils.js';
import type { Expression, Scope } from '../global-types.js';
import { isFreeSymbol } from './canonical-utils.js';
import { isFunctionLiteralParameter } from './function-literal.js';
import {
  hasInferredType,
  isFreeName,
  isFunction,
  isSymbol,
} from './type-guards.js';

// A free symbol at a type that holds symbols (`symbol`, `list<symbol>`). The
// argument check (`validate.ts`), the selection of a clause (`overload.ts`)
// and the store into a declared variable (`effects-inference.ts`) read these
// rules, so that they agree.

/**
 * Whether `op` is a free symbol that another binding of the same name hides
 * from the current context: with `c` holding `[r, theta]`, the body of
 * `(r) ↦ c` reads a list of the outer `r`. `isFreeSymbol()` answers `false`
 * there, because the first binding of the name is the parameter. This walk
 * goes on to the scope that binds the definition of `op`, and refuses what
 * `isFreeSymbol()` refuses there: a parameter, a local of a block, the
 * variable of a binder or of a loop, and a name of the system scope.
 */
function isHiddenFreeSymbol(op: Expression): boolean {
  if (!isSymbol(op) || isFreeName(op) || op.symbol.startsWith('_'))
    return false;
  const def = op.valueDefinition;
  if (
    def === undefined ||
    def.value !== undefined ||
    def.isConstant ||
    def._blockLocal === true ||
    isFunctionLiteralParameter(def)
  )
    return false;
  const ce = op.engine;
  const system = ce.contextStack[0]?.lexicalScope;
  // The scope of a context can be absent, and the root scope's `parent` can
  // be `undefined` at run time, not `null`: the loop stops on either.
  for (
    let s: Scope | null | undefined = ce.context?.lexicalScope;
    s;
    s = s.parent
  ) {
    const b = s.bindings.get(op.symbol);
    if (typeof b === 'object' && 'value' in b && b.value === def)
      return s !== system && s.binderNames?.has(op.symbol) !== true;
  }
  return false;
}

/**
 * True when `op` is a free symbol (`isFreeSymbol()`) with no declared type:
 * its type is `unknown`, or was inferred from a use (`r^2` gives `r` the
 * type `number`). The inferred type describes the value that the symbol
 * stands for. The symbol has no value, so it evaluates to itself, and a
 * parameter that admits `symbol` can receive it.
 */
export function isUndeclaredFreeSymbol(op: Expression): boolean {
  return (
    isSymbol(op) &&
    (op.type.isUnknown || hasInferredType(op)) &&
    (isFreeSymbol(op) || isHiddenFreeSymbol(op))
  );
}

/** The arms of `t` after its aliases are unfolded: `t` itself when it is not
 * a union. An alias of a union gives its arms, so with
 * `type alias Names = list<symbol> | string`, the type `Names | boolean` has
 * three arms. An alias that is met again on its own path adds no arm. */
function armsOf(t: Type, seen: AliasDescent = undefined): ReadonlyArray<Type> {
  const unfolded = unfoldAliasOnDescent(t, seen);
  if (unfolded === undefined) return [];
  const r = unfolded.type;
  return typeof r !== 'string' && r.kind === 'union'
    ? r.types.flatMap((a) => armsOf(a, unfolded.seen))
    : [r];
}

/**
 * Whether `op` is a free symbol with no declared type
 * (`isUndeclaredFreeSymbol()`) and an arm of the type `t` is `symbol`. The
 * value is then the symbol itself, whatever type a use in arithmetic
 * inferred for it.
 */
export function freeSymbolAdmitted(op: Expression, t: Type): boolean {
  if (!isUndeclaredFreeSymbol(op) || freeTypeVariables(t).size > 0)
    return false;
  return armsOf(t).includes('symbol');
}

/**
 * Whether the value `value` is of the type `t` when each free symbol with no
 * declared type is read as a symbol: `value` is such a symbol, or a `List` of
 * rank 1 whose elements each are one or have a type that fits the element
 * type of a list or collection arm of `t`, with the length that the arm states.
 */
export function freeSymbolsFit(value: Expression, t: Type): boolean {
  if (!value.isValid) return false;
  if (freeSymbolAdmitted(value, t)) return true;
  if (!isFunction(value, 'List') || !value.ops.some(isUndeclaredFreeSymbol))
    return false;
  return armsOf(t).some((arm) => {
    if (
      typeof arm === 'string' ||
      (arm.kind !== 'list' &&
        arm.kind !== 'collection' &&
        arm.kind !== 'indexed_collection')
    )
      return false;
    const d = arm.kind === 'list' ? arm.dimensions : undefined;
    if (d && (d.length !== 1 || (d[0] >= 0 && d[0] !== value.nops)))
      return false;
    const element = collectionElementType(arm);
    return (
      element !== undefined &&
      value.ops.every(
        (el) =>
          freeSymbolAdmitted(el, element) || isSubtype(el.type.type, element)
      )
    );
  });
}
