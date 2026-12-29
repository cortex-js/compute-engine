/**
 * The rule that says whether a symbol can be the implicit variable of a
 * calculus operator whose variable is not written (`Limit(√x, a)`,
 * `D(x^3)`, `Series(sin x)`, `Integrate(√x, Limits(Nothing, 0, 1))`).
 *
 * A leaf module on purpose: the canonical form of the calculus operators
 * (through `implicitVariableCandidates()`, which `utils.ts` re-exports) and
 * `implicitIntegralVariables()` (`binding-sites.ts`, which cannot import
 * `utils.ts`) both read the rule here, so that the variable that the
 * canonical form chooses and the variable that the free-variable walk and
 * `subs()` treat as bound are the same, for a canonical and for a
 * non-canonical `Integrate`.
 */
import type {
  BoxedValueDefinition,
  IComputeEngine as ComputeEngine,
  Expression,
} from '../global-types.js';
import { shadowsLibraryName } from '../library-shadowing.js';
import { isSubtype } from '../../common/type/subtype.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import { ANONYMOUS_SLOT_NAMES } from './function-literal.js';

/**
 * True when `def`, the definition that the name `name` resolves to, was
 * installed by a library and not by the user. A library is the standard
 * library, a library given to the constructor (`libraries`), or a library
 * loaded with `ce.loadLibrary()`: a dependency graph keyed on the user's
 * cells has no cell for these names. The test reads:
 *
 * - the binding of the outermost (system) scope, where the standard library
 *   and the constructor's libraries are installed;
 * - `_libraryProvenance`, which records the binding each library installed,
 *   in the global scope for `ce.loadLibrary()`;
 * - for a library name that the current scope resolves to another binding,
 *   `shadowsLibraryName()` (`library-shadowing.ts`): an extension made with
 *   `ce.declare(name, patch, { extend: true })` that keeps the library's
 *   handlers is still the library operator.
 *
 * A user definition (`f(x) := …`, `ce.assign()`, `ce.declare()`) is none of
 * these. `def` is the binding (`{ value }` or `{ operator }`) or the
 * definition it holds.
 */
export function isLibraryDefinition(
  engine: ComputeEngine,
  name: string,
  def: object | undefined
): boolean {
  if (def === undefined) return false;
  const holds = (binding: unknown): boolean => {
    if (binding === undefined || binding === null) return false;
    const b = binding as { value?: object; operator?: object };
    return (
      b === def ||
      (b.value !== undefined && b.value === def) ||
      (b.operator !== undefined && b.operator === def)
    );
  };
  const system = engine.contextStack[0]?.lexicalScope.bindings.get(name);
  if (holds(system)) return true;
  if (holds(engine._libraryProvenance.get(name)?.binding)) return true;
  return (
    system !== undefined &&
    holds(engine.lookupDefinition(name)) &&
    !shadowsLibraryName(engine, name)
  );
}

/**
 * Whether the symbol `name` can be an implicit variable, from its
 * definition in the current scope. `isUnknown` is true when the caller found
 * the name among the unknowns of the expression.
 *
 * - An unknown that has the name of an operator is a candidate: an unknown
 *   can be bound in a scope of its own and still have the name of an
 *   operator in the caller's scope (`N` in `x + N`). Any other name of an
 *   operator (`Sin`) is not.
 * - A constant (`Pi`, `ExponentialE`) and a name defined by a library are
 *   not candidates.
 * - A symbol that cannot hold a number is not a candidate: its declared
 *   type, or the type of its value, has no value in common with `number` (a
 *   list, a string, a boolean, a function).
 */
export function isImplicitVariableCandidate(
  engine: ComputeEngine,
  name: string,
  isUnknown: boolean
): boolean {
  const def = engine.lookupDefinition(name);
  if (isOperatorDef(def)) return isUnknown;
  if (!isValueDef(def)) return true;
  if (def.value.isConstant) return false;
  if (!isUnknown && isLibraryDefinition(engine, name, def)) return false;
  return canHoldNumber(def.value);
}

/** Whether the declared type of `def`, and the type of its value, have a value
 * in common with `number`. */
function canHoldNumber(def: BoxedValueDefinition): boolean {
  return !(
    def.type.isDisjointFrom('number') ||
    def.value?.type.isDisjointFrom('number') === true
  );
}

/**
 * Whether a numerical callback does not read the value of `def`, the definition
 * of `name`, as a formula because it is a constant: a constant of a library, or
 * one whose value a function of the host computes (the read would call the
 * host). The value of a constant that a program or a host declared is read as
 * the value of a variable is.
 */
