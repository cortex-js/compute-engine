import { parseType } from '../../common/type/parse.js';
import { provablyDisjoint } from '../../common/type/subtype.js';
import type { Expression, FunctionInterface } from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { flatLimitsSpan, parenthesizedTupleOperands } from './binding-sites.js';
import { isWaitingCall } from './named-variable.js';
import { isVariableRequest, quotationOperator } from './operand-evaluation.js';
import {
  type FormulaHead,
  formulaNameRequest,
  formulaOrder,
  formulaSpecs,
  isConstructedQuotation,
  isConstructedRule,
  isFormulaClause,
  isFormulaHead,
  isSolverHead,
  readsFormulaName,
  solverDomain,
  variableItems,
  quotationArgument,
  quotationRequests,
} from './quotation.js';
import { isFunction, isSymbol } from './type-guards.js';

export const PIPE_RULE_TYPE = parseType(
  'expression<Rule> | collection<expression<Rule>>'
);

interface QuotationReads extends Iterable<Expression> {
  /** A symbolic formula also contributes mathematical free variables. */
  readonly formula?: FormulaHead;
  /** The function that the operator calls, when its formula is one. Its body is read;
   * the effects on the locals of the function stay in it. */
  readonly literal?: Expression & FunctionInterface;
  /** A replacement can call these predicates in addition to producing them. */
  readonly predicates?: readonly Expression[];
  /** A computed rule can supply code that the analysis cannot inspect. */
  readonly unknownRules?: boolean;
}

type ReplacementReference = (pattern: Expression, rhs: Expression) => void;

/** The computations demanded by constructing or releasing a quote, or undefined
 * for an ordinary call. A splice reads its argument. Visiting the whole
 * ReleaseHold would charge construction for executing the spliced code. */
export function activeQuotationOperands(
  expr: Expression,
  reference?: ReplacementReference
): QuotationReads | undefined {
  let head = expr.operator;
  if (
    head !== 'Hold' &&
    head !== 'ReleaseHold' &&
    head !== 'IsSame' &&
    head !== 'CanonicalForm' &&
    head !== 'Rule' &&
    head !== 'ReplaceAll' &&
    head !== 'Pipe' &&
    !isFormulaHead(head) &&
    head !== 'Apply'
  )
    return undefined;
  if (!isFunction(expr)) return undefined;
  let start = 0;
  if (head === 'Apply') {
    const module = expr.op1;
    if (
      !isFunction(module, 'Module') ||
      module.nops !== 1 ||
      !isSymbol(module.op1)
    )
      return undefined;
    head = module.op1.symbol;
    start = 1;
  } else if (!isLibraryOperator(expr)) return undefined;

  if (head === 'Hold')
    return isConstructedQuotation(expr) ? [] : activeReads(expr.ops, start);
  if (head === 'ReleaseHold') {
    // The quotation is constructed in the enclosing scope before its
    // body runs. Even an escape under a Function reads the outer scope.
    const quote = quotationArgument(expr);
    if (!isFunction(quote) || quotationOperator(quote) !== 'Hold')
      return undefined;
    return [quote, quotationArgument(quote)];
  }
  if (head === 'IsSame') return activeReads(expr.ops, start);
  if (isFormulaHead(head)) {
    const pending = start !== 0 || !expr.isCanonical || isWaitingCall(expr);
    const body = expr.ops[start];
    return Object.assign(
      formulaReads(head, expr.ops, start, pending, reference !== undefined),
      {
        formula: head,
        literal:
          isFunction(body, 'Function') && body.has('Declare')
            ? body
            : undefined,
      } as const
    );
  }
  if (head === 'Rule') {
    // The deferred replacement and guard still close over names in the
    // enclosing scope, even though constructing a rule runs neither.
    return ruleReads(expr, start, false, reference);
  }
  if (head === 'Pipe') {
    // A dynamic provider can run a replacement or a guard we cannot see.
    // A named function keeps its ordinary application effects.
    const stage = expr.ops[start + 1];
    if (!stage) return undefined;
    if (isSymbol(stage)) {
      const def = stage.valueDefinition;
      if (
        def &&
        !def.type.matches('function') &&
        !provablyDisjoint(def.type.type, PIPE_RULE_TYPE)
      )
        return replacementReads(expr.ops, start, reference);
    }
    if (isFunction(stage)) {
      if (isLibraryOperator(stage, 'Rule') || isLibraryOperator(stage, 'List'))
        return replacementReads(expr.ops, start, reference);
      const def = expr.engine.lookupDefinition(stage.operator);
      if (def && 'operator' in def && !isLibraryOperator(stage)) {
        const sig = def.operator.signature.type;
        if (
          typeof sig === 'object' &&
          sig.kind === 'signature' &&
          (sig.args?.length ?? 0) <= stage.nops &&
          !provablyDisjoint(sig.result, PIPE_RULE_TYPE)
        )
          return replacementReads(expr.ops, start, reference);
      }
    }
    return undefined;
  }
  if (head === 'ReplaceAll')
    return replacementReads(expr.ops, start, reference);
  if (head !== 'CanonicalForm') return undefined;
  const input = expr.ops[start];
  if (!input) return undefined;
  if (quotationOperator(input) === 'Hold')
    return activeQuotationOperands(input, reference);
  if (isFunction(input) && quotationOperator(input) === 'Evaluate')
    return [quotationArgument(input)];
  return undefined;
}

