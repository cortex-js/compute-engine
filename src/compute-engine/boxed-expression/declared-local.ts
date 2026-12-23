import type { Type } from '../../common/type/types.js';
import type { Expression } from '../types-expression.js';
import {
  beforeDefinitionWrite,
  registerDefinitionSideTable,
} from './definition-restore-point.js';

/**
 * The statements of the program that declared each variable of a program,
 * keyed by the value definition of the variable: the statements as written
 * while the program is canonicalized, then its canonical statements. The
 * effects of a call of the variable read its literal from them until the
 * first write of its value (`storedFunctionLiteral()`,
 * `effects-inference.ts`). A program declares a new definition for each of
 * its variables, so an entry belongs to one program. A restore point puts
 * an entry back with its definition.
 */
const PROGRAM_VARIABLE_STATEMENTS = new WeakMap<
  object,
  readonly Expression[]
>();
registerDefinitionSideTable(PROGRAM_VARIABLE_STATEMENTS);

/** Record `statements`, the statements of a program, for the value
 * definition `def` of a variable that the program declares. */
export function noteProgramVariableStatements(
  def: object,
  statements: readonly Expression[]
): void {
  beforeDefinitionWrite(def);
  PROGRAM_VARIABLE_STATEMENTS.set(def, statements);
}

/** The statements of the program that declared the variable whose value
 * definition is `def`, or `undefined` once its value has been written. */
export function programVariableStatementsOf(
  def: object
): readonly Expression[] | undefined {
  return PROGRAM_VARIABLE_STATEMENTS.get(def);
}

/** Forget the statements of `def`, and that they give it a function
 * (`markFunctionHolder()`), at a write of its value: from then on, the value,
 * or its absence, is what the variable holds. */
export function forgetProgramVariableStatements(def: object): void {
  if (!PROGRAM_VARIABLE_STATEMENTS.has(def) && !FUNCTION_HOLDERS.has(def))
    return;
  beforeDefinitionWrite(def);
  PROGRAM_VARIABLE_STATEMENTS.delete(def);
  FUNCTION_HOLDERS.delete(def);
}

/** Sequence locals whose types cannot be narrowed by a use. */
const DECLARED_LOCALS = new WeakSet<object>();

/** Record that the block-local binding `def` has a declared type. */
export function markDeclaredLocal(def: object): void {
  DECLARED_LOCALS.add(def);
}

/** Whether the block-local binding `def` has a declared type. */
export function isDeclaredLocal(def: object): boolean {
  return DECLARED_LOCALS.has(def);
}

/** The variables of a block or a program that are declared with a type, that
 * have an initial value and that no `Assign` of the block writes: `true` when
 * the initial value is a function, `false` when it is not. The declared type
 * can be wider than a function type (`let f: any = (x) => x`), and the
 * variable has no value while the block is made canonical. The first write of
 * a variable of a program removes its entry
 * (`forgetProgramVariableStatements()`): its value, or the absence of one,
 * then answers. A restore point puts an entry back with its definition. */
const FUNCTION_HOLDERS = new WeakMap<object, boolean>();
registerDefinitionSideTable(FUNCTION_HOLDERS);

/** Record whether the variable `def` holds a function in the whole block that
 * declares it (see `FUNCTION_HOLDERS`). */
export function markFunctionHolder(def: object, holdsFunction: boolean): void {
  beforeDefinitionWrite(def);
  FUNCTION_HOLDERS.set(def, holdsFunction);
}

/** Whether `def` holds a function in the whole block that declares it, or
 * `undefined` when the block does not tell it (see `FUNCTION_HOLDERS`). */
export function isFunctionHolder(def: object): boolean | undefined {
  return FUNCTION_HOLDERS.get(def);
}

/**
 * The block locals that hold one function literal for the whole block, and
 * the signature of that literal once its `Declare` is canonical.
 *
 * Such a local has one `let` with a function literal as its value and no
 * type (`let h = (x, y) => x - y`), and no `Assign` of the block writes it.
 * Its type is `function` (`initializeLocalContract()`), which gives no
 * parameter names. Because no statement gives it another function, a named
 * call of it (`h(y: 2, x: 10)`) is matched against the parameter names of the
 * literal (`valueCalleeSignature()`). The value of the map is `undefined`
 * until the `Declare` is canonical. A restore point puts an entry back with
 * its definition.
 *
 * A function statement of a block whose literal writes no type, and that no
 * `Assign` of the block writes, is such a local too: its type is `function`,
 * and the signature is recorded when the block declares it, from the
 * parameter names of the literal, so that a named call in the body of the
 * literal also finds them.
 */
const SINGLE_FUNCTION_LOCALS = new WeakMap<object, Type | undefined>();
registerDefinitionSideTable(SINGLE_FUNCTION_LOCALS);

/** Record that the block local `def` holds one function literal for the
 * whole block (see `SINGLE_FUNCTION_LOCALS`). */
export function markSingleFunctionLocal(def: object): void {
  beforeDefinitionWrite(def);
  SINGLE_FUNCTION_LOCALS.set(def, undefined);
}

/** Record `signature`, the type of the function literal of the local `def`,
 * when `markSingleFunctionLocal()` marked `def`. */
