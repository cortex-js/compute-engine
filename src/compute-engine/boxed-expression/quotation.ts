import type {
  BoxedDefinition,
  IComputeEngine as ComputeEngine,
  Expression,
  FunctionInterface,
} from '../global-types.js';
import { isLibraryOperator } from '../library-shadowing.js';
import {
  type DeclaredBinders,
  binderBoundAt,
  declaredBinders,
  flatLimitsSpan,
  parenthesizedTupleOperands,
} from './binding-sites.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import { isFunctionForm } from './function-form.js';
import { isWaitingCall } from './named-variable.js';
import { isFunctionSymbolName } from './implicit-variable-rule.js';
import {
  functionLiteralParameterName,
  functionLiteralParameterNames,
  isFunctionLiteralParameter,
} from './function-literal.js';
import {
  declarationReadsOuterNames,
  statementDeclaredNames,
  typedStatement,
} from './tuple-pattern.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from './type-guards.js';
import {
  isForcedOperand,
  isVariableRequest,
  quotationOperator,
} from './operand-evaluation.js';

// A host-supplied quotation is data, even when its contents resemble source.
const constructed = new WeakSet<Expression>();

export function markConstructedQuotation(value: Expression): Expression {
  constructed.add(value);
  return value;
}

export function isConstructedQuotation(value: Expression): boolean {
  return value.operator === 'Hold' && constructed.has(value);
}

/** A stored rule keeps the prepared pattern even if it still contains
 * literal escape syntax from a splice. Its other operands remain live. */
export function markConstructedRule(rule: Expression): Expression {
  constructed.add(rule);
  return rule;
}

export function isConstructedRule(rule: Expression): boolean {
  return rule.operator === 'Rule' && constructed.has(rule);
}

export function preserveConstruction(
  source: Expression,
  copy: Expression
): void {
  if (source.operator !== copy.operator) return;
  if (constructed.has(source)) constructed.add(copy);
}

/** Positions owned by an inner quotation. Control flow alone (If, Loop)
 * does not introduce a quotation. Indices exclude a qualified callee. */
export function isQuotedOperand(head: string, index: number): boolean {
  switch (head) {
    case 'Hold':
    case 'IsSame':
    case 'D':
    case 'JacobianMatrix':
    case 'Solve':
    case 'NSolve':
      return true;
    case 'Series':
      return index < 2;
    case 'CanonicalForm':
    case 'ReplaceAll':
    case 'Rule':
    case 'Integrate':
    case 'Limit':
      return index === 0;
    default:
      return false;
  }
}

type Call = Expression & FunctionInterface;
export type FormulaHead =
  | 'D'
  | 'Integrate'
  | 'Limit'
  | 'Series'
  | 'JacobianMatrix'
  | 'Solve'
  | 'NSolve';

const FORMULA_HEADS: readonly FormulaHead[] = [
  'D',
  'Integrate',
  'Limit',
  'Series',
  'JacobianMatrix',
  'Solve',
  'NSolve',
];

export function isFormulaHead(head: string): head is FormulaHead {
  return (FORMULA_HEADS as readonly string[]).includes(head);
}

export function isSolverHead(head: string): head is 'Solve' | 'NSolve' {
  return head === 'Solve' || head === 'NSolve';
}

/** Literal lists keep their written order. Sets and tuples are also
 * accepted by the equation solvers. */
export function variableItems(
  head: string,
  spec: Expression
): readonly Expression[] {
  return isFunction(spec, 'List') ||
    (isSolverHead(head) &&
      (isFunction(spec, 'Set') || isFunction(spec, 'Tuple')))
    ? spec.ops
    : [spec];
}

export function solverDomain(item: Expression): Call | undefined {
  return isFunction(item, 'Element') && (item.nops === 2 || item.nops === 3)
    ? item
    : undefined;
}

/** Whether a walk visits operand `i` of a call. `'bounds'` visits only the bounds
 * of the clause of a variable. */
type Visit = (i: number) => boolean | 'bounds';

/** A formula's name request belongs to its binder. An enclosing quotation
 * still visits the ordinary values of its bounds or derivative order. */
export function formulaPositions(
  head: string,
  ops: readonly Expression[]
): (i: number) => boolean | 'bounds' {
  const specs = new Set(formulaSpecs(head, ops));
  return (i) => {
    if (i <= 0) return false;
    if (!specs.has(i)) return true;
    const spec = ops[i];
    if (!isFormulaClause(head, spec)) return false;
    return isForcedOperand(spec.op1) ? 'bounds' : true;
  };
}

function libraryPositions(call: Call, head: string, offset: number): Visit {
  if (!isFormulaHead(head))
    return (i) => i >= offset && !isQuotedOperand(head, i - offset);
  const visit = formulaPositions(
    head,
    offset ? call.ops.slice(offset) : call.ops
  );
  return (i) => visit(i - offset);
}

/** An unresolved callee might own its arguments. Never execute it to find out.
 * `functions` is `Frame.functions`. */
function childPositions(
  call: Call,
  functions: ReadonlySet<string>
): Visit | undefined {
  if (functions.has(call.operator)) return () => true;
  if (call.operator === 'Apply') {
    const callee = call.op1;
    if (
      isFunction(callee, 'Module') &&
      callee.nops === 1 &&
      isSymbol(callee.op1)
    ) {
      return libraryPositions(call, callee.op1.symbol, 1);
    }
    // Nothing keeps the names of the literal apart.
    if (isFunction(callee, 'Function')) return (i) => i !== 0;
    if (!isSymbol(callee)) return undefined;
    const name = callee.symbol;
    if (!call.engine.lookupDefinition(name)) return undefined;
    return libraryPositions(call, name, 1);
  }
  const head = call.operator;
  if (isLibraryOperator(call)) return libraryPositions(call, head, 0);
  const def = call.engine.lookupDefinition(head);
  if (def && ('operator' in def || def.value.type.matches('function')))
    return () => true;
  return undefined;
}

