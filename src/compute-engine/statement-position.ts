import type {
  Expression,
  BoxedDefinition,
  IComputeEngine as ComputeEngine,
} from './global-types.js';
import type { DeclarationOrigin } from '../common/type/types.js';
import { isFunction, isSymbol } from './boxed-expression/type-guards.js';

// The canonical forms of a statement operand, and the position of the
// statement that is canonicalized now. A statement operand is an operand
// that the operator's definition declares with the `statement` role (the
// `operands` handler): a statement of a `Block`, a branch of an `If`, the
// body of a `Loop`. This module imports only the type guards, so that the
// boxing code (`box.ts`), which canonicalizes the statement operands of an
// operator without a `canonical` handler, the handlers of the control
// structures and the symbol code can all import it.

/**
 * The number of branches and loop bodies that are canonicalized now inside
 * the innermost function body (or inside the top level when no function
 * body is canonicalized). A function body starts a new count of branches.
 *
 * Canonicalization is synchronous, so a count shared by all the engines is
 * sufficient: no other canonicalization can start between the start and the
 * end of the canonicalization of a branch.
 */
let branchDepth = 0;
const savedBranchDepths: number[] = [];

/**
 * The number of blocks and function literal bodies whose statements are
 * canonicalized now (`enterBody()`). An assignment there writes a variable
 * that a scope declares, and never declares one.
 */
let bodyDepth = 0;
const bodyBranchDepths: number[] = [];

/**
 * Call when the canonicalization of the body of a function literal starts
 * (`canonicalFunctionLiteralArguments()`, `function-utils.ts`), and call
 * `exitFunctionBody()` when it ends, also when it throws. The body is not
 * in a branch, also when the literal is written in one. The term of a
 * `Comprehension` and the body of a `Sum` or a `Product` use the same pair
 * of calls: they are evaluated once for each element.
 */
export function enterFunctionBody(): void {
  savedBranchDepths.push(branchDepth);
  branchDepth = 0;
}

/** See `enterFunctionBody()`. */
export function exitFunctionBody(): void {
  branchDepth = savedBranchDepths.pop() ?? 0;
}

/** For each function literal whose body is canonicalized now, the outermost
 * first, the number of blocks that enclose it (`bodyDepth`). */
const literalBodyDepths: number[] = [];

/** `enterFunctionBody()`, for the body of a function literal. */
export function enterLiteralBody(): void {
  enterFunctionBody();
  literalBodyDepths.push(bodyDepth);
}

/** See `enterLiteralBody()`. */
export function exitLiteralBody(): void {
  literalBodyDepths.pop();
  exitFunctionBody();
}

/**
 * True while the body of a function literal that can be a closure is
 * canonicalized: a literal inside another literal, or inside a block of the
 * program. The function that it gives can read parameters and locals.
 */
export function isInClosure(): boolean {
  const [programDepth, , , literals] = programPosition ?? [0, 0, 0, 0];
  return (
    literalBodyDepths.length > literals + 1 ||
    literalBodyDepths[literals] > programDepth
  );
}

/**
 * Call when the canonicalization of the statements of a block starts, and
 * call `exitBody()` when it ends, also when it throws. A statement of the
 * block is not in a branch, also when the block is in one.
 */
export function enterBody(): void {
  bodyDepth += 1;
  bodyBranchDepths.push(branchDepth);
  branchDepth = 0;
}

/** See `enterBody()`. Call it only after a call of `enterBody()`. */
export function exitBody(): void {
  if (bodyDepth > 0) bodyDepth -= 1;
  branchDepth = bodyBranchDepths.pop() ?? 0;
}

/**
 * Call when the canonicalization of a branch of an `If` or a `Which`, or of
 * the body of a loop, starts, and call `exitBranch()` when it ends, also
 * when it throws. A branch at the top level (an `If` that the host boxes
 * alone, a statement of an Epsil program) is counted as a branch in a
 * block is.
 */
function enterBranch(): void {
  branchDepth += 1;
}

/** See `enterBranch()`. Call it only after a call of `enterBranch()`. */
function exitBranch(): void {
  if (branchDepth > 0) branchDepth -= 1;
}

/**
 * True while a branch of a conditional or the body of a loop is
 * canonicalized, in the innermost block or function body
 * (`enterBranch()`). A `Declare` there is the static error
 * `declaration-below-statement`: a local is declared by a statement of a
 * block or of a function body.
 */
export function isInBranch(): boolean {
  return branchDepth > 0;
}

/**
 * True while a statement of a block, of a branch or of a loop body is
 * canonicalized (`enterBody()`, `enterBranch()`), or the body of a function
 * literal (`enterFunctionBody()`). An
 * assignment there to a name that no scope declares is the static error
 * `assignment-to-undeclared-variable`: the name must be declared, with a
 * `Declare` statement of the block or of an enclosing scope.
 */
