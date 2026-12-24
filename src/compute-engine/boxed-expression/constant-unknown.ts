import type { Expression, IComputeEngine } from '../global-types.js';
import { isValueDef } from './definition-guards.js';
import { isSolverHead, solverDomain, variableItems } from './quotation.js';
import { isFunction, sym } from './type-guards.js';

/**
 * True when `name` is, in the current scope, a constant that boxing replaces by
 * its value (`holdUntil: 'never'`), such as `i` or `e`: no expression can then
 * hold a variable of that name.
 */
export function isReplacedByValue(ce: IComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  return isValueDef(def) && def.value.holdUntil === 'never';
}

/**
 * True when `name` is, in the current scope, a numeric constant that is read as
 * its value also where it is the unknown of a solver: `i` and `e`
 * (`isReplacedByValue()`), and `Pi`, whose value a value shield does not hide
 * (`holdUntil: 'N'`).
 *
 * A `const` of a program (`holdUntil: 'evaluate'`) is not one: a value shield
 * hides its value, so it is solved for as a variable is.
 */
export function isReadAsConstant(ce: IComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  return (
    isValueDef(def) &&
    def.value.isConstant === true &&
    def.value.holdUntil !== 'evaluate' &&
    def.value.type.matches('number')
  );
}

/**
 * The unknowns of a `Solve` or an `NSolve` with the operands `ops` whose names
 * are read as constants (`isReadAsConstant()`). With no spec, the unknowns are
 * those that the equations write with a domain: the `i` of
 * `Solve([i^2 = 4, i ∈ 1..5])`. The operands are read as written.
 */
export function constantUnknowns(ops: readonly Expression[]): Set<string> {
  const [eq, ...specs] = ops;
  if (eq === undefined) return new Set();
  const items =
    specs.length > 0
      ? specs
          .flatMap((spec) => variableItems('Solve', spec))
          .map((item) => solverDomain(item)?.op1 ?? item)
      : bundledUnknowns(eq);
  return constantNames(eq.engine, items);
}

const EQUATION_COLLECTIONS = ['List', 'Set', 'Tuple', 'And'];

/** The left sides of the domains that the equations `eq` of a `Solve` write:
 * the `i` of `Solve([i^2 = 4, i ∈ 1..5])`. The `&&` of `a && b && c` nest. */
export function bundledUnknowns(eq: Expression): readonly Expression[] {
  if (!isFunction(eq) || !EQUATION_COLLECTIONS.includes(eq.operator)) return [];
  return eq.ops.flatMap((item) =>
    isFunction(item, 'And')
      ? bundledUnknowns(item)
      : (solverDomain(item)?.op1 ?? [])
  );
}

function constantNames(
  ce: IComputeEngine,
  items: readonly Expression[]
): Set<string> {
  const names = new Set<string>();
  for (const item of items) {
    const name = sym(item);
    if (name !== undefined && isReadAsConstant(ce, name)) names.add(name);
  }
  return names;
}

/**
 * True when `expr` is a `Solve`, an `NSolve`, a `DSolve` or an `RSolve` with
 * an unknown or a variable whose name is read as a constant
 * (`isReadAsConstant()`). Its equation is held as written: evaluated outside
 * the solver, the `i^2` of `Solve(i^2 = 4, i)` is `-1`.
 */
export function solvesForConstant(expr: Expression): boolean {
  if (!isFunction(expr)) return false;
  const head = expr.operator;
  if (isSolverHead(head)) return constantUnknowns(expr.ops).size > 0;
  if (head !== 'DSolve' && head !== 'RSolve') return false;
  const variables = expr.ops
    .slice(1)
    .flatMap((x) => (isFunction(x, 'List') ? x.ops : [x]));
  return constantNames(expr.engine, variables).size > 0;
}