/**
 * The function literal that the raw node `node` applies: `(j => j*t)(3)` is
 * `Apply(Function(j*t, j), 3)`, and `3 |> (j => j*t)` is
 * `Pipe(3, Function(j*t, j))`. A formula of the caller is read in the body of
 * such a literal as in the rest of the formula, except that the parameters of
 * the literal are not its names. `isFormulaLiteral()` finds the other literals
 * that are a part of the formula.
 */
function appliedLiteral(node: Expression): Call | undefined {
  if (!isFunction(node) || node.isCanonical) return undefined;
  const literal =
    node.operator === 'Apply'
      ? node.op1
      : node.operator === 'Pipe' && node.nops === 2 && isLibraryOperator(node)
        ? node.op2
        : undefined;
  if (!literal || !isFunction(literal, 'Function') || literal.isCanonical)
    return undefined;
  return literal;
}

/** The body of the function literal `literal`: the statement of a block that
 * has only one. */
function literalFormula(literal: Call): Expression {
  let body = literal.op1;
  while (isFunction(body, 'Block') && !body.isCanonical && body.nops === 1)
    body = body.op1;
  return body;
}

/** The names that the parameters of the function literal `literal` bind. */
function literalParameters(literal: Call): readonly string[] {
  return literal.ops.slice(1).flatMap(functionLiteralParameterNames);
}

// A walk asks for the functions of a block at each statement.
const functionsOfBlocks = new WeakMap<Expression, ReadonlySet<string>>();

/** The names of the functions that the raw block `node` declares, except those
 * with a `hold` or a `bind` parameter, which are in the third operand of a
 * `DefineFunction`. */
function declaredFunctions(node: Expression): ReadonlySet<string> {
  const known = functionsOfBlocks.get(node);
  if (known) return known;
  const names = new Set<string>();
  if (isFunction(node, 'Block') && !node.isCanonical && isLibraryOperator(node))
    for (const op of node.ops) {
      const statement = typedStatement(op);
      if (!isFunction(statement) || !isSymbol(statement.op1)) continue;
      const isFunctionOfBlock =
        statement.operator === 'DefineFunction'
          ? statement.nops === 2 && isFunction(statement.op2, 'Function')
          : statement.operator === 'Declare' &&
            !declarationReadsOuterNames(statement.ops);
      if (isFunctionOfBlock) names.add(statement.op1.symbol);
    }
  functionsOfBlocks.set(node, names);
  return names;
}

const NO_NAMES: ReadonlySet<string> = new Set();

type Frame = {
  call: Call;
  visit?: Visit;
  active: boolean;
  /** The functions that the blocks around the node declare and that evaluate their
   * arguments (`declaredFunctions()`). An escape in such an argument is one of the
   * formula. */
  functions: ReadonlySet<string>;
  /** In a quotation, the parameters of the literals of the pipes around the node.
   * An escape that reads one of them runs when the literal does. */
  parameters: ReadonlySet<string>;
  next: number;
  requests: number;
  changed?: Expression[];
};

/** The names that the call `call`, which is not a calculus operator or a function
 * literal, binds in its operand `i`. */
function namesBoundIn(call: Call, i: number): ReadonlySet<string> {
  const operand = call.ops[i];
  // The block can be canonical: a value that leaves the call is a copy.
  if (isLibraryOperator(call, 'Block')) {
    const statement = typedStatement(operand);
    const locals = rawBlockLocals(call);
    // An initializer reads the names around the block: in `{ let p = 2p; p*j }`,
    // only the last `p` is the local.
    if (
      isFunction(statement, 'Declare') &&
      declarationReadsOuterNames(statement.ops)
    )
      for (const name of statementDeclaredNames(statement)) locals.delete(name);
    return locals;
  }
  const binders = declaredBinders(call);
  if (!binders) return NO_NAMES;
  return namesInOperand(i, binders);
}

/** The syntax that the value `value` of `request` puts in the formula: the
 * content of a quotation that `ReleaseHold` releases, or the value. */
function insertedSyntax(request: Call, value: Expression): Expression {
  return quotationOperator(request) === 'ReleaseHold' &&
    isFunction(value, 'Hold') &&
    isLibraryOperator(value)
    ? value.op1
    : value;
}

/** Walk original occurrences in order. Sending no value scans for effects.
 * Only copy the path to an insertion. A yielded subtree is never revisited.
 * An explicit stack also handles very deep held syntax. */