/** The computations that the evaluation of the operator `head` runs: its formula, and
 * the names, orders, points and bounds, which are ordinary arguments of the caller. A
 * request for a name is active only until the call has been prepared (`pending`). */
export function* formulaReads(
  head: FormulaHead,
  ops: readonly Expression[],
  start: number,
  pending: boolean,
  references: boolean
): Iterable<Expression> {
  const body = ops[start];
  // The formula is evaluated, and a function runs as often as the operator needs. The
  // reference walk visits the formula in the scope of its variable.
  if (!references && body) yield isFunction(body, 'Function') ? body.op1 : body;
  if (
    pending &&
    isSymbol(body) &&
    readsFormulaName(head, start ? ops.slice(start) : ops)
  )
    yield body;
  if (head === 'JacobianMatrix' || isSolverHead(head)) {
    for (let i = start + 1; i < ops.length; i++) {
      for (const item of variableItems(head, ops[i])) {
        const domain = isSolverHead(head) ? solverDomain(item) : undefined;
        const name = domain?.op1 ?? item;
        if (pending && isFunction(name) && isVariableRequest(name))
          yield name.operator === 'Spread' ? name.op1 : quotationArgument(name);
        if (domain) yield* domain.ops.slice(1);
      }
    }
    return;
  }
  if (head === 'Limit' || head === 'Series') {
    // A point, direction or series order reads the caller even if it
    // mentions the variable bound by the formula.
    const args = start ? ops.slice(start) : ops;
    const variable = formulaSpecs(head, args).next().value;
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (i !== variable) {
        yield arg;
        continue;
      }
      const request = pending ? formulaNameRequest(head, arg) : undefined;
      if (isFunction(request)) yield quotationArgument(request);
      if (head === 'Limit' && isFunction(arg, 'To') && arg.nops === 2)
        yield arg.op2;
    }
    return;
  }
  for (let i = start + 1; i < ops.length; i++) {
    const spec = ops[i];
    const request = pending ? formulaNameRequest(head, spec) : undefined;
    if (isFunction(request)) yield quotationArgument(request);
    if (head === 'D') {
      const order = formulaOrder(spec);
      if (order) yield order;
      continue;
    }
    // Bounds are values. The reference walk already visits them in their
    // own scopes, including limits depending on an outer variable.
    if (isSymbol(spec) || request === spec) {
      const end = i + flatLimitsSpan(ops, i);
      if (!references) for (let j = i + 1; j < end; j++) yield ops[j];
      i = end - 1;
      continue;
    }
    if (references) continue;
    const clause =
      parenthesizedTupleOperands(spec) ??
      (isFormulaClause(head, spec) ? spec.ops : undefined);
    if (clause) {
      // Limits(0, upper) supplies two bounds and no explicit index.
      const implicit =
        clause.length === 2 &&
        !request &&
        !isSymbol(clause[0]) &&
        !isFunction(clause[0], 'Hold');
      for (let j = implicit ? 0 : 1; j < clause.length; j++) yield clause[j];
    } else if (!isFunction(spec, 'Hold')) yield spec;
  }
}

function* ruleReads(
  rule: Expression,
  start: number,
  applying: boolean,
  reference?: ReplacementReference
): Iterable<Expression> {
  if (!isFunction(rule)) return;
  const pattern = rule.ops[start];
  if (pattern && !isConstructedRule(rule)) yield* activeReads([pattern], 0);
  if (!applying && !reference) return;
  const rhs = rule.ops[start + 1];
  if (rhs && pattern && reference) reference(pattern, rhs);
  else if (rhs) yield rhs;
  const predicate = rule.ops[start + 2];
  if (predicate) yield predicate;
}

/** A replacement first constructs its target and patterns, then evaluates
 * the result. Without matching or executing rules, any part of the original
 * target can survive, and any replacement or predicate can run. */
function replacementReads(
  ops: readonly Expression[],
  start: number,
  reference?: ReplacementReference
): QuotationReads {
  const target = ops[start];
  if (!target) return [];
  const reads = [...activeReads([target], 0), target];
  const predicates: Expression[] = [];
  let unknownRules = false;
  const seen = new Set<Expression>();
  const provider = (op: Expression): void => {
    if (seen.has(op)) return;
    seen.add(op);
    if (isFunction(op)) {
      if (
        (op.operator === 'List' ||
          op.operator === 'Sequence' ||
          op.operator === 'Set') &&
        isLibraryOperator(op)
      ) {
        for (const member of op.ops) provider(member);
        return;
      }
      const qualified =
        isFunction(op, 'Apply') &&
        isFunction(op.op1, 'Module') &&
        op.op1.nops === 1 &&
        isSymbol(op.op1.op1, 'Rule');
      if (
        qualified ||
        isLibraryOperator(op, 'Rule') ||
        isLibraryOperator(op, 'To')
      ) {
        const offset = qualified ? 1 : 0;
        for (const arg of ruleReads(op, offset, true, reference))
          reads.push(arg);
        const predicate = op.ops[offset + 2];
        if (predicate) predicates.push(predicate);
        return;
      }
    }
    reads.push(op);
    unknownRules = true;
  };
  for (let i = start + 1; i < ops.length; i++) provider(ops[i]);
  return Object.assign(reads, { predicates, unknownRules });
}

function* activeReads(
  operands: readonly Expression[],
  start: number
): Iterable<Expression> {
  for (let i = start; i < operands.length; i++)
    for (const request of quotationRequests(operands[i], 'scan'))
      yield quotationArgument(request);
}