export function recordSingleFunctionSignature(
  def: object,
  signature: Type
): void {
  if (!SINGLE_FUNCTION_LOCALS.has(def)) return;
  beforeDefinitionWrite(def);
  SINGLE_FUNCTION_LOCALS.set(def, signature);
}

/** The signature that `recordSingleFunctionSignature()` recorded for `def`,
 * or `undefined`. */
export function singleFunctionSignature(def: object): Type | undefined {
  return SINGLE_FUNCTION_LOCALS.get(def);
}

/**
 * The block locals that a function statement declares with the signature
 * that its literal writes (`writtenSignatureOf()`, `control-structures.ts`).
 * The value of such a local is a function value, which a positional call
 * with fewer arguments than its parameters curries. So the call is checked
 * against the parameters that it supplies, as the call of a local function
 * that writes no type, not against the whole signature, as the call of a
 * local whose signature a `let` declares. A restore point puts an entry back
 * with its definition.
 */
const FUNCTION_STATEMENT_LOCALS = new WeakSet<object>();
registerDefinitionSideTable(FUNCTION_STATEMENT_LOCALS);

/** Record that a function statement declares the block local `def` with the
 * signature that its literal writes (see `FUNCTION_STATEMENT_LOCALS`). */
export function markFunctionStatementLocal(def: object): void {
  beforeDefinitionWrite(def);
  FUNCTION_STATEMENT_LOCALS.add(def);
}

/** Whether `markFunctionStatementLocal()` recorded `def`. */
export function isFunctionStatementLocal(def: object): boolean {
  return FUNCTION_STATEMENT_LOCALS.has(def);
}

/**
 * The value definitions with which the engine binds a local: a function
 * argument, a captured index of a closure, or the value of a `Declare`
 * statement that is not subject to the default-`!scope` ceiling.
 *
 * `ce.declare(id, { value: literal })` refuses a function literal that writes
 * outside itself and states no effects (`docs/EFFECTS-MODEL.md`, "Scope is
 * opt-in"), because a host or a program names that definition. A local is not
 * such a definition: an argument can be a writer closure, and a closure can
 * change a local of its enclosing block. The scope of the declaration does not
 * show which case applies, because a host can also declare in a nested scope.
 * So the engine marks the definition object that it passes to `ce.declare()`.
 * A weak set keeps no definition alive.
 */
const LOCAL_BINDING_DEFINITIONS = new WeakSet<object>();

/** Record that `def` binds a local, and return it: the declaration of `def`
 * does not enforce the default-`!scope` ceiling. */
export function markLocalBinding<T extends object>(def: T): T {
  LOCAL_BINDING_DEFINITIONS.add(def);
  return def;
}

/** Whether `def` was given to `markLocalBinding()`. */
export function isLocalBinding(def: object): boolean {
  return LOCAL_BINDING_DEFINITIONS.has(def);
}

/** The bindings that `markAssignedLocal()` recorded. */
const ASSIGNED_LOCALS = new WeakSet<object>();
registerDefinitionSideTable(ASSIGNED_LOCALS);

/** Record that an `Assign` writes the binding `target`: an `Assign` to
 * the name was canonicalized against it, at any depth of the block that
 * declares it (a loop body, a nested function). */
export function markAssignedLocal(target: object): void {
  beforeDefinitionWrite(target);
  ASSIGNED_LOCALS.add(target);
}

/** Whether `markAssignedLocal()` recorded `target`. */
export function isAssignedLocal(target: object): boolean {
  return ASSIGNED_LOCALS.has(target);
}

/** The parameters that `markAssignedParameter()` recorded. */
const ASSIGNED_PARAMETERS = new WeakSet<object>();
registerDefinitionSideTable(ASSIGNED_PARAMETERS);

/** Record that `def` is a parameter of a function literal that the body of
 * the literal assigns, and that has no type annotation. Its type is
 * `unknown` for good, and its value after the assignment can be a list. */
export function markAssignedParameter(def: object): void {
  beforeDefinitionWrite(def);
  ASSIGNED_PARAMETERS.add(def);
}

/** Whether `markAssignedParameter()` recorded `def`. */
export function isAssignedParameter(def: object): boolean {
  return ASSIGNED_PARAMETERS.has(def);
}

/** The variables that `markOpenIterationVariable()` recorded. */
const OPEN_ITERATION_VARIABLES = new WeakSet<object>();
registerDefinitionSideTable(OPEN_ITERATION_VARIABLES);

/** Record that `def` is the index of a comprehension or a loop over a
 * collection of unknown element type. Its type is `unknown` for good, and
 * the collection can give it a list. `_fixedInitializationType` alone does
 * not say this: a value row of a Document has that flag too, and a row of
 * type `unknown` is read as a free symbol (`c = a`). */
export function markOpenIterationVariable(def: object): void {
  beforeDefinitionWrite(def);
  OPEN_ITERATION_VARIABLES.add(def);
}

/** Whether `markOpenIterationVariable()` recorded `def`. */
export function isOpenIterationVariable(def: object): boolean {
  return OPEN_ITERATION_VARIABLES.has(def);
}