export function* quotationRequests(
  body: Expression,
  mode: 'construct' | 'scan' | 'store' = 'construct',
  rewrite?: (request: Call) => Expression
): Generator<Call, Expression, Expression | undefined> {
  const stack: Frame[] = [];
  // MathJSON boxing binds symbol leaves for host inspection. When storing
  // Hold, detach written names, including those inside an inner quotation.
  // Keep the original bindings in active requests and inserted values.
  const storing = mode === 'store';
  // Shared syntax can represent exponentially many paths. During execution
  // skip only subtrees proved inert. Each occurrence of an active escape
  // still runs, even when two occurrences are the same boxed object. The same
  // object can also be in a nested formula or in another block, where the walk
  // does not visit the same requests, so each of them has its own record.
  const newRecord = () => ({
    seen: new Set<Expression>(),
    copies: rewrite || storing ? new Map<Expression, Expression>() : undefined,
  });
  const outside = newRecord();
  const records = new Map<string, typeof outside>();
  const recordOf = (
    functions: ReadonlySet<string>,
    parameters: ReadonlySet<string>
  ) => {
    if (functions.size + parameters.size === 0) return outside;
    const key = JSON.stringify([[...functions], [...parameters]]);
    let record = records.get(key);
    if (!record) records.set(key, (record = newRecord()));
    return record;
  };
  const inert = storing ? new Map<Expression, Expression>() : undefined;
  let requests = 0;
  let node = body;
  let active = true;
  let functions = NO_NAMES;
  let parameters = NO_NAMES;
  let record = outside;
  for (;;) {
    const { seen, copies } = record;
    const copy = (active ? copies : inert)?.get(node);
    if (copy) node = copy;
    else if (
      storing &&
      isSymbol(node) &&
      node.isCanonical &&
      !stack.at(-1)?.call.isCanonical
    )
      node = node.engine.expr({ sym: node.symbol }, { form: 'raw' });
    else if (
      isFunction(node) &&
      !constructed.has(node) &&
      (!active || !seen.has(node))
    ) {
      if (mode === 'scan') seen.add(node);
      const op = active ? quotationOperator(node) : undefined;
      if (
        (op === 'Evaluate' || op === 'ReleaseHold') &&
        (parameters.size === 0 || !node.has([...parameters]))
      ) {
        requests++;
        if (rewrite) node = rewrite(node);
        else {
          const value = yield node;
          if (value !== undefined) node = insertedSyntax(node, value);
        }
      } else if (node.nops > 0) {
        const visit =
          active && op === undefined
            ? childPositions(node, functions)
            : undefined;
        if (visit || (storing && !node.isCanonical))
          stack.push({
            call: node,
            visit,
            active,
            functions,
            parameters,
            next: 0,
            requests,
          });
      }
    }
    for (;;) {
      const frame = stack.at(-1);
      if (!frame) return node;
      const { call } = frame;
      const previous = frame.next - 1;
      if (previous >= 0 && node !== call.ops[previous])
        (frame.changed ??= [...call.ops])[previous] = node;
      if (!storing || call.isCanonical)
        while (frame.next < call.nops && !frame.visit?.(frame.next))
          frame.next++;
      if (frame.next < call.nops) {
        const position = frame.visit?.(frame.next);
        node = call.ops[frame.next++];
        if (position === 'bounds' && isFunction(node)) {
          // This same tuple may also occur as ordinary syntax. A clause
          // has a different first slot, so keep it out of the node cache.
          stack.push({
            call: node,
            visit: bounds,
            active: true,
            functions: frame.functions,
            parameters: frame.parameters,
            next: 0,
            requests,
          });
          continue;
        }
        active = position === true;
        const operand = frame.next - 1;
        functions = functionsBelow(call, operand, frame.functions);
        parameters = frame.parameters;
        if (node === appliedLiteral(call))
          parameters = withNames(
            parameters,
            new Set(literalParameters(node as Call))
          );
        record = recordOf(functions, parameters);
        break;
      }
      stack.pop();
      active = frame.active;
      ({ functions, parameters } = frame);
      record = recordOf(functions, parameters);
      const reusable =
        frame.visit !== bounds && (frame.requests === requests || rewrite);
      if (active && reusable) record.seen.add(call);
      node = frame.changed
        ? call.engine.function(call.operator, frame.changed, { form: 'raw' })
        : call;
      if (reusable) (active ? record.copies : inert)?.set(call, node);
    }
  }
}

const bounds: Visit = (i) => i > 0;

/** `Frame.functions` in operand `i` of `call`, from its value `around` in `call`. */
function functionsBelow(
  call: Call,
  i: number,
  around: ReadonlySet<string>
): ReadonlySet<string> {
  if (!isLibraryOperator(call, 'Block')) return around;
  const locals = namesBoundIn(call, i);
  if (locals.size === 0) return around;
  return withNames(
    new Set([...around].filter((name) => !locals.has(name))),
    declaredFunctions(call)
  );
}

export function hasQuotationRequests(body: Expression): boolean {
  return !quotationRequests(body, 'scan').next().done;
}

export function quotationArgument(request: Call): Expression {
  const offset = request.operator === 'Apply' ? 1 : 0;
  if (request.nops !== offset + 1)
    return request.engine.error(
      request.nops <= offset ? 'missing' : 'unexpected-argument'
    );
  return request.ops[offset];
}

/** True for a formula that is a function literal with a parameter, a list or a
 * tuple with such a literal, or a derivative or a series of one of these with
 * no variable written.
 *
 * The literal writes its own variable: the free names of `j => a*j` are
 * coefficients, never the variable of `D(j => a*j)`. */
export function writesOwnVariable(formula: Expression): boolean {
  while (
    isFunction(formula) &&
    formula.nops === 1 &&
    (isLibraryOperator(formula, 'D') || isLibraryOperator(formula, 'Series'))
  )
    formula = formula.op1;
  if (isFunction(formula, 'Function')) return formula.nops > 1;
  return (
    (isFunction(formula, 'List') || isFunction(formula, 'Tuple')) &&
    formula.ops.some(writesOwnVariable)
  );
}