export function isInBodyOrBranch(): boolean {
  return bodyDepth > 0 || branchDepth > 0 || savedBranchDepths.length > 0;
}

/** The syntactic position of a direct Program statement during boxing. */
let programPosition: readonly number[] | undefined;
/** What `withProgramStatement()` tells of a statement. */
type ProgramStatement = {
  /** Whether it is the first statement of the program. */
  isFirst: boolean;
  /** Whether it gives a function literal to a name before any statement of
   * the program writes a variable: a write derives the literal again
   * (`provisional-application.ts`) only when the definition exists. */
  isDerivedAgain: boolean;
  /** The name that it declares. */
  declares: string | undefined;
};
let programStatement: ProgramStatement | undefined;
export function withProgramStatement<T>(
  fn: () => T,
  statement: ProgramStatement
): T {
  const saved = programPosition;
  const savedStatement = programStatement;
  programPosition = [
    bodyDepth,
    branchDepth,
    savedBranchDepths.length,
    literalBodyDepths.length,
  ];
  programStatement = statement;
  try {
    return fn();
  } finally {
    programPosition = saved;
    programStatement = savedStatement;
  }
}
/**
 * True while the part of a program that is canonicalized now reads the
 * variable `name` as it is now, whatever the statements before it do:
 *
 * - a part of the first statement, outside the blocks, the branches and the
 *   function literals that the statement holds;
 * - the function literal that the statement gives to a name, when it is
 *   derived again after each write of `name`. The initial value of `name`
 *   itself is not.
 */
export function readsPresentValue(name: string): boolean {
  if (programPosition === undefined || programStatement === undefined)
    return false;
  const isInLiteral = literalBodyDepths.length > programPosition[3];
  if (isInLiteral)
    return (
      programStatement.isDerivedAgain && programStatement.declares !== name
    );
  return programStatement.isFirst && isProgramStatement();
}
/** True while a statement of a program, or a part of one at any depth, is
 * canonicalized. A statement that runs before it can still change the
 * variables that it reads. */
export function isInProgramStatement(): boolean {
  return programPosition !== undefined;
}
export function isProgramStatement(): boolean {
  return (
    programPosition !== undefined &&
    programPosition[0] === bodyDepth &&
    programPosition[1] === branchDepth &&
    programPosition[2] === savedBranchDepths.length
  );
}

/**
 * The names that a function definition statement (`DefineFunction`, the
 * Epsil `function f(…) { … }` or `f(x) = …`) defines in the statement list
 * of the `Declare` statement that is canonicalized now, or `undefined` when
 * no `Declare` statement is canonicalized as a direct statement of a list.
 */
let pairedFunctionNames: ReadonlySet<string> | undefined;

/**
 * Canonicalize the `Declare` statement of a statement list in `fn`, with
 * `names` the names that the function definition statements of the same
 * list define (`isPairedFunctionSignature()`).
 *
 * A `Declare` without a value is valid only when its type is a function
 * type and a function definition statement of the same name is in the same
 * statement list: the definition gives the name its value from the start of
 * the list, so the `Declare` only gives the signature of the function. The
 * pairing is by name within one list, never with a definition of an
 * enclosing list. Call this function only around the canonicalization of a
 * direct statement of the list: a `Declare` nested in another statement (a
 * branch) is in another list, and does not see the names.
 */
export function withPairedFunctionNames<T>(
  names: ReadonlySet<string>,
  fn: () => T
): T {
  const saved = pairedFunctionNames;
  pairedFunctionNames = names;
  try {
    return fn();
  } finally {
    pairedFunctionNames = saved;
  }
}

/**
 * Take the names of `withPairedFunctionNames()` for the `Declare` that is
 * canonicalized now, and clear them, so that a `Declare` canonicalized
 * inside its operands does not see them. Returns `undefined` when the
 * `Declare` is not a direct statement of a list.
 */
export function takePairedFunctionNames(): ReadonlySet<string> | undefined {
  const names = pairedFunctionNames;
  pairedFunctionNames = undefined;
  return names;
}

/**
 * The canonical form of `op`, a branch of an `If` or a `Which`, the body of
 * a loop, or another statement operand that the operator runs zero, one or
 * several times (`enterBranch()`). With `statement` false, `op` is a value
 * position (a value of a `Which`), where a bare `Break` is not refused.
 */
export function canonicalBranch(
  ce: ComputeEngine,
  op: Expression,
  statement = true
): Expression {
  enterBranch();
  try {
    return statement ? canonicalStatement(ce, op) : op.canonical;
  } finally {
    exitBranch();
  }
}

