/**
 * The type of a HELD operand: an operand that a `lazy` operator received
 * unbound, whose descriptor carries `unknown` where a bound operand would
 * carry a real type. The type handlers of the lazy operators (`Simplify`,
 * `HoldValues`, `Pipe`, `JacobianMatrix`, …) read the type of what they
 * hold through this module, and their canonical handlers bind the held
 * names that must not be read by name (`bindHeldName`, `bindHeldNames`).
 */

import type { Type } from '../../common/type/types.js';
import {
  collectionElementType,
  functionResult,
  widen,
} from '../../common/type/utils.js';
import type {
  IComputeEngine as ComputeEngine,
  Expression,
  OperandDescriptor,
  TypeHandlerContext,
} from '../global-types.js';
import {
  deriveApplicationOf,
  describeType,
  resolvesToSystemBinding,
} from '../boxed-expression/operand-descriptor.js';
import { isFunction, isSymbol } from '../boxed-expression/type-guards.js';
import { mayCarryDimensions } from '../collection-utils.js';

/**
 * The held operand `op` of a lazy operator bound in the scope of the
 * operator, when it is a name that resolves there to a definition that is
 * not the library's: a user function (`function nr(t) {…}` in Epsil, a
 * function declared by the host), a variable, a function parameter or a
 * block local. Otherwise `undefined`, and the operand stays held.
 *
 * The type handler reads the type in a scope that is not always the scope of
 * the operator, and a held name is looked up there
 * ({@link heldOperandType}). A parameter or a local that has the name of a
 * global or of a library operator is a different binding: with a global
 * `xs: list<string>`, `(xs) ↦ Simplify(xs) + 1` and `(xs) ↦ (xs |> Sort) +
 * 1` were typed from the global and reported an error, and `(Sqrt) ↦ (16 |>
 * Sqrt)` was typed as the library `Sqrt`. A bound name carries its own type,
 * and its descriptor says when a lookup by name selects another binding
 * (`lookupByName`), so the handlers do not read the other binding.
 *
 * A library name stays held, and so does a name that resolves to nothing
 * yet: a definition can still arrive before the evaluation. A name is bound
 * in the scope where it is written, as an operand of a call is, which is the
 * binding that the evaluation reads.
 */
export function bindHeldName(
  ce: ComputeEngine,
  op: Expression
): Expression | undefined {
  if (!isSymbol(op) || op.isCanonical) return undefined;
  // A parameter of a function literal, or a local of a `Block`, that is
  // being canonicalized is declared at its first bound reference, so it can
  // have no definition yet, or resolve to the binding it shadows.
  if (ce._isShadowedParameter(op.symbol)) return op.canonical;
  if (ce.lookupDefinition(op.symbol) === undefined) return undefined;
  if (resolvesToSystemBinding(ce, op.symbol)) return undefined;
  return op.canonical;
}

/**
 * The held operand `op` of a lazy operator, with each name in it bound as
 * {@link bindHeldName} binds a name, or `undefined` when no name is bound.
 *
 * The type handler types a held application from the held types of its
 * operands ({@link heldOperandType}), so a parameter inside it is bound too:
 * with a global `xs: list<string>`, `(xs) ↦ Simplify(Reverse(xs)) + 1` was
 * typed from the global. The application itself stays held. The operands of
 * a `lazy` or `scoped` operator, and of a function literal, are not bound:
 * a lazy operator decides how its operands are read, and the variable of a
 * binder (the index of a `Sum`) is not the name of the enclosing scope.
 *
 * A symbol for which `keepHeld` is true stays held.
 */
export function bindHeldNames(
  ce: ComputeEngine,
  op: Expression,
  keepHeld?: (name: string) => boolean
): Expression | undefined {
  if (isSymbol(op))
    return keepHeld?.(op.symbol) ? undefined : bindHeldName(ce, op);
  return bindArguments(ce, op, keepHeld);
}