/** True when `formula` is a function given without its variable: a literal, a
 * list or a tuple of literals (`writesOwnVariable()`), the name of a function,
 * or the call `f()` that the canonical form of `D(f)` holds. */
function isFunctionWithoutVariable(formula: Expression): boolean {
  return (
    isFunction(formula, 'Function') ||
    writesOwnVariable(formula) ||
    (isSymbol(formula) &&
      isFunctionSymbolName(formula.engine, formula.symbol)) ||
    (isFunction(formula) && formula.nops === 0)
  );
}

/** True when `expr` is, or contains, a derivative, a series or an integral of
 * a function with no variable written (`D(j => a*j)`, `2*integrate(f)`), and
 * has no free name outside of it.
 *
 * Such a formula stays unevaluated and its free names are coefficients, so an
 * application of `expr` must keep its argument. With a free name outside of
 * the formula, `expr` is a shorthand function of that name:
 * `x^2 + D(j => 2*j)` applied to 3 is `9 + D(j => 2*j)`.
 *
 * A formula in a collection that is an operand of another operator is not
 * counted: `Length([D(j => 2*j)])` is 1. */
export function isFormulaWithoutVariable(expr: Expression): boolean {
  let found = false;
  const names = new Set<string>();
  const seen = new Set<Expression>();
  // Each node to read, whether a formula in it is counted, and the names that
  // the literals and the calculus operators around it bind.
  const stack: [Expression, boolean, ReadonlySet<string>][] = [
    [expr, true, new Set()],
  ];
  while (stack.length > 0) {
    const [node, counted, bound] = stack.pop()!;
    if (isSymbol(node) && !bound.has(node.symbol)) names.add(node.symbol);
    if (isDictionary(node)) {
      if (!seen.has(node))
        for (const x of node.values) stack.push([x, counted, bound]);
      seen.add(node);
      continue;
    }
    if (!isFunction(node)) continue;
    if (seen.has(node)) continue;
    if (
      node.nops > 0 &&
      (isLibraryOperator(node, 'D') ||
        isLibraryOperator(node, 'Series') ||
        isLibraryOperator(node, 'Integrate'))
    ) {
      if (node.nops === 1 && isFunctionWithoutVariable(node.op1))
        found ||= counted;
      else {
        seen.add(node);
        const written = node.ops
          .slice(1)
          .map((x) => (isFunction(x, 'Limits') ? x.op1 : x));
        const inner = new Set(bound);
        for (const x of written) if (isSymbol(x)) inner.add(x.symbol);
        stack.push([node.op1, counted, inner]);
        for (const x of node.ops.slice(1))
          if (isFunction(x, 'Limits'))
            for (const limit of x.ops.slice(1))
              stack.push([limit, false, bound]);
          else if (!isSymbol(x)) stack.push([x, false, bound]);
      }
      continue;
    }
    if (node.operator === 'Function') {
      seen.add(node);
      const params = node.ops.slice(1).flatMap(functionLiteralParameterNames);
      stack.push([node.op1, counted, new Set([...bound, ...params])]);
      continue;
    }
    seen.add(node);
    const isCollection = node.operator === 'List' || node.operator === 'Tuple';
    for (const x of node.ops)
      stack.push([
        x,
        counted &&
          (isCollection ||
            !(
              isFunction(x, 'List') ||
              isFunction(x, 'Tuple') ||
              isDictionary(x)
            )),
        bound,
      ]);
  }
  return found && !expr.unknowns.some((name) => names.has(name));
}

/** True for a prepared formula whose variable is written and bound by the
 * scope of the node, as in `D(f, x)`. The other names of the formula are
 * ordinary free names, and a parameter or a local of a call has no meaning
 * once the call has ended. With no variable written, `D(y*t)` keeps both
 * names, since replacing one would choose the other. A function literal
 * writes its own variable: `D(j => q*j)` never chooses `q`. The unknowns of a
 * solver and the variables of a Jacobian have no scope, so a rewrite of the
 * formula could replace or capture them: `closeFormula()`
 * (`function-utils.ts`) rewrites these formulas. */
function bindsWrittenVariable(expr: Expression, head: FormulaHead): boolean {
  return (
    isFunction(expr) &&
    (expr.nops > 1 || writesOwnVariable(expr.op1)) &&
    head !== 'JacobianMatrix' &&
    !isSolverHead(head)
  );
}

/** The operands that write the unknowns of a `Solve` or an `NSolve`, or the
 * variables of a `JacobianMatrix`, read from the syntax, so that the call can
 * be raw. An empty list for every other node. */
export function solverVariables(expr: Expression): readonly Expression[] {
  const head = expr.operator;
  if (!isFunction(expr) || !(head === 'JacobianMatrix' || isSolverHead(head)))
    return [];
  return expr.ops
    .slice(1)
    .flatMap((spec) => variableItems(head, spec))
    .map((item) => (isSolverHead(head) && solverDomain(item)?.op1) || item);
}

/** The variables of a formula that no scope binds: the unknowns of a `Solve`
 * or an `NSolve` and the variables of a `JacobianMatrix`. `undefined` for every
 * other node, and when a variable is not a name. */
export function unscopedFormulaVariables(
  expr: Expression
): readonly string[] | undefined {
  if (!expr.isCanonical || constructed.has(expr) || !isLibraryOperator(expr))
    return undefined;
  const variables = solverVariables(expr);
  const names = variables.flatMap((x) => (isSymbol(x) ? [x.symbol] : []));
  return names.length === 0 || names.length < variables.length
    ? undefined
    : names;
}

