import type { BoxedValueDefinition, Expression } from '../global-types.js';
import { isSubtype } from '../../common/type/subtype.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { asRational } from './numerics.js';
import { isFunction, isSymbol } from './type-guards.js';
import { userFunctionLiteral } from './utils.js';

type Bindings = ReadonlyMap<BoxedValueDefinition, number>;

/**
 * Count the indices of a slice returned by a literal or named function
 * (CE-2946, CE-3028).
 * The arguments, guards and bounds must reduce to safe integers using
 * only literal arithmetic. Never run the body, a callback or a source.
 * Bound the work even when the expression shares subtrees.
 */
export function staticSliceCount(call: Expression): number | undefined {
  if (!isFunction(call)) return undefined;
  let budget = 256;

  // Read every argument in the caller's scope. A captured symbol keeps
  // its definition even when another parameter has the same name.
  function bind(x: Expression, outer: Bindings) {
    if (!isFunction(x)) return undefined;
    // Apply carries the literal in operand 1. A named call carries
    // only arguments and resolves the literal through its own binding.
    const applied = x.operator === 'Apply';
    if (applied && !isLibraryOperator(x)) return undefined;
    const fn = applied ? x.op1 : userFunctionLiteral(x);
    if (
      !isFunction(fn, 'Function') ||
      !isLibraryOperator(fn) ||
      fn.nops !== x.nops + (applied ? 0 : 1) ||
      fn.nops > budget
    )
      return undefined;
    const env = new Map(outer);
    for (let i = 1; i < fn.nops; i++) {
      const p = fn.ops[i];
      const name = isFunction(p, 'Typed') ? p.op1 : p;
      if (!isSymbol(name) || !name.valueDefinition) return undefined;
      const n = integer(x.ops[applied ? i : i - 1], outer);
      if (n === undefined) return undefined;
      env.set(name.valueDefinition, n);
    }
    const b = fn.op1;
    const body =
      isFunction(b, 'Block') && b.nops === 1 && isLibraryOperator(b)
        ? b.op1
        : b;
    return { body, env };
  }

  function integer(x: Expression, env: Bindings): number | undefined {
    if (--budget < 0) return undefined;
    if (isSymbol(x)) return x.valueDefinition && env.get(x.valueDefinition);
    if (!isFunction(x)) {
      const r = asRational(x);
      if (!r || Number(r[1]) !== 1) return undefined;
      const n = Number(r[0]);
      return Number.isSafeInteger(n) ? n : undefined;
    }
    if (!isLibraryOperator(x)) return undefined;
    if (x.operator === 'Apply') {
      const inner = bind(x, env);
      return inner && integer(inner.body, inner.env);
    }
    if (x.operator === 'Negate' && x.nops === 1) {
      const a = integer(x.op1, env);
      return a === undefined ? undefined : -a;
    }
    // A row offset floor(k/d) is canonicalized as Floor((1/d) k).
    if (x.operator === 'Floor' && x.nops === 1) {
      const m = x.op1;
      if (!isFunction(m, 'Multiply') || !isLibraryOperator(m) || m.nops !== 2)
        return undefined;
      const r = asRational(m.op1);
      if (!r || Number(r[0]) !== 1) return undefined;
      const d = Number(r[1]);
      const k = integer(m.op2, env);
      if (k === undefined || !Number.isSafeInteger(d) || d <= 0)
        return undefined;
      return Math.floor(k / d);
    }
    if (x.operator === 'Add' || x.operator === 'Multiply') {
      let value = x.operator === 'Add' ? 0 : 1;
      for (const arg of x.ops) {
        const n = integer(arg, env);
        if (n === undefined) return undefined;
        value = x.operator === 'Add' ? value + n : value * n;
        if (!Number.isSafeInteger(value)) return undefined;
      }
      return value;
    }
    if (x.nops !== 2) return undefined;
    const a = integer(x.op1, env);
    const b = integer(x.op2, env);
    if (a === undefined || b === undefined) return undefined;
    switch (x.operator) {
      case 'ElementMin':
        return Math.min(a, b);
      case 'ElementMax':
        return Math.max(a, b);
      case 'Mod':
        return a >= 0 && b > 0 ? a % b : undefined;
      default:
        return undefined;
    }
  }

  const bound = bind(call, new Map());
  if (!bound || !isSubtype(call.type.type, 'list')) return undefined;
  const { env } = bound;
  let body = bound.body;
  if (isFunction(body, 'Which') && isLibraryOperator(body)) {
    for (let i = 0; i + 1 < body.nops; i += 2) {
      const condition = body.ops[i];
      if (!isSymbol(condition, 'True')) {
        if (
          !isFunction(condition, 'Less') ||
          condition.nops !== 2 ||
          !isLibraryOperator(condition)
        )
          return undefined;
        const a = integer(condition.op1, env);
        const b = integer(condition.op2, env);
        if (a === undefined || b === undefined) return undefined;
        if (a >= b) continue;
      }
      body = body.ops[i + 1];
      break;
    }
  }

  function slice(x: Expression): number | undefined {
    // Scaling a gather by a scalar preserves the number of positions.
    if (isFunction(x, 'Multiply') && isLibraryOperator(x) && x.nops === 2) {
      if (integer(x.op1, env) === undefined) return undefined;
      x = x.op2;
    }
    if (
      !isFunction(x, 'At') ||
      !isLibraryOperator(x) ||
      x.nops !== 2 ||
      !isSubtype(x.op1.type.type, 'list')
    )
      return undefined;
    const indices = x.op2;
    if (
      !isFunction(indices, 'Range') ||
      indices.nops !== 2 ||
      !isLibraryOperator(indices)
    )
      return undefined;
    const a = integer(indices.op1, env);
    const b = integer(indices.op2, env);
    if (a === undefined || b === undefined) return undefined;
    // With no explicit step Range counts in either direction.
    const n = Math.abs(b - a) + 1;
    return Number.isSafeInteger(n) ? n : undefined;
  }

  if (isFunction(body, 'List') && isLibraryOperator(body)) return body.nops;
  // An overlay maps one cell per pair of indices. Zip stops at the
  // shortest slice, independently of the callback and the source values.
  if (isFunction(body, 'Map') && isLibraryOperator(body) && body.nops === 2) {
    const zip = body.op2;
    if (!isFunction(zip, 'Zip') || !isLibraryOperator(zip) || zip.nops !== 2)
      return undefined;
    const a = slice(zip.op1);
    const b = slice(zip.op2);
    return a === undefined || b === undefined ? undefined : Math.min(a, b);
  }
  return slice(body);
}

/** A ListJoin splices each list once. */
export function joinedSliceCount(join: Expression): number | undefined {
  if (
    !isFunction(join, 'ListJoin') ||
    !isLibraryOperator(join) ||
    !join.ops.some((x) => isFunction(x) && x.operator !== 'List')
  )
    return undefined;
  let total = 0;
  for (const x of join.ops) {
    const n =
      isFunction(x, 'List') && isLibraryOperator(x)
        ? x.nops
        : staticSliceCount(x);
    if (n === undefined) return undefined;
    total += n;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return total;
}