/**
 * The held call `op` with each name in its arguments bound as
 * {@link bindHeldNames} binds a name, or `undefined` when no name is bound.
 * Unlike {@link bindHeldNames}, the arguments of a `lazy` operator are
 * bound too, but not those of a `scoped` operator, whose variables are not
 * the names of the enclosing scope.
 *
 * A pipe stage that is a call (`xs |> Map(f)`) is held until the pipe
 * completes it with the piped value, and the operators that take a callback
 * (`Map`, `Filter`, `Reduce`) are `lazy`. The type handler reads the type
 * of the stage where a parameter `f` is not in scope, and took the unbound
 * `f` for an undeclared symbol. A bound `f` carries its own binding, the one
 * that the completed call reads.
 *
 * A shorthand placeholder (`_`, `_1`, `_2`, …) stays held at any depth: it
 * is the parameter of the stage, which the evaluation binds fresh, and a
 * global of the same name with a value must not capture it.
 */
export function bindHeldArguments(
  ce: ComputeEngine,
  op: Expression
): Expression | undefined {
  return bindArguments(ce, op, (name) => /^_[0-9]*$/.test(name), true);
}

/** The arguments of the held call `op` bound by {@link bindHeldNames}, a
 * symbol for which `keepHeld` is true left held, or `undefined` when no name
 * is bound or the operator of `op` is `scoped`. */
function bindArguments(
  ce: ComputeEngine,
  op: Expression,
  keepHeld: ((name: string) => boolean) | undefined,
  allowLazyRoot = false
): Expression | undefined {
  if (!isFunction(op) || op.isCanonical) return undefined;
  // Bind names in source order. Rebuild each call after its children so
  // a deep held operand needs no JavaScript stack and shared calls stay shared.
  const bound = new Map<Expression, Expression | undefined>();
  const pending: (Expression | undefined)[] = [op];
  while (pending.length > 0) {
    const x = pending.pop();
    if (x === undefined) {
      // Only function nodes are pushed with a marker.
      const call = pending.pop() as typeof op;
      let result: Expression | undefined;
      if (call.ops.some((arg) => bound.get(arg) !== undefined)) {
        const args = call.ops.map((arg) => bound.get(arg) ?? arg);
        result = ce._fn(call.operator, args, { canonical: false });
      }
      bound.set(call, result);
      continue;
    }
    if (x.isCanonical || bound.has(x)) continue;
    if (isSymbol(x)) {
      if (!keepHeld?.(x.symbol)) bound.set(x, bindHeldName(ce, x));
      continue;
    }
    if (!isFunction(x)) continue;
    const def = ce.lookupDefinition(x.operator);
    if (def === undefined || !('operator' in def) || def.operator.scoped)
      continue;
    if (def.operator.lazy && !(allowLazyRoot && x === op)) continue;
    pending.push(x, undefined);
    for (let i = x.ops.length - 1; i >= 0; i--) pending.push(x.ops[i]);
  }
  return bound.get(op);
}

/**
 * The type of the held operand `d`.
 *
 * Every branch is a pure read: a symbol's own binding through
 * `lookupDefinition`, a literal's structural view, an application's derived
 * type. An operand that already carries a type (the `ce.function` route boxes
 * its arguments first) is reported as it stands.
 *
 * The operands of a held application are held too, so each one is typed by
 * this function before the application is derived. Without this, the
 * derivation read each unbound operand as `unknown`: `Simplify(Sin(r) * P)`
 * with `P: boolean` was typed `broadcastable<number>`, and its value is an
 * error.
 */