/** A binding rewrite sees the computations that a future constructor will
 * run, never the names it will quote. Already constructed values retain
 * their syntax, even if a splice inserted another escape.
 *
 * `undefined` means that the caller walks the operand as any other. That is
 * the answer for the formula of a prepared node (`bindsWrittenVariable()`),
 * so the caller must rename the variable of the formula when a value that it
 * inserts holds that name (`atCapturingPoint()`, `function-utils.ts`).
 *
 * `rewriteValue` gets, with the condition of a solver domain, the unknowns:
 * in `Element(x, RealNumbers, x > a)`, the `x` of the condition is the
 * unknown. */
export function rewriteQuotedOperand(
  expr: Expression,
  index: number,
  operand: Expression,
  rewrite: (request: Expression) => Expression,
  rewriteValue: (
    value: Expression,
    unknowns?: readonly string[]
  ) => Expression = rewrite
): Expression | undefined {
  const head = quotationHeadAt(expr, index);
  if (!head) return undefined;
  if (constructed.has(expr)) return operand;
  if (head === 'ReplaceAll' && isSymbol(operand)) return rewriteValue(operand);
  if (isFormulaHead(head)) {
    const qualified = expr.operator === 'Apply';
    // In an already prepared formula a splice can have inserted
    // literal escape syntax, which does not become a new request.
    if (!qualified && expr.isCanonical && !isWaitingCall(expr)) {
      // The order of a derivative is an ordinary argument.
      const order =
        head === 'D' && index > 0 ? formulaOrder(operand) : undefined;
      if (order && isFunction(operand)) {
        const value = rewriteValue(order);
        return value === order
          ? operand
          : expr.engine._fn(operand.operator, [operand.op1, value]);
      }
      return index === 0 && bindsWrittenVariable(expr, head)
        ? undefined
        : operand;
    }
    if (
      index === (qualified ? 1 : 0) &&
      isSymbol(operand) &&
      isFunction(expr) &&
      readsFormulaName(head, qualified ? expr.ops.slice(1) : expr.ops)
    )
      return rewriteValue(operand);
    if (index > (qualified ? 1 : 0)) {
      if (head === 'JacobianMatrix' || isSolverHead(head)) {
        const mapName = (item: Expression) => {
          if (!isVariableRequest(item) || !isFunction(item)) return item;
          if (item.operator !== 'Spread') return rewrite(item);
          const value = rewriteValue(item.op1);
          return value === item.op1
            ? item
            : item.engine.function('Spread', [value], { form: 'raw' });
        };
        const map = (item: Expression) => {
          const domain = isSolverHead(head) && solverDomain(item);
          if (!domain) return mapName(item);
          const args = [
            mapName(domain.op1),
            rewriteValue(domain.op2),
            ...domain.ops.slice(2).map((x) =>
              rewriteValue(
                x,
                solverVariables(expr)
                  .filter((v) => isSymbol(v))
                  .map((v) => v.symbol)
              )
            ),
          ];
          return args.every((arg, i) => arg === domain.ops[i])
            ? item
            : item.engine.function('Element', args, { form: 'raw' });
        };
        const items = variableItems(head, operand);
        if (items[0] === operand) return map(operand);
        const args = items.map(map);
        return args.every((arg, i) => arg === items[i])
          ? operand
          : expr.engine.function(operand.operator, args, { form: 'raw' });
      }
      const request = formulaNameRequest(head, operand);
      if (request === operand) return rewrite(operand);
      if (!isFormulaClause(head, operand)) return operand;
      const implicit =
        head === 'Integrate' &&
        operand.nops === 2 &&
        !request &&
        !isSymbol(operand.op1) &&
        !isFunction(operand.op1, 'Hold');
      const args = operand.ops.map((arg, i) => {
        if (implicit || i > 0) return rewriteValue(arg);
        return request ? rewrite(arg) : arg;
      });
      return args.every((arg, i) => arg === operand.ops[i])
        ? operand
        : expr.engine.function(operand.operator, args, { form: 'raw' });
    }
  }
  return quotationRequests(operand, 'construct', rewrite).next().value;
}

export function isQuotationPosition(expr: Expression, index: number): boolean {
  return quotationHeadAt(expr, index) !== undefined;
}

function quotationHeadAt(expr: Expression, index: number): string | undefined {
  let head = expr.operator;
  const offset = head === 'Apply' ? 1 : 0;
  if (offset) {
    if (index === 0 || !isFunction(expr)) return undefined;
    const module = expr.op1;
    if (
      !isFunction(module, 'Module') ||
      module.nops !== 1 ||
      !isSymbol(module.op1)
    )
      return undefined;
    head = module.op1.symbol;
  } else if (isFunction(expr) && isFunctionForm(head, expr.ops))
    return undefined;
  switch (head) {
    case 'Hold':
    case 'IsSame':
    case 'D':
    case 'JacobianMatrix':
    case 'Solve':
    case 'NSolve':
      break;
    case 'Rule':
    case 'ReplaceAll':
      if (index !== offset) return undefined;
      break;
    case 'Limit':
    case 'Series': {
      if (index === offset) break;
      if (index !== offset + 1 || !isFunction(expr)) return undefined;
      const ops = offset ? expr.ops.slice(offset) : expr.ops;
      if (formulaSpecs(head, ops).next().done) return undefined;
      break;
    }
    case 'Integrate': {
      if (index === offset) break;
      if (!isFunction(expr)) return undefined;
      // A flat variable is a name. Bounds such as b in (x, 0, b)
      // are values. For an already bound clause, the binder walk owns
      // the scopes of its bounds.
      const spec = expr.ops[index];
      if (isFormulaClause(head, spec)) {
        if (!offset && expr.isCanonical) return undefined;
        break;
      }
      if (!isSymbol(spec) && !isForcedOperand(spec)) return undefined;
      const ops = offset ? expr.ops.slice(offset) : expr.ops;
      if (![...formulaSpecs(head, ops)].includes(index - offset))
        return undefined;
      break;
    }
    default:
      return undefined;
  }
  return offset === 1 || isLibraryOperator(expr) ? head : undefined;
}