export function isOpaqueConstant(
  engine: ComputeEngine,
  name: string,
  def: BoxedValueDefinition
): boolean {
  return (
    def.isConstant === true &&
    (def._hasValueProvider || isLibraryDefinition(engine, name, def))
  );
}

/**
 * The symbols of `exprs` that can be the implicit variable of a calculus
 * operator whose variable is not written (`Limit(√x, a)`, `D(x^3)`,
 * `Series(sin x)`, `Integrate(√x, Limits(Nothing, 0, 1))`), in sorted order
 * (code-unit order, so an uppercase letter comes before a lowercase one).
 *
 * The variable is a bound variable: it never takes the value assigned to a
 * symbol of the same name. The candidates are the symbols written in the
 * expression, with or without a value: the unknowns, and the user symbols
 * that are read and have a value (the `references`). So the choice does not
 * change when a symbol gets a value before or after boxing. When nothing has
 * a value, the candidates are the unknowns.
 *
 * A constant (`Pi`, `ExponentialE`, `c` after `const c = 3`), a symbol of a
 * library, a symbol that names a function, an anonymous slot (`_`, `_1`) and a
 * symbol bound inside the expression (the index of a `Sum`) are not candidates.
 * A symbol whose
 * declared type, or the type of whose value, has no value in common with
 * `number` (a list, a string, a boolean, a function value) is not a
 * candidate either: with `L := [1, 2, 3]`, the variable of `Total(L)·t` is
 * `t`.
 *
 * A symbol that holds a formula is a candidate itself: with `G := sin(x)`, the
 * candidate of `2G` is `G`.
 *
 * Limitation: the type of a symbol with no declaration is known only when
 * it gets a value. So the two orders can still give different variables for
 * a symbol that is not declared and gets a value that is not a number after
 * boxing: boxed before `L := [1, 2, 3]`, `L` is a candidate of `Total(L)·t`
 * and is the variable (the first in sorted order); boxed after, `t` is.
 *
 * Works on lazily-held (non-canonical) operands, as `defaultUnknown` does.
 */
export function implicitVariableCandidates(
  ...exprs: ReadonlyArray<Expression>
): string[] {
  const names = new Set(
    exprs.flatMap((e) => implicitVariableCandidatesFrom(e.engine, e))
  );
  return [...names].sort();
}

/**
 * The candidates of `implicitVariableCandidates()` for one expression, from the
 * results of its walks. A caller that walks the expression already (the
 * free-variable walk, `abstract-boxed-expression.ts`) gives its own results, so
 * that the walk of a nested integral does not start new walks of its integrand
 * at each level. The result is not sorted.
 */
export function implicitVariableCandidatesFrom(
  engine: ComputeEngine,
  walks: {
    unknowns: Iterable<string>;
    references: Iterable<string>;
    referencedFunctions: Iterable<string>;
  }
): string[] {
  const functions = new Set(walks.referencedFunctions);
  const unknowns = new Set(walks.unknowns);
  return [...new Set([...unknowns, ...walks.references])].filter(
    (s) =>
      !ANONYMOUS_SLOT_NAMES.has(s) &&
      !functions.has(s) &&
      isImplicitVariableCandidate(engine, s, unknowns.has(s))
  );
}

/**
 * The free names of `formulas`, which come from the caller, that have a value
 * in the running call: the parameter or the local of the function that has
 * the same name is another variable. A free name of an argument has no value
 * in the caller.
 */
export function capturedNames(
  engine: ComputeEngine,
  formulas: Iterable<Expression>
): Set<string> {
  const names = new Set<string>();
  for (const formula of formulas)
    for (const name of formula.unknowns) {
      const def = engine.lookupDefinition(name);
      if (isValueDef(def) && def.value.value !== undefined) names.add(name);
    }
  return names;
}

/**
 * Whether the symbol `name` is a function symbol for `D`: a symbol with an
 * operator definition (`g(x) := x^2`, `Sin`), or a symbol whose DECLARED
 * type is a function (`ce.declare('f', 'function')`, with or without a
 * value), which has a value definition. An inferred type is not enough: it
 * is provisional.
 *
 * `D(f, x)` of a function symbol is the derivative of `f(x)`, and `D(f)`
 * has no implicit variable. The LaTeX serializer reads the same test
 * (`readsAsFunctionSymbol`): `\frac{\mathrm{d}f}{\mathrm{d}x}` reads back as
 * the derivative of `f(x)` exactly when `f` is a function symbol.
 */
export function isFunctionSymbolName(
  engine: ComputeEngine,
  name: string
): boolean {
  const def = engine.lookupDefinition(name);
  if (isOperatorDef(def)) return true;
  return (
    isValueDef(def) &&
    !def.value.inferredType &&
    isSubtype(def.value.type.type, 'function')
  );
}