export function heldOperandType(
  context: TypeHandlerContext,
  d: OperandDescriptor | undefined
): Type {
  if (d === undefined) return 'unknown';
  if (d.type !== 'unknown') return d.type;
  const s = d.structureOf?.();
  if (s === undefined) return 'unknown';
  switch (s.kind) {
    case 'symbol': {
      // A bound symbol whose name selects another binding where the type is
      // read (a parameter that has the name of a global) has the type it
      // carries, here `unknown`, not the type of that other binding.
      if (s.lookupByName === false) return d.type;
      const def = context.engine.lookupDefinition(s.name);
      if (def?.value !== undefined) return def.value.type.type;
      if (def?.operator !== undefined) return def.operator.signature.type;
      return 'unknown';
    }
    case 'string':
      return 'string';
    case 'number':
    case 'function-literal':
      return d.type;
    // A held tuple or list literal is typed as a stored contract: a number
    // literal component contributes its tier, never its literal type
    // (`storedComponentTypeD`); any other component is typed as a held
    // operand in its own right.
    case 'tuple':
      return {
        kind: 'tuple',
        elements: s.elements.map((e) => ({
          type: heldComponentType(context, e),
        })),
      };
    case 'list-literal': {
      const rows: Type = widen(
        ...s.elements.map((e) => heldComponentType(context, e))
      );
      if (s.shape.length === 0) return { kind: 'list', elements: rows };
      // A shape of rank r > 1 (`[[1, 2], [3, 4]]` is 2×2) puts the LEAF type
      // in `elements`: the components are rows, so descend r − 1 ranks. The
      // row type in a 2×2 shape counted the inner rank twice (a 2×2 shape
      // whose cells were `vector<integer^2>`).
      let elements: Type = rows;
      for (let k = 1; k < s.shape.length; k++)
        elements = collectionElementType(elements) ?? 'unknown';
      // The shape is written as a dimension list only when the leaf cells
      // may carry one (`mayCarryDimensions`: a cell that cannot be a list),
      // as the `List` type handler does (`shapedListTypeD`,
      // `library/collections.ts`): a held `[True, False]` is a
      // `list<boolean^2>`. Otherwise the literal is a plain list of its
      // components.
      return mayCarryDimensions(elements)
        ? { kind: 'list', elements, dimensions: [...s.shape] }
        : { kind: 'list', elements: rows };
    }
    case 'application': {
      // A child that already carries a type keeps its descriptor. Another
      // one gets its held type, and keeps its structural view, which the
      // derivation of some operators reads (the rows of a list literal).
      //
      // The children of a held BINDER (an operator whose definition is
      // `scoped`: `Sum`, `Product`, `D`, `Integrate`, `Block`, …) are not
      // typed this way. A symbol branch reads the definition that the name
      // has in the ENCLOSING scope, but a variable that the binder binds
      // (the index of a `Sum`) is a different symbol with the same name:
      // with `k: list<integer>` declared, `Simplify(Sum(k^2, Limits(k, 1,
      // 3)))` was typed `list<number>`, and its value is `14`. A descriptor
      // has no expression, so the binding-site selector cannot be run here;
      // the children of the binder stay `unknown`.
      const binder =
        s.callee === undefined &&
        context.engine.lookupDefinition(s.head)?.operator?.scoped === true;
      const children = s.children.map((c) =>
        binder || c.type !== 'unknown'
          ? c
          : {
              ...describeType(heldOperandType(context, c)),
              structureOf: c.structureOf,
            }
      );
      return deriveApplicationOf(s, children, context) ?? 'unknown';
    }
  }
}

/**
 * The type of what the held operand `d` DENOTES as a function: for a symbol
 * that names a function, the result type of that function; for any other
 * operand, its held type ({@link heldOperandType}).
 *
 * A symbol's result type can live in four places, in decreasing precision:
 * the operand's own type (a bound symbol carries its signature there, while
 * a RAW held one is still `unknown`), the value declaration, the lambda the
 * symbol holds (the only result type that a head declared as a bare
 * `function` has) and, for a symbol that a lambda assignment made CALLABLE,
 * the operator half's signature, which is where that assignment records the
 * inferred result type. A stored system keeps its list type.
 */
export function heldDenotedType(
  context: TypeHandlerContext,
  d: OperandDescriptor
): Type {
  const structure = d.structureOf?.();
  if (structure?.kind !== 'symbol') {
    const t = heldOperandType(context, d);
    return t === 'unknown' ? d.type : t;
  }
  // A bound symbol whose name selects another binding where the type is read
  // (a parameter that has the name of a global) is read from the type it
  // carries only, as in `heldOperandType`.
  const binding =
    structure.lookupByName === false
      ? undefined
      : context.engine.lookupDefinition(structure.name);
  const def = binding?.value;
  for (const t of [
    d.type,
    def?.type.type,
    def?.value?.type.type,
    binding?.operator?.signature.type,
  ]) {
    if (t === undefined) continue;
    const result = functionResult(t);
    if (result !== undefined && result !== 'any' && result !== 'unknown')
      return result;
  }
  return def?.type.type ?? d.type;
}

/** The type a component of a HELD tuple or list literal contributes to the
 * literal's stored type: a number literal's tier, otherwise the component's
 * own held-operand type. */
function heldComponentType(
  context: TypeHandlerContext,
  d: OperandDescriptor
): Type {
  const s = d.structureOf?.();
  return s?.kind === 'number' ? s.tier : heldOperandType(context, d);
}