export function isFormulaClause(head: string, spec: Expression): spec is Call {
  if (!isFunction(spec) || !spec.nops) return false;
  if (head === 'Limit') return spec.operator === 'To';
  if (head === 'Series' || head === 'JacobianMatrix' || isSolverHead(head))
    return false;
  return head === 'D'
    ? formulaOrder(spec) !== undefined
    : ['Limits', 'List', 'Tuple', 'Pair', 'Triple'].includes(spec.operator);
}

export function formulaNameRequest(
  head: string,
  spec: Expression
): Expression | undefined {
  if (isForcedOperand(spec)) return spec;
  return isFormulaClause(head, spec) && isForcedOperand(spec.op1)
    ? spec.op1
    : undefined;
}

/** Cap the work of expanding a derivative order into repeated variables. */
export const MAX_DERIVATIVE_ORDER = 1000;

/** A higher derivative uses a value for the order, in the caller's scope. */
export function formulaOrder(spec: Expression): Expression | undefined {
  return isFunction(spec) &&
    (spec.operator === 'List' || spec.operator === 'Set') &&
    spec.nops === 2
    ? spec.op2
    : undefined;
}

/** Skip the bounds of flat limits. Even an explicit Evaluate in a bound
 * supplies a value, never the name of another integration variable. */
export function* formulaSpecs(head: string, ops: readonly Expression[]) {
  if (head === 'Series') {
    if (ops.length > 1) yield 1;
    return;
  }
  if (head === 'Limit') {
    const [body, spec] = ops;
    if (isFunction(spec, 'To')) yield 1;
    else if (
      ops.length >= 3 &&
      !isFunction(body, 'Function') &&
      (isSymbol(spec) || isForcedOperand(spec))
    ) {
      // A named function already determines its variable. Its point
      // and direction are values, including a computed point.
      const def = isSymbol(body) && body.engine.lookupDefinition(body.symbol);
      if (def && ('operator' in def || def.value.type.matches('function')))
        return;
      const point = isSymbol(spec) && spec.engine.lookupDefinition(spec.symbol);
      if (point && 'value' in point && point.value.isConstant) return;
      yield 1;
    }
    return;
  }
  for (let i = 1; i < ops.length; i++) {
    yield i;
    if (head === 'Integrate' && (isSymbol(ops[i]) || isForcedOperand(ops[i])))
      i += flatLimitsSpan(ops, i) - 1;
  }
}

/** The names of the variables in the prepared operands `args` of the formula
 * operator `head`: the operator binds them, and their assigned values do not
 * apply. */
export function formulaVariableNames(
  head: string,
  args: readonly Expression[]
): Set<string> {
  const names = new Set<string>();
  const add = (x: Expression | undefined) => {
    if (head === 'Integrate') {
      x = parenthesizedTupleOperands(x)?.[0] ?? x;
      if (isFunction(x, 'Hold')) x = x.op1;
    }
    if (x !== undefined && isSymbol(x)) names.add(x.symbol);
  };
  if (head === 'JacobianMatrix' || isSolverHead(head)) {
    for (const spec of args.slice(1))
      for (const item of variableItems(head, spec))
        add(isSolverHead(head) ? (solverDomain(item)?.op1 ?? item) : item);
  } else {
    for (const i of formulaSpecs(head, args)) {
      const spec = args[i];
      add(isFormulaClause(head, spec) ? spec.op1 : spec);
    }
  }
  return names;
}

/**
 * The function literal written as the formula of the operator `head`:
 * `Limit(j => p*j, 2)`, where the operator names no variable and the parameter
 * is the variable, or `D(j => p*j, j)`. `undefined` when the operator names no
 * variable and the literal has several parameters or a pattern as its parameter.
 * A solver does not solve a function literal, but its unknowns read the formula
 * in it.
 *
 * `body` is the formula: the statement of a block that has only one.
 * `parameters` are the parameters that are not variables of the operator, as
 * the `t` of `D(t => p*t, j)`. The formula of a caller is not read in them: a
 * name of it that is also such a parameter is a name of the caller.
 */
function formulaLiteral(
  head: string,
  ops: readonly Expression[]
):
  | {
      body: Expression;
      variables: Set<string>;
      parameters: ReadonlySet<string>;
    }
  | undefined {
  const literal = ops[0];
  if (!literal || !isFunction(literal, 'Function') || literal.nops < 2)
    return undefined;
  // A function alone is an ordinary argument: no parameter is a variable.
  if (isFunctionForm(head, ops))
    return {
      body: literalFormula(literal),
      variables: new Set(),
      parameters: new Set(literalParameters(literal)),
    };
  const parameters = literal.ops.slice(1);
  let variables = formulaVariableNames(head, ops);
  if (variables.size === 0) {
    const name = functionLiteralParameterName(parameters[0]);
    if (parameters.length !== 1 || name === '') return undefined;
    variables = new Set([name]);
  }
  const others = literalParameters(literal).filter(
    (name) => !variables.has(name)
  );
  return {
    body: literalFormula(literal),
    variables,
    parameters: others.length > 0 ? new Set(others) : NO_NAMES,
  };
}

