import type { BoxedDefinition, Expression, Scope } from './global-types.js';
import { ScopeBindings } from './scope-bindings.js';
import { noteHostScope } from './binding-unit.js';

// A mathematical letter uses the existing free-name representation. Its
// home is a sibling of the global scope, shared by all answers of this
// engine. No declaration can ever give the letter a program value.
class MathematicalBindings extends ScopeBindings<BoxedDefinition> {
  override set(): never {
    throw new TypeError('Cannot assign to a mathematical letter.');
  }
}

const homes = new WeakMap<object, Scope>();

export function isMathematicalLetter(x: Expression): boolean {
  return (
    x._kind === 'symbol' &&
    (x as { _homeScope?: Scope })._homeScope?.bindings instanceof
      MathematicalBindings
  );
}

/** Only synchronous construction on prepared mathematical operands belongs
 * here. Program operands, callbacks and explicit requests run in the caller. */
export function constructMath<T>(ce: Expression['engine'], build: () => T): T {
  let home = homes.get(ce);
  if (!home) {
    home = {
      parent: ce._evalContextStack[0].lexicalScope,
      bindings: new MathematicalBindings(),
    };
    noteHostScope(home);
    homes.set(ce, home);
  }
  return ce.context.lexicalScope === home ? build() : ce._inScope(home, build);
}
