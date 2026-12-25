import {
  type ComputeEngine,
  type Expression,
  isNumber,
  isFunction,
  isSymbol,
  isString,
} from '../compute-engine.js';
import { list } from './machine-lists.js';
import type { MachineSymbolic } from './machine-symbolic.js';

// Both symbolic representations match with Core. Each exports captures
// through the same conversion it uses for ordinary operands.
export function inspection(
  input: (x: unknown) => Expression,
  name: (head: string) => MachineSymbolic,
  value: (v: Expression, source: unknown, capture: boolean) => unknown
) {
  return {
    name,
    Head: (x: unknown) => name(input(x).operator),
    Tail: (x: unknown) => {
      const e = input(x);
      // The list enclosing a tail contains Nothing for an atom.
      return isFunction(e) ? e.ops.map((v) => value(v, x, false)) : [null];
    },
    match: (x: unknown, p: Expression) => {
      const captures = input(x).match(p);
      if (!captures) return null;
      return Object.fromEntries(
        Object.entries(captures).map(([k, v]) => [k, value(v, x, true)])
      );
    },
  };
}

export function rewriteService(
  ce: ComputeEngine,
  box: (x: unknown) => Expression,
  handle: (v: Expression, b: number) => MachineSymbolic
) {
  function input(x: unknown): Expression {
    if (x === undefined) return ce.Missing;
    if (x === null) return ce.Nothing;
    if (typeof x === 'boolean') return x ? ce.True : ce.False;
    if (typeof x === 'string') return ce.string(x);
    if (x === Infinity) return ce.PositiveInfinity;
    if (list(x)) return ce.function('List', x.map(input));
    return box(x);
  }
  function out(v: Expression): unknown {
    if (isSymbol(v, 'True')) return true;
    if (isSymbol(v, 'False')) return false;
    if (isSymbol(v, 'Missing')) return undefined;
    if (isSymbol(v, 'Nothing')) return null;
    if (isString(v)) return v.string;
    if (isNumber(v) && v.im === 0 && (Number.isSafeInteger(v.re) || !v.isExact))
      return v.re;
    if (isFunction(v, 'List')) return v.ops.map(out);
    if (isFunction(v, 'Map') || isFunction(v, 'Comprehension'))
      return Array.from(v.each(), out);
    return handle(v, 1);
  }
  function run(h: string, ...args: unknown[]) {
    const xs = args.map(input);
    const v = ce.function(h, xs).evaluate();
    return out(v);
  }
  function name(k: string) {
    return handle(ce.symbol(k), 1);
  }
  const inspect = inspection(input, name, out);
  function scope<T>(f: () => T) {
    ce.pushScope();
    try {
      return f();
    } finally {
      ce.popScope();
    }
  }
  return {
    ...inspect,
    match: (x: unknown, p: unknown) => inspect.match(x, input(p)),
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
      const keys = target.symbols.filter((k) => Object.hasOwn(env, k));
      if (!keys.length) return run(h, x, ...args);
      if (h === 'ReplaceAll' && isSymbol(target)) {
        const v = run(h, x, ...args);
        return isSymbol(input(v), target.symbol) ? env[target.symbol]() : v;
      }
      return scope(() => {
        for (const k of keys) {
          const value = env[k]();
          if (typeof value !== 'function') {
            ce.declare(k, 'unknown');
            ce.assign(k, input(value));
          }
        }
        return run(h, handle(ce.box(target.json, { form: 'raw' }), 1), ...args);
      });
    },
    canonical: (x: unknown) => handle(input(x).canonical, 1),
    exit: (x: unknown) => {
      if (x === null || typeof x !== 'object') return x;
      const v = input(x);
      if (isNumber(v) && v.im === 0) return v.re;
      throw new TypeError('Open symbolic result.');
    },

    raw: (h: string, ...xs: unknown[]) =>
      handle(ce.function(h, xs.map(input), { form: 'raw' }), 1),
    compare: (h: string, x: unknown, y: unknown) =>
      h === 'Same'
        ? input(x).canonical.isSame(input(y).canonical)
        : (input(x).isEqual(input(y)) ??
          handle(ce.function('Equal', [input(x), input(y)]), 1)),
    type: (x: unknown, t: string) => input(x).type.matches(t),
    apply: (h: unknown, ...args: unknown[]) => {
      const fn = input(h);
      if (
        !isSymbol(fn) ||
        ![
          'Add',
          'Multiply',
          'Divide',
          'Power',
          'Negate',
          'Sin',
          'Cos',
          'Exp',
          'Ln',
        ].includes(fn.symbol)
      )
        throw new TypeError('Expected an arithmetic head.');
      return run(fn.symbol, ...args);
    },
  };
}