/** The parameters of the function literal written as the formula of the operator
 * `head` that are not variables of the operator (`formulaLiteral()`). They hide
 * the same names around the literal. */
export function formulaParameters(
  head: string,
  ops: readonly Expression[]
): ReadonlySet<string> {
  return formulaLiteral(head, ops)?.parameters ?? NO_NAMES;
}

/** Whether `name` is a function, a parameter or a variable with a value in the
 * current scope. The value of `D(t => p*t, j)` holds the parameter `t` with no
 * literal around it, so a new name for that parameter must not be one of these. */
export function hasMeaning(ce: ComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  return def !== undefined && isMeaning(def);
}

/** Whether `def` is a function, a parameter or a variable with a value
 * (`hasMeaning()`). */
export function isMeaning(def: BoxedDefinition): boolean {
  return (
    !isValueDef(def) ||
    isFunctionLiteralParameter(def.value) ||
    def.value.value !== undefined
  );
}

function withNames(
  names: ReadonlySet<string>,
  more: ReadonlySet<string>
): ReadonlySet<string> {
  return more.size === 0 ? names : new Set([...names, ...more]);
}

/** True when `head` reads the bare name `f` of a function as the formula
 * `f(x)`, and not as the function: `D(f, x)`, but not `Limit(f, 2)`. */
export function callsFormulaName(head: string): boolean {
  return head === 'D' || head === 'Integrate' || head === 'Series';
}

/**
 * The formula `f(x)` that the name `f` of a function gives in `D(f, x)`,
 * `Integrate(f, (x, 0, 1))` and `Series(f, x)`, as a raw call. The caller tests
 * that the name holds a function. A function literal in place of the name is not
 * the same formula: `D(z => 5*z, x)` is 0.
 *
 * A variable with an order of 0 is an argument only when there is no
 * other: `D(f, [x, 0])` is `f(x)`, and `D` drops the `y` of `D(f, x, [y, 0])`.
 *
 * `undefined` when `head` is another operator (`callsFormulaName()`), when it
 * names no variable, and when the variable is the name `f` itself.
 */
export function callOfFormulaName(
  head: string,
  ops: readonly Expression[]
): Expression | undefined {
  const name = ops[0];
  if (!callsFormulaName(head) || !isSymbol(name)) return undefined;
  const ce = name.engine;
  const args: Expression[] = [];
  // One argument for each variable: `D(f, x, x)` is the second derivative of
  // `f(x)`.
  const seen = new Set(['Nothing']);
  const specs = [...formulaSpecs(head, ops)];
  const differentiated = specs.filter((i) => {
    const order = head === 'D' ? formulaOrder(ops[i]) : undefined;
    return !(isNumber(order) && order.isSame(0));
  });
  for (const i of differentiated.length > 0 ? differentiated : specs) {
    for (const variable of formulaVariableNames(head, [name, ops[i]])) {
      if (variable === name.symbol) return undefined;
      if (seen.has(variable)) continue;
      seen.add(variable);
      args.push(ce.symbol(variable, { canonical: false }));
    }
  }
  if (args.length === 0) return undefined;
  return ce.function(name.symbol, args, { form: 'raw' });
}

/** A named formula reads its value in the caller. A written variable
 * belongs to the operator, and a named function uses its own call path. */
export function readsFormulaName(
  head: string,
  ops: readonly Expression[]
): boolean {
  const body = ops[0];
  if (!isSymbol(body)) return false;
  const name = body.symbol;
  if (formulaVariableNames(head, ops).has(name)) return false;
  // Leave an invalid variable to the canonical handler's diagnostics.
  if (
    head === 'Series' &&
    ops[1] &&
    !isSymbol(ops[1]) &&
    !isForcedOperand(ops[1])
  )
    return false;
  const ce = body.engine;
  if (ce._isShadowedParameter(name))
    return !ce._isLiftedBodyParameter(name) || ce._isArgumentParameter(name);
  const def = ce.lookupDefinition(name);
  return !def || (!isOperatorDef(def) && !def.value.type.matches('function'));
}

/** Whether `value` is a function, or a list, a tuple or a dictionary that holds
 * one. A function in an operation (the integrand of an `Integrate`) is a part of
 * a formula and does not count. */
export function holdsFunction(value: Expression): boolean {
  return heldValues(value).some(
    (x) => x.operator === 'Function' || x.type.matches('function')
  );
}

/** The values that the lists, the tuples and the dictionaries of `value` hold, at
 * any depth, or `value` itself when it is not one of these. */
export function heldValues(value: Expression): readonly Expression[] {
  const result: Expression[] = [];
  const seen = new Set<Expression>();
  const pending = [value];
  for (let x = pending.pop(); x; x = pending.pop()) {
    if (seen.has(x)) continue;
    seen.add(x);
    // One at a time: a list can have more elements than a call can have
    // arguments.
    if (isDictionary(x)) for (const op of x.values) pending.push(op);
    else if (
      isFunction(x) &&
      (x.operator === 'List' || x.operator === 'Tuple') &&
      !x._isLiteralData()
    )
      for (const op of x.ops) pending.push(op);
    else result.push(x);
  }
  return result;
}

