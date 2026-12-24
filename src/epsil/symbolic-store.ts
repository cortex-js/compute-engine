import type { Expression } from '../compute-engine.js';

// Each runtime owns its own tokens. A token carries only the observations
// its domain permits. The Core expression never enters generated code.
export function symbolicStore<T extends object>() {
  const expressions = new WeakMap<T, Expression>();
  return {
    wrap(token: T, value: Expression): T {
      expressions.set(token, value);
      return Object.freeze(token);
    },
    owns(value: unknown): value is T {
      return expressions.has(value as T);
    },
    unwrap(token: T): Expression {
      const value = expressions.get(token);
      if (!value) throw new TypeError('Unknown symbolic handle');
      return value;
    },
  };
}
