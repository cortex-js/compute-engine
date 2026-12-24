import type { ComputeEngine } from '../compute-engine.js';
import type { MathJsonExpression } from '../math-json/types.js';
import { isSubtype } from '../common/type/subtype.js';
import { genericRuntimeConformance } from '../compute-engine/boxed-expression/boxed-function.js';
import { inLiteralScope } from '../compute-engine/boxed-expression/call-result-type.js';
import { DefinitionRestorePoint } from '../compute-engine/boxed-expression/definition-restore-point.js';
import {
  functionLiteralParameterName,
  functionLiteralParameterType,
  isDestructuringParameter,
  isRestParameter,
} from '../compute-engine/boxed-expression/function-literal.js';
import { provisionalRegistryRollbackPoint } from '../compute-engine/boxed-expression/provisional-application.js';
import {
  isDictionary,
  isFunction,
  isString,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { userFunctionLiteral } from '../compute-engine/boxed-expression/utils.js';
import { isLibraryOperator } from '../compute-engine/library-shadowing.js';
import { substituteParameters } from '../compute-engine/symbolic/derivative.js';
import type { ErrorFrameRef } from './error-location.js';

type BoxedExpr = ReturnType<ComputeEngine['box']>;

/** Why the evaluation of an expression always fails. */
export type FailureCause = {
  error: MathJsonExpression;
  boxedError: BoxedExpr;
  /** The call that refuses its argument. `undefined` when it is not known, or
   * when several calls fail with the same description. */
  frame?: ErrorFrameRef;
  /** The call refuses a list. The run can map the call over the list, and its
   * value is then a list that holds the error. */
  refusesList?: boolean;
};

/** The library operators whose call succeeds when each operand has a value,
 * whatever its type. */
const TOTAL_OPERATORS = ['Equal', 'NotEqual'];

/** The library operators whose call succeeds when each operand is a number,
 * and those that need real numbers. */
const NUMERIC_OPERATORS = [
  'Add',
  'Multiply',
  'Negate',
  'Divide',
  'Power',
  'Sqrt',
  'Ln',
];
const REAL_OPERATORS = ['Less', 'LessEqual', 'Greater', 'GreaterEqual'];

/** The most calls whose bodies one search reads. It ends the search of a
 * recursive function, and of functions that each make several calls. */
const MAX_CALLS = 32;

/** The most nodes that one search visits. A subexpression that is shared is
 * visited once for each place it is in. */
const MAX_NODES = 10_000;

type Search = { calls: number; nodes: number };

/** The errors that every evaluation of an expression gives. Empty when the
 * evaluation is known to succeed, and `undefined` when neither is known. */
type Failures = FailureCause[] | undefined;

/**
 * The error that the evaluation of `value`, a valid expression whose static
 * type is `error`, gives, found without an evaluation. The arguments of a call
 * of a user function are put in its body, and the canonical form of the body
 * then holds the error: with `function h(v) { ln(v) }`, `h("a")` is
 * `Ln(Error(…, "a"))`.
 *
 * `undefined` when the cause is not certain: no error is found, the errors
 * found have different descriptions, or a part that runs before the error can
 * fail for another reason. In `length(v) + ln(w)`, the types do not tell
 * whether `length(v)` fails first. `describe` gives the description of an
 * error.
 */
export function failureCause(
  ce: ComputeEngine,
  value: BoxedExpr,
  describe: (error: MathJsonExpression) => string
): FailureCause | undefined {
  // The canonical form of a body can infer the type of a name of an argument,
  // which must not change the check of the next statements.
  const definitions = new DefinitionRestorePoint(ce);
  const finishRegistry = provisionalRegistryRollbackPoint(ce);
  definitions.open();
  try {
    const causes = failuresOf(ce, value, { calls: 0, nodes: 0 });
    if (causes === undefined || causes.length === 0) return undefined;
    const [first] = causes;
    const description = describe(first.error);
    if (causes.some((x) => describe(x.error) !== description)) return undefined;
    const sameCall = causes.every(
      (x) =>
        x.frame?.name === first.frame?.name &&
        x.frame?.index === first.frame?.index
    );
    return sameCall ? first : { ...first, frame: undefined };
  } finally {
    const restored = definitions.recorded;
    try {
      definitions.restore();
    } finally {
      finishRegistry('restore');
      if (restored) ce._noteStateEvent({ kind: 'binding-repair' });
    }
  }
}

function failuresOf(
  ce: ComputeEngine,
  expr: BoxedExpr,
  search: Search
): Failures {
  search.nodes += 1;
  if (search.nodes > MAX_NODES) return undefined;
  if (isDictionary(expr)) return failuresOfElements(ce, expr.values, search);
  // The value of a name whose type is not known can be an error. The read of a
  // variable that a statement of the program sets fails when it has no value
  // yet (`let z: number`), which the check does not know.
  if (isSymbol(expr))
    return expr.type.isUnknown ||
      isSubtype('error', expr.type.type) ||
      expr.valueDefinition?._requiresInitialization === true
      ? undefined
      : [];
  // A store-backed list holds numbers only, and reading its `ops` would box
  // every element.
  if (!isFunction(expr) || expr._numericStore !== undefined) return [];

  switch (expr.operator) {
    case 'Error':
      return [{ error: expr.json, boxedError: expr }];
    case 'Function':
      return [];
    case 'Block':
      // A block ends at the first statement that fails, but it continues after
      // a statement whose value is a list that holds an error.
      for (const [i, statement] of expr.ops.entries()) {
        const found = failuresOf(ce, statement, search);
        if (found === undefined) return undefined;
        if (i < expr.nops - 1 && found.some((x) => x.refusesList))
          return undefined;
        if (found.length > 0) return found;
      }
      return [];
    case 'Declare':
      return failuresOfDeclaration(ce, expr.ops, search);
    case 'Assign':
      return failuresOfStore(
        ce,
        expr.ops[1],
        isSymbol(expr.ops[0]) ? expr.ops[0].type.type : 'unknown',
        search
      );
    case 'If':
      return failuresOfConditional(ce, expr.ops, search);
    case 'Pipe':
      return failuresOfPipe(ce, expr, search);
  }

  const isOneOf = (names: string[]) =>
    names.some((name) => isLibraryOperator(expr, name));
  // A list, a tuple, or a lazy collection such as `1..v`.
  if (
    expr.operatorDefinition?.collection !== undefined ||
    isLibraryOperator(expr, 'KeyValuePair')
  )
    return failuresOfElements(ce, expr.ops, search);
  const isTotal = isOneOf(TOTAL_OPERATORS);
  const isNumeric = isOneOf(NUMERIC_OPERATORS);
  const isReal = isOneOf(REAL_OPERATORS);
  // An operator that holds its operands can skip one of them.
  if (
    expr.operatorDefinition?.lazy === true &&
    !isTotal &&
    !isNumeric &&
    !isReal
  )
    return undefined;

  const inOperands = failuresOfAll(
    ce,
    expr.ops.filter((x) => x.operator !== 'Error'),
    search
  );
  if (inOperands === undefined) return undefined;
  const failures = [...refusalsOf(ce, expr), ...inOperands];
  if (failures.length > 0) return failures;
  if (expr.type.type === 'error') return failuresOfCall(ce, expr, search);
  const operandType = isNumeric ? 'number' : 'real';
  return isTotal ||
    ((isNumeric || isReal) &&
      expr.ops.every((x) => isSubtype(x.type.type, operandType)))
    ? []
    : undefined;
}

function failuresOfAll(
  ce: ComputeEngine,
  exprs: ReadonlyArray<BoxedExpr>,
  search: Search
): Failures {
  const result: FailureCause[] = [];
  for (const expr of exprs) {
    const found = failuresOf(ce, expr, search);
    if (found === undefined) return undefined;
    result.push(...found);
  }
  return result;
}

/** The failures of a collection or a dictionary made from `exprs`. When one of
 * them fails, the collection is a value that holds an error, and the evaluation
 * continues after it: the cause can be another one. */
function failuresOfElements(
  ce: ComputeEngine,
  exprs: ReadonlyArray<BoxedExpr>,
  search: Search
): Failures {
  return failuresOfAll(ce, exprs, search)?.length === 0 ? [] : undefined;
}

/** The failures of a write of `value` to a name of the type `type`. */
function failuresOfStore(
  ce: ComputeEngine,
  value: BoxedExpr,
  type: Parameters<typeof isSubtype>[1],
  search: Search
): Failures {
  const found = failuresOf(ce, value, search);
  if (found === undefined || found.length > 0) return found;
  return type !== 'unknown' && isSubtype(value.type.type, type)
    ? []
    : undefined;
}

function failuresOfDeclaration(
  ce: ComputeEngine,
  ops: ReadonlyArray<BoxedExpr>,
  search: Search
): Failures {
  const attributes = ops.find((x) => isDictionary(x));
  const value = isDictionary(attributes) ? attributes.get('value') : undefined;
  if (value === undefined) return [];
  const type = ops[1];
  return isString(type)
    ? failuresOfStore(ce, value, ce.type(type.string).type, search)
    : failuresOf(ce, value, search);
}

function failuresOfConditional(
  ce: ComputeEngine,
  ops: ReadonlyArray<BoxedExpr>,
  search: Search
): Failures {
  const [condition, ...branches] = ops;
  // The run does not refuse a condition as the check of the statement does,
  // and a list of booleans selects element by element.
  if (condition.operator === 'Error') return undefined;
  const ofCondition = failuresOf(ce, condition, search);
  if (ofCondition === undefined || ofCondition.length > 0) return ofCondition;
  if (!isSubtype(condition.type.type, 'boolean')) return undefined;
  const ofBranches = branches.map((x) => failuresOf(ce, x, search));
  if (ofBranches.every((x) => x?.length === 0)) return [];
  // With no `else`, the evaluation can skip the only branch.
  if (branches.length < 2) return undefined;
  const result: FailureCause[] = [];
  for (const found of ofBranches) {
    if (found === undefined || found.length === 0) return undefined;
    result.push(...found);
  }
  return result;
}

/** The stage of a pipe is not canonical, so the call that the pipe makes is
 * read in its place. */
function failuresOfPipe(
  ce: ComputeEngine,
  expr: BoxedExpr,
  search: Search
): Failures {
  if (!isFunction(expr) || expr.nops !== 2) return undefined;
  const [topic, stage] = expr.ops;
  const ofTopic = failuresOf(ce, topic, search);
  if (ofTopic === undefined || ofTopic.length > 0) return ofTopic;
  const call = (
    ce._pipeFunctionStageAsCall(topic, stage) ??
    ce._pipeStageAsCall(topic, stage)
  )?.call;
  return call === undefined || call.operator === 'Pipe'
    ? undefined
    : failuresOf(ce, call, search);
}

/** The failures of the call `expr`, whose type is `error` and whose operands
 * have a value: they are in the body of the function. */
function failuresOfCall(
  ce: ComputeEngine,
  expr: BoxedExpr,
  search: Search
): Failures {
  if (!isFunction(expr)) return undefined;
  const applied = expr.operator === 'Apply';
  const literal = applied ? expr.ops[0] : userFunctionLiteral(expr);
  const args = applied ? expr.ops.slice(1) : expr.ops;
  if (!isFunction(literal, 'Function')) return undefined;
  const parameters = literal.ops.slice(1);
  if (parameters.length !== args.length) return undefined;
  const map: Record<string, BoxedExpr> = Object.create(null);
  for (const [i, p] of parameters.entries()) {
    if (isRestParameter(p) || isDestructuringParameter(p)) return undefined;
    // The call can refuse an argument that is outside the declared type.
    const type = functionLiteralParameterType(p);
    if (type !== undefined && !isSubtype(args[i].type.type, type))
      return undefined;
    map[functionLiteralParameterName(p)] = args[i];
  }
  search.calls += 1;
  if (search.calls > MAX_CALLS) return undefined;
  return inLiteralScope(ce, literal, () =>
    failuresOf(ce, substituteParameters(ce, literal.ops[0], map), search)
  );
}

/**
 * The refusals of the operands of `call` that are an `Error`. The check of
 * `Ln` as written names its parameter `number`, and the check of `Ln` when it
 * runs names the declared type (`complex | infinity`). When the second check
 * applies and refuses an operand, its error is the one that the run gives.
 */
function refusalsOf(ce: ComputeEngine, call: BoxedExpr): FailureCause[] {
  if (!isFunction(call)) return [];
  const refusals: FailureCause[] = [];
  call.ops.forEach((x, i) => {
    if (isFunction(x, 'Error'))
      refusals.push({
        error: x.json,
        boxedError: x,
        frame: { name: call.operator, index: i + 1 },
        refusesList: x.nops === 2 && isSubtype(x.ops[1].type.type, 'list'),
      });
  });
  if (refusals.length === 0) return refusals;
  const atRun = genericRuntimeConformance(
    ce,
    call.operatorDefinition,
    call.ops.map((x) => (isFunction(x, 'Error') && x.nops === 2 ? x.ops[1] : x))
  );
  if (!isFunction(atRun, 'Error')) return refusals;
  return [{ ...refusals[0], error: atRun.json, boxedError: atRun }];
}