// Lazy reference to break a circular dependency: the walks of the free names are
// in `function-utils.ts` and `utils.ts`, which import this module.
let _namesOfCaller: (value: Expression) => ReadonlySet<string>;
/** @internal */
export function _setNamesOfCaller(fn: typeof _namesOfCaller): void {
  _namesOfCaller = fn;
}

/** The names that `value`, the value of a parameter, reads: its free names, with
 * those of the functions that it calls and those of the values of these names. */
export function namesOfCaller(value: Expression): ReadonlySet<string> {
  return _namesOfCaller(value);
}

/** Whether `value`, the value of a parameter, holds a function and has one of
 * the variables `variables` of a calculus operator as a free name, also in the
 * body of a function that it names or calls and in the value of a name that it
 * reads. The parameter of `x => x^2` is not
 * a free name. Such a value is not a formula: its names are names of the caller, not the variables, so it is not
 * put in the formula. With `g(p) = limit(p[1](3)*j, j, 2)`, the value of
 * `g([z => z*j])` is `6j`. */
export function isFunctionOfCaller(
  value: Expression,
  variables: ReadonlySet<string>
): boolean {
  if (variables.size === 0 || !holdsFunction(value)) return false;
  return heldValues(value).some((x) => {
    const names = _namesOfCaller(x);
    return [...variables].some((name) => names.has(name));
  });
}

/** The names that the statements of the block `node`, which is not canonical,
 * declare: the targets of its `Declare` statements and the names of its
 * function statements. An assignment declares nothing: it writes a name that is
 * in scope. */
function rawBlockLocals(node: Call): Set<string> {
  const names = new Set<string>();
  for (const op of node.ops)
    if (typedStatement(op).operator !== 'Assign')
      for (const name of statementDeclaredNames(op)) names.add(name);
  names.delete('Nothing');
  return names;
}

/** Whether `test` holds for a call in `formula`, at any depth. */
function holdsNode(
  formula: Expression,
  test: (node: Expression) => boolean
): boolean {
  const seen = new Set<Expression>();
  const pending = [formula];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    if (test(node)) return true;
    seen.add(node);
    for (const op of node.ops) if (isFunction(op)) pending.push(op);
  }
  return false;
}

/** The names of `binders` that are in scope in operand `i`. In
 * a clause (`outsidePartsAt()`), its own index is in this set, and is not in
 * scope in the bounds. */
function namesInOperand(i: number, binders: DeclaredBinders): Set<string> {
  return new Set(
    [...binders.visibleFrom.keys()].filter((name) =>
      binderBoundAt(binders, name, i)
    )
  );
}

/** The raw calculus node `node`, a function of its variables `names`, taken at
 * the symbols `indexes`. */
export function atIndexes(
  node: Expression,
  names: readonly string[],
  indexes: readonly string[]
): Expression {
  const ce = node.engine;
  const raw = { form: 'raw' } as const;
  const symbols = (ids: readonly string[]) =>
    ids.map((id) => ce.symbol(id, { canonical: false }));
  const points = symbols(indexes);
  return ce.function(
    'EvaluateAt',
    [
      ce.function('Function', [node, ...symbols(names)], raw),
      points.length === 1 ? points[0] : ce.function('Tuple', points, raw),
    ],
    raw
  );
}

/** Whether the formula, a variable or an order writes a computation that runs before the
 * operator: `evaluate(k)*x`, `D(e, [x, n])`. */
export function hasWrittenRequests(
  head: string,
  ops: readonly Expression[]
): boolean {
  return holdsNode(ops[0], isForcedOperand) || hasVariableRequests(head, ops);
}

function hasVariableRequests(
  head: string,
  ops: readonly Expression[]
): boolean {
  if (head === 'JacobianMatrix' || isSolverHead(head))
    return ops
      .slice(1)
      .some((spec) =>
        variableItems(head, spec).some((item) =>
          isVariableRequest(
            isSolverHead(head) ? (solverDomain(item)?.op1 ?? item) : item
          )
        )
      );
  for (const i of formulaSpecs(head, ops)) {
    const spec = ops[i];
    if (formulaNameRequest(head, spec)) return true;
    const order = head === 'D' && formulaOrder(spec);
    // A signed numeric literal is already known. Keep the canonical
    // diagnostic for a negative order, including parsed superscripts.
    if (
      order &&
      !isNumber(order) &&
      !(isFunction(order, 'Negate') && isNumber(order.op1))
    )
      return true;
  }
  return false;
}

/**
 * Whether `x` is a `Symbol` call that computes its name, also when it is
 * qualified (`std::symbol(nm)` is `Apply(Module(Symbol), nm)`). A call whose
 * name is written out with strings and integers is the symbol itself (the
 * canonical form of `Symbol`), and is not one.
 */
export function isComputedNameCall(x: Expression): boolean {
  if (!isFunction(x)) return false;
  const qualified =
    x.operator === 'Apply' &&
    isFunction(x.op1, 'Module') &&
    x.op1.nops === 1 &&
    isSymbol(x.op1.op1) &&
    x.op1.op1.symbol === 'Symbol';
  if (!qualified && !(x.operator === 'Symbol' && isLibraryOperator(x)))
    return false;
  const parts = qualified ? x.ops.slice(1) : x.ops;
  return (
    parts.length > 0 &&
    !parts.every(
      (op) => isString(op) || (isNumber(op) && op.isInteger === true)
    )
  );
}