/**
 * Canonicalize an expression in **statement position** (a `Block` operand, an
 * `If` branch, or a `Loop` body). A bare *symbol* `Break`/`Continue` (as
 * opposed to the function forms `Break()`/`Continue()`) is almost certainly a
 * mistake: the control-flow dispatch in `evaluateStatements`/`runLoop` only
 * recognizes the function form, so a bare symbol would silently canonicalize
 * to an ordinary variable reference. Flag it as an error instead. Bare
 * `Return` is intentionally left alone.
 */
export function canonicalStatement(
  ce: ComputeEngine,
  op: Expression
): Expression {
  if (isSymbol(op) && (op.symbol === 'Break' || op.symbol === 'Continue'))
    return ce.error(
      `\`${op.symbol}\` must be written as a function: \`${op.symbol}()\``,
      op.symbol
    );
  return op.canonical;
}

let programBatchCounter = 0;
/** Shared statement-declaration origin for direct Programs and Epsil routes. */
export function nextProgramBatchId(): number {
  return ++programBatchCounter;
}

/**
 * The origin of a declaration made by a host call (`ce.declareType()`,
 * `ce.declareProtocol()`): the call is a compilation unit of its own, as a
 * program of one statement is, so it has a new batch and a new statement
 * identity. It never collides with a statement of a program, also of a
 * program that runs while the host call is made.
 */
export function hostDeclarationOrigin(): DeclarationOrigin {
  return { batch: nextProgramBatchId(), statementId: {} };
}

/** The operators of the declaration statements that a `Program` records
 * (`recordProgramDeclaration()`). */
const DECLARATION_STATEMENTS: ReadonlySet<string> = new Set([
  'DeclareType',
  'DeclareSumType',
  'DeclareProtocol',
  'DeclareConformance',
  'DefineFunction',
]);

/**
 * The declaration statements of the running programs: the raw first operand
 * of each statement (the name, or the target of a conformance), with the
 * batch of the program that owns it.
 *
 * The raw first operand is the identity of a statement: boxing does not
 * intern raw operands, so two statements, also two identical ones, hold two
 * different objects, and the canonical handler of a declaration passes the
 * same object to the canonical form that the evaluate handler reads.
 */
const programDeclarations = new WeakMap<object, number>();

/**
 * Record `statement`, a direct statement of a `Program` that runs in
 * `batch`, when it is a declaration. Called by the `Program` before it
 * canonicalizes the statement and before it evaluates it. A `Typed`
 * statement records the statement it holds.
 */
export function recordProgramDeclaration(
  statement: Expression,
  batch: number | undefined
): void {
  if (batch === undefined) return;
  const op = isFunction(statement, 'Typed') ? statement.op1 : statement;
  if (!isFunction(op) || !DECLARATION_STATEMENTS.has(op.operator)) return;
  const anchor = op.ops[0];
  if (anchor !== undefined) programDeclarations.set(anchor, batch);
}

/**
 * True when `anchor`, the raw first operand of a declaration, is the
 * operand of a direct statement of the program that runs now (the batch of
 * the engine). A declaration boxed outside a program, nested in a block or
 * a function body, or boxed again by a handler while a program runs, is not
 * one.
 */
export function isProgramDeclaration(
  ce: ComputeEngine,
  anchor: Expression | undefined
): boolean {
  const batch = ce._epsilBatchId;
  return (
    anchor !== undefined &&
    batch !== undefined &&
    programDeclarations.get(anchor) === batch
  );
}

let programInitializerOuters: ReadonlyMap<string, BoxedDefinition> | undefined;
export function withProgramInitializerOuters<T>(
  bindings: ReadonlyMap<string, BoxedDefinition>,
  fn: () => T
): T {
  const saved = programInitializerOuters;
  programInitializerOuters = bindings;
  try {
    return fn();
  } finally {
    programInitializerOuters = saved;
  }
}
export function programInitializerOuter(
  name: string
): BoxedDefinition | undefined {
  return programInitializerOuters?.get(name);
}

/** Prior caller bindings of a declaration whose Program hoisted a replacement. */
const programDeclarationPrevious = new WeakMap<
  Expression,
  ReadonlyMap<string, BoxedDefinition | undefined>
>();
export function noteProgramDeclarationPrevious(
  target: Expression,
  previous: ReadonlyMap<string, BoxedDefinition | undefined>
): void {
  programDeclarationPrevious.set(target, previous);
}
export function priorProgramDeclaration(
  target: Expression | undefined
): ReadonlyMap<string, BoxedDefinition | undefined> | undefined {
  return target === undefined
    ? undefined
    : programDeclarationPrevious.get(target);
}

/** The authored positions of a Program's canonical statements. */
const programSourceOrders = new WeakMap<Expression, readonly number[]>();
export function noteProgramSourceOrder(
  program: Expression,
  order: readonly number[]
): void {
  programSourceOrders.set(program, order);
}
export function programSourceOrder(program: Expression): readonly number[] {
  return (
    programSourceOrders.get(program) ??
    (isFunction(program) ? program.ops.map((_, i) => i) : [])
  );
}
