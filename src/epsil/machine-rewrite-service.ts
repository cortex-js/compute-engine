import {
  isSatisfiable,
  isTautology,
} from '../compute-engine/library/logic-analysis.js';
import {
  evaluateAnd,
  evaluateOr,
} from '../compute-engine/symbolic/logic-utils.js';
import {
  type ComputeEngine,
  type Expression,
  isNumber,
  isFunction,
  isSymbol,
  isString,
} from '../compute-engine.js';
import type { MachineSymbolic } from './machine-symbolic.js';
import { openPolynomial } from '../compute-engine/boxed-expression/polynomial-value.js';

// Core calls share one store with the bounded numerical operations.
// Return exact non-integers through that store until a numerical exit.
export function expressionService(
  ce: ComputeEngine,
  input: (x: unknown) => Expression,
  handle: (v: Expression) => MachineSymbolic,
  replacement: (v: Expression) => MachineSymbolic
) {
  function out(v: Expression, wrap = handle): unknown {
    if (isSymbol(v, 'True')) return true;
    if (isSymbol(v, 'False')) return false;
    if (isSymbol(v, 'Missing')) return undefined;
    if (isSymbol(v, 'Nothing')) return null;
    if (isString(v)) return v.string;
    if (isNumber(v) && v.im === 0 && (Number.isSafeInteger(v.re) || !v.isExact))
      return v.re;
    if (isFunction(v, 'List')) return v.ops.map((x) => out(x, wrap));
    if (isFunction(v, 'Map') || isFunction(v, 'Comprehension'))
      return Array.from(v.each(), (x) => out(x, wrap));
    return wrap(v);
  }
  function run(h: string, ...args: unknown[]) {
    const xs = args.map(input);
    // The argument is already a value. Re-evaluating a clause set
    // would repeat the type and effect checks of every connective.
    if (h === 'IsTautology') return out(isTautology(xs[0], ce));
    if (h === 'IsSatisfiable') return out(isSatisfiable(xs[0], ce));
    // The caller has already evaluated these scalar operands and
    // short-circuited. Use the same reducer as the Core handler.
    if ((h === 'And' || h === 'Or') && !args.some(Array.isArray)) {
      const reduced = (h === 'And' ? evaluateAnd : evaluateOr)(xs, {
        engine: ce,
      });
      if (reduced) return out(reduced);
    }
    const v = ce.function(h, xs).evaluate();
    return out(v, h === 'ReplaceAll' ? replacement : handle);
  }
  function scope<T>(f: () => T) {
    ce.pushScope();
    try {
      return f();
    } finally {
      ce.popScope();
    }
  }
  return {
    out,
    run,
    scope,
    // Look up only names that occur in the quotation. A quotation can
    // outlive the lexical environment in which it was built.
    resolve: (
      h: string,
      env: Record<string, () => unknown>,
      x: unknown,
      ...args: unknown[]
    ) => {
      const target = input(x);
      // The operand is already a value. Only a mathematical occurrence
      // requests a lexical read. Preserve ordinary names and quotations.
      if (h === 'Evaluate') {
        const opened = openPolynomial(target, (name) => {
          if (!Object.hasOwn(env, name)) return undefined;
          const value = env[name]();
          return typeof value === 'function' ? undefined : input(value);
        });
        return opened === target ? x : out(opened.evaluate());
      }
      const keys = target.symbols.filter((k) => Object.hasOwn(env, k));
      if (!keys.length) return run(h, x, ...args);
      return scope(() => {
        for (const k of keys) {
          const value = env[k]();
          if (typeof value !== 'function') {
            ce.declare(k, 'unknown');
            ce.assign(k, input(value));
          }
        }
        return run(h, handle(ce.box(target.json, { form: 'raw' })), ...args);
      });
    },
    canonical: (x: unknown) => handle(input(x).canonical),
    raw: (h: string, ...xs: unknown[]) =>
      handle(ce.function(h, xs.map(input), { form: 'raw' })),
    compare: (h: string, x: unknown, y: unknown) =>
      h === 'Same'
        ? input(x).canonical.isSame(input(y).canonical)
        : (input(x).isEqual(input(y)) ??
          handle(ce.function('Equal', [input(x), input(y)]))),
    type: (x: unknown, t: string) => input(x).type.matches(t),
  };
}
