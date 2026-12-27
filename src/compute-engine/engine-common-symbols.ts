import { BoxedSymbol } from './boxed-expression/boxed-symbol.js';
import { markQualifiedName } from './library-shadowing.js';

import type {
  BoxedDefinition,
  Expression,
  IComputeEngine as ComputeEngine,
} from './global-types.js';

export type CommonSymbolTable = {
  [symbol: string]: null | Expression;
};

function lookupDefinition(
  engine: ComputeEngine,
  symbol: string
): BoxedDefinition | undefined {
  return engine.lookupDefinition(symbol);
}

export function initializeCommonSymbols(
  engine: ComputeEngine,
  commonSymbols: CommonSymbolTable
): void {
  for (const symbol of Object.keys(commonSymbols)) {
    // No environment: an interned symbol is shared by all expressions, and
    // its type is explicit, so no use writes a requirement on it.
    commonSymbols[symbol] = new BoxedSymbol(engine, symbol, {
      def: lookupDefinition(engine, symbol),
      env: undefined,
    });
  }
}

/**
 * The library constant `name`, as a symbol that keeps its definition inside a
 * binder of the same name.
 *
 * `Exp(u)` is boxed to `Power(ce.E, u)`, where the user did not write the name
 * `ExponentialE`. In the function `(ExponentialE) |-> Exp(2 * ExponentialE)`,
 * the base is the constant and the exponent has the parameter. The repair that
 * points each occurrence of the name in the body at the parameter
 * (`rebindToBindings()`, `boxed-expression/binders.ts`) leaves a marked symbol
 * alone. The interned symbol is what a written `ExponentialE` gives, so it is
 * not marked.
 */
export function qualifiedCommonSymbol(
  engine: ComputeEngine,
  name: string
): Expression {
  const result = new BoxedSymbol(engine, name, {
    def: lookupDefinition(engine, name),
    env: undefined,
  });
  markQualifiedName(result);
  return result;
}

export function resetCommonSymbols(commonSymbols: CommonSymbolTable): void {
  for (const symbol of Object.values(commonSymbols)) symbol?._reset();
}
