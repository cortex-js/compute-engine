import type {
  BoxedDefinition,
  IComputeEngine as ComputeEngine,
  DictionaryInterface,
  Expression,
  FunctionInterface,
  Scope,
} from '../global-types.js';
import {
  isLibraryOperator,
  shadowsLibraryNameInOperand,
} from '../library-shadowing.js';
import {
  type DeclaredBinders,
  binderBoundAt,
  outsideShadow,
  type OutsideParts,
  outsidePartsAt,
  partsBelow,
  someOperandPart,
  declaredBinders,
  flatLimitsSpan,
  mapOperandParts,
  parenthesizedTupleOperands,
  implicitFormulaVariables,
  pointVariableNames,
  resultVariableNames,
} from './binding-sites.js';
import { isOperatorDef, isValueDef } from './definition-guards.js';
import { isFunctionForm } from './function-form.js';
import { isFunctionSymbolName } from './implicit-variable-rule.js';
import { expandedTable } from './table-iterators.js';
import {
  freeAnonymousSlots,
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
  formulaBinder,
  isForcedOperand,
  isVariableRequest,
  pendingFormula,
  quotationOperator,
} from './operand-evaluation.js';

// A host-supplied quotation is data, even when its contents resemble source.
const constructed = new WeakSet<Expression>();

// A request inserted for a parameter belongs to the enclosing call even
// below an unknown callee. Track just the paths to those requests, so the
// callee still owns any explicit escapes in its other arguments.
const parameterPaths = new WeakSet<Expression>();
// Keep the written symbol in the tree. Serializing an implicit read as
// Evaluate would let it override a computed mathematical variable.
const parameterReads = new WeakMap<Expression, Call>();

export function isParameterRequest(node: Expression): boolean {
  return parameterPaths.has(node) && node.operator === 'Evaluate';
}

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
 * of the clause of a variable. `'nested'` visits the formula of a calculus operator
 * that is in the formula of another one, for the escapes that the program writes
 * in it, and not for the reads of parameters. */
type Visit = (i: number) => boolean | 'bounds' | 'nested';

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

function libraryPositions(
  call: Call,
  head: string,
  offset: number,
  inFormula: boolean
): Visit {
  if (!isFormulaHead(head))
    return (i) => i >= offset && !isQuotedOperand(head, i - offset);
  const visit = formulaPositions(
    head,
    offset ? call.ops.slice(offset) : call.ops
  );
  // The requests of an operator that is bound have run already.
  const nested = inFormula && (!call.isCanonical || pendingFormula(call));
  return (i) => (nested && i === offset ? 'nested' : visit(i - offset));
}

/** An unresolved callee might own its arguments. Never execute it to find out. In
 * the formula of a calculus operator (`inFormula`), the literal that another
 * literal returns is a part of the formula (`isFormulaLiteral()`), and so is the
 * formula of an operator below: a value is read in the variables of both.
 * `functions` is `Frame.functions`. */
function childPositions(
  call: Call,
  inFormula: boolean,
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
      return libraryPositions(call, callee.op1.symbol, 1, inFormula);
    }
    if (isFunction(callee, 'Function')) {
      const literal = appliedLiteral(call);
      // In a quotation, nothing keeps the names of the literal apart.
      return (i) => i !== 0 || (inFormula && literal !== undefined);
    }
    if (!isSymbol(callee))
      return inFormula && calledLiteral(call) ? () => true : undefined;
    const name = callee.symbol;
    if (!call.engine.lookupDefinition(name)) return undefined;
    return libraryPositions(call, name, 1, inFormula);
  }
  const head = call.operator;
  if (isLibraryOperator(call))
    return libraryPositions(call, head, 0, inFormula);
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

/** The function literal that the raw node `node` calls: `appliedLiteral()`, or
 * the literal that another one returns, as the second one of
 * `(j => (i => i*j))(3)(2)`. */
function calledLiteral(node: Expression): Call | undefined {
  const literal = appliedLiteral(node);
  if (literal) return literal;
  if (!isFunction(node, 'Apply') || node.isCanonical) return undefined;
  const outer = calledLiteral(node.op1);
  let body = outer && literalFormula(outer);
  if (isFunction(body, 'Block')) body = body.ops.at(-1);
  return isFunction(body, 'Function') && !body.isCanonical ? body : undefined;
}

/** The library operators that only call the function literal that they are given.
 * An operator that reads a formula in the parameter of the literal
 * (`nIntegrate(x => p, 0, 1)`, `D([x => p], x)`) is not one of them. */
const CALLS_ITS_LITERALS: ReadonlySet<string> = new Set([
  'Map',
  'Filter',
  'Reduce',
  'Fold',
  'Scan',
  'FlatMap',
  'TakeWhile',
  'DropWhile',
  'Any',
  'All',
  'IndexWhere',
  'Find',
  'CountIf',
  'Position',
  'Ordering',
  'Sort',
  'By',
  'MaxBy',
  'MinBy',
  'ArgMax',
  'ArgMin',
  'Unique',
  'Partition',
  'ChunkBy',
  'GroupBy',
  'Tabulate',
  'Iterate',
  'FixedPoint',
  'Composition',
  'At',
]);

/** Whether the library operator `head`, on the operands `ops`, only calls the
 * function literals among them. `Table` does when its other operands are sizes,
 * `Table(j => j*t, 3)`: an iterator, `Table(x*k, (k, 1, 2))` or
 * `Table(x*k, k in xs)`, binds a name. */
function callsItsLiterals(head: string, ops: readonly Expression[]): boolean {
  if (head !== 'Table') return CALLS_ITS_LITERALS.has(head);
  const [body, ...specs] = ops;
  return (
    body !== undefined &&
    isFunction(body, 'Function') &&
    !specs.some(
      (op) =>
        isFunction(op) &&
        (['Tuple', 'Pair', 'Triple', 'Element'].includes(op.operator) ||
          // An iterator that is not yet a tuple. `(3)` is a size.
          (op.operator === 'Delimiter' && isFunction(op.op1, 'Sequence')))
    )
  );
}

/** The parts of a block that hold the function literal of a local function:
 * `let f = z => z*p`, `f = z => z*p` and `function f(z) { z*p }`, and the
 * dictionary that holds one in a field: `{f: z => z*p}`. */
const HOLDS_LOCAL_FUNCTION: ReadonlySet<string> = new Set([
  'Block',
  'Declare',
  'Assign',
  'DefineFunction',
  'KeyValuePair',
  'Dictionary',
  'Typed',
]);

/**
 * Whether `part`, an operand of the raw node `node` or a part of it
 * (`mapScopedOperands()`), is a function literal that is a part of the formula
 * that holds `node`: a formula of the caller is read in its body as in the rest
 * of the formula, except that its parameters are not names of the caller. It is:
 *
 * - the literal that `node` applies (`appliedLiteral()`);
 * - the literal given to an operator that only calls it, as
 *   `map(j => j*t, xs)` (`CALLS_ITS_LITERALS`);
 * - the literal that is the body of another one, `j => (i => i*j*t)`;
 * - the literal of a function that a block declares or assigns, or a statement of
 *   a block;
 * - the literal that is a value of a dictionary, `{f: z => z*t}`.
 */
function isFormulaLiteral(node: Expression, part: Expression): part is Call {
  if (!isFunction(part, 'Function') || part.isCanonical) return false;
  if (!isFunction(node) || node.isCanonical) return false;
  if (node.operator === 'Function') return part === node.op1;
  // A qualified call: `std::map(j => j*t, xs)` is `Apply(Module(Map), …)`.
  if (
    node.operator === 'Apply' &&
    isFunction(node.op1, 'Module') &&
    isSymbol(node.op1.op1)
  )
    return callsItsLiterals(node.op1.op1.symbol, node.ops.slice(1));
  if (
    callsItsLiterals(node.operator, node.ops) ||
    HOLDS_LOCAL_FUNCTION.has(node.operator)
  )
    return isLibraryOperator(node);
  return part === appliedLiteral(node);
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

/** The names of the parameters of `after`, a copy of the literal `before`, that
 * are not those of `before`, by their names in `before`. */
function renamedParameters(
  before: Call,
  after: Call
): ReadonlyMap<string, string> {
  const to = after.ops.slice(1).map(functionLiteralParameterName);
  return new Map(
    before.ops
      .slice(1)
      .map((x, i): [string, string] => [functionLiteralParameterName(x), to[i]])
      .filter(([from, name]) => from !== name)
  );
}

/** The call `call` with the names `names` for its named arguments. */
function relabelArguments(
  call: Call,
  names: ReadonlyMap<string, string>
): Expression {
  return rebuildRaw(
    call,
    call.ops.map((op) => {
      if (!isFunction(op, 'NamedArgument') || !isString(op.op1)) return op;
      const name = names.get(op.op1.string);
      return name === undefined
        ? op
        : rebuildRaw(op, [op.engine.string(name), ...op.ops.slice(1)]);
    })
  );
}

/** The function literals of the functions that the raw block `node` declares,
 * each with the name of the function, in the order of the statements. The literal of
 * an assignment is not one of them: the names of the arguments of a call are then
 * those of the declared type, which do not change. */
function localFunctions(
  node: Expression
): readonly { name: string; literal: Call }[] {
  const block = blockParts(node);
  if (!block) return [];
  const result: { name: string; literal: Call }[] = [];
  const add = (name: Expression | undefined, literal: Expression) => {
    if (isSymbol(name) && isFunction(literal, 'Function'))
      result.push({ name: name.symbol, literal });
  };
  block.parts.forEach(({ part, names }, i) => {
    if (isFunction(part, 'DefineFunction') && part.nops >= 2)
      add(part.op1, part.op2);
    // The value of a `Declare` is the part after its target.
    const target = block.parts[i - 1]?.part;
    if (isSymbol(target) && names.size > 0) add(target, part);
  });
  return result;
}

// A walk asks for the functions of a block at each statement.
const functionsOfBlocks = new WeakMap<Expression, ReadonlySet<string>>();

/** The names of the functions that the raw block `node` declares, except those
 * with a `hold` or a `bind` parameter. */
function declaredFunctions(node: Expression): ReadonlySet<string> {
  const known = functionsOfBlocks.get(node);
  if (known) return known;
  const names = new Set(localFunctions(node).map(({ name }) => name));
  if (names.size > 0 && isFunction(node))
    for (const op of node.ops) {
      const statement = typedStatement(op);
      // The third operand has the attributes of the parameters.
      if (
        isFunction(statement, 'DefineFunction') &&
        statement.nops > 2 &&
        isSymbol(statement.op1)
      )
        names.delete(statement.op1.symbol);
    }
  functionsOfBlocks.set(node, names);
  return names;
}

/**
 * `copy`, a copy of `node` where a parameter of a literal can have another name,
 * with that name for the arguments of its calls too: `(j => j*t)(j: 3)` becomes
 * `(j_1 => j_1*t)(j_1: 3)`, and `{ let f = j => j*t; f(j: 3) }` becomes
 * `{ let f = j_1 => j_1*t; f(j_1: 3) }`.
 */
function withArgumentNames(node: Call, copy: Expression): Expression {
  if (copy === node || !isFunction(copy)) return copy;
  const before = appliedLiteral(node);
  const after = before && appliedLiteral(copy);
  if (after && after !== before)
    return relabelArguments(copy, renamedParameters(before, after));

  const written = localFunctions(node);
  if (written.length === 0) return copy;
  const functions = new Map<string, ReadonlyMap<string, string>>();
  localFunctions(copy).forEach(({ name, literal }, i) => {
    const names = renamedParameters(written[i].literal, literal);
    if (names.size > 0)
      functions.set(name, new Map([...(functions.get(name) ?? []), ...names]));
  });
  if (functions.size === 0) return copy;
  type Functions = typeof functions;
  const visit = (
    x: Expression,
    visible: Functions,
    memo: Map<Expression, Expression>
  ): Expression => {
    if (!isFunction(x) || x._numericStore !== undefined) return x;
    let result = memo.get(x);
    if (!result) {
      const below = byNames({ visible, memo }, (hidden) => ({
        visible: new Map([...visible].filter(([name]) => !hidden.has(name))),
        memo: new Map<Expression, Expression>(),
      }));
      const ops = mapScopedOperands(x, (part, bound) => {
        // The locals of `copy` are the functions themselves.
        const inner = below(x === copy ? NO_NAMES : bound);
        return visit(part, inner.visible, inner.memo);
      });
      const call = rebuildRaw(x, ops) as Call;
      const names = visible.get(x.operator);
      result = names ? relabelArguments(call, names) : call;
      memo.set(x, result);
    }
    return result;
  };
  return visit(copy, functions, new Map());
}

function parameterPositions(call: Call): Visit | undefined {
  return parameterPaths.has(call)
    ? (i) => parameterPaths.has(call.ops[i])
    : undefined;
}

const NO_NAMES: ReadonlySet<string> = new Set();

type Frame = {
  call: Call;
  visit?: Visit;
  active: boolean;
  /** Whether the node is in the formula of an operator below the formula
   * (`Visit`). */
  nested: boolean;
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
    // An initializer reads the names around the block (`blockParts()`).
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

type BoundPart = readonly [part: Expression, names: ReadonlySet<string>];

/** The parts of the operand `i` of the call `call`, each with the names that
 * `call` binds in it. The call can be a function literal, and the operand is not
 * the formula of a calculus operator. */
function boundParts(call: Call, i: number): readonly BoundPart[] {
  const operand = call.ops[i];
  if (call.operator === 'Function')
    return [[operand, new Set(literalParameters(call))]];
  if (nestedFormulaIndex(call) !== undefined) return [[operand, NO_NAMES]];
  // `std::sum(…)` binds the names that `sum(…)` binds.
  const name = i > 0 ? qualifiedName(call) : undefined;
  if (name !== undefined)
    return boundParts(rebuildRaw(call, call.ops.slice(1), name) as Call, i - 1);
  const names = namesBoundIn(call, i);
  const outside = outsidePartsAt(call, i, declaredBinders(call));
  if (!outside) return [[operand, names]];
  const parts: BoundPart[] = [];
  someOperandPart(operand, outside, undefined, names, (part, inner) => {
    parts.push([part, inner ?? NO_NAMES]);
    return false;
  });
  return parts;
}

/** The name of the operator that `Apply(limit, …)` or `Apply(Module(Limit), …)`
 * calls. */
function calledName(call: Call): string | undefined {
  if (call.operator !== 'Apply') return undefined;
  return (
    qualifiedName(call) ?? (isSymbol(call.op1) ? call.op1.symbol : undefined)
  );
}

/** The index of the formula in the operands of `call`, when it is a call of a
 * calculus operator. */
function nestedFormulaIndex(call: Call): number | undefined {
  if (isFormulaHead(call.operator)) return 0;
  return isFormulaHead(calledName(call) ?? '') ? 1 : undefined;
}

/** What a formula binds around an `evaluate(...)` that the program writes in it. */
type BoundAround = {
  names: ReadonlySet<string>;
  /** When the `evaluate` is in the formula of another calculus operator, the
   * variables of the operators around that one. */
  variables: ReadonlySet<string>;
};

/**
 * The names that the formula in the operands `ops` of the calculus operator `head`
 * binds around each written `evaluate(...)`: the indexes, the locals of the blocks and
 * the parameters of the function literals. The variables of `head` and those of the
 * operators inside the formula are not among them: such a name in the value is the
 * variable. A name that a literal assigns counts for the escapes in it, and one that
 * the formula assigns counts for the escapes in another operator.
 *
 * An `evaluate` runs before the formula. When it reads one of these names, the
 * operator stays unevaluated (`readsBoundName()`).
 */
export function namesBoundAroundRequests(
  head: string,
  ops: readonly Expression[]
): ReadonlyMap<Expression, BoundAround> {
  const found = new Map<Expression, BoundAround>();
  if (!ops[0]) return found;
  const formula = formulaBody(head, ops);
  if (!holdsNode(formula, (x) => quotationOperator(x) !== undefined))
    return found;
  const assigned = assignedNames(formula);
  // `own` holds the variables of the innermost operator.
  type Context = BoundAround & {
    own: ReadonlySet<string>;
    seen: Set<Expression>;
  };
  const contexts = new Map<string, Context>();
  const contextOf = (
    names: ReadonlySet<string>,
    variables: ReadonlySet<string>,
    own: ReadonlySet<string>
  ): Context => {
    const key = JSON.stringify(
      [names, variables, own].map((x) => [...x].sort())
    );
    let context = contexts.get(key);
    if (!context)
      contexts.set(key, (context = { names, variables, own, seen: new Set() }));
    return context;
  };
  const pending: [Expression, Context][] = [
    [
      formula,
      contextOf(
        formulaParameters(head, ops),
        NO_NAMES,
        formulaReadNames(head, ops)
      ),
    ],
  ];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [node, context] = next;
    if (!isFunction(node) || node._numericStore !== undefined) continue;
    if (constructed.has(node) || context.seen.has(node)) continue;
    context.seen.add(node);
    const quotation = quotationOperator(node);
    if (quotation !== undefined) {
      if (quotation !== 'Evaluate' && quotation !== 'ReleaseHold') continue;
      const known = found.get(node);
      found.set(node, {
        names: withNames(context.names, known?.names ?? NO_NAMES),
        variables: withNames(context.variables, known?.variables ?? NO_NAMES),
      });
      continue;
    }
    const nestedAt = nestedFormulaIndex(node);
    node.ops.forEach((op, i) => {
      if (!isFunction(op)) return;
      if (i === nestedAt) {
        const inner = i === 0 ? node.operator : calledName(node)!;
        const args = node.ops.slice(i);
        const own = formulaReadNames(inner, args);
        const names = withNames(formulaParameters(inner, args), assigned);
        pending.push([
          formulaBody(inner, args),
          contextOf(
            withNames(withoutNames(context.names, own), names),
            withNames(context.variables, context.own),
            own
          ),
        ]);
        return;
      }
      for (const [part, bound] of boundParts(node, i)) {
        const names = isFormulaLiteral(node, part)
          ? withNames(bound, assignedNames(part))
          : bound;
        pending.push([
          part,
          contextOf(
            withNames(context.names, names),
            context.variables,
            context.own
          ),
        ]);
      }
    });
  }
  return found;
}

/** The name of the library operator that the raw node `node` calls with its
 * qualified name: `Random` for `std::random()`, which is `Apply(Module(Random))`. */
function qualifiedName(node: Expression): string | undefined {
  return isFunction(node, 'Apply') &&
    isFunction(node.op1, 'Module') &&
    isSymbol(node.op1.op1)
    ? node.op1.op1.symbol
    : undefined;
}

/** Whether operand `i` of the raw call `call` is a value: an `evaluate(...)` there
 * can be replaced by its operand. In another position, `evaluate` asks for a computed
 * name or a unit (`polynomialDegree(x^3, evaluate(v))`), or gives a value to an
 * operator or a function that holds its operand. The formula of the caller is not read
 * there either (`requestComputedNames()`). The clauses of an index are not values:
 * their bounds are. */
function isValuePosition(call: Call, i: number): boolean {
  if (appliedLiteral(call)) return true;
  const qualified = qualifiedName(call);
  const head = qualified ?? call.operator;
  const index = qualified === undefined ? i : i - 1;
  if (isFormulaHead(head)) return true;
  if (HOLDS_LOCAL_FUNCTION.has(head)) return true;
  // The body of a literal, which can have no parameter.
  if (call.operator === 'Function') return i === 0;
  const def = call.engine.lookupDefinition(head);
  if (!isOperatorDef(def) || !def.operator.lazy) return true;
  // The second operand of `Factor` is a variable.
  if (head === 'Factor')
    return index === 0 && !isFunction(call.ops[i], 'NamedArgument');
  if (declaredBinders(call)) return index === 0;
  return (
    head === 'Pipe' ||
    // A loop with an iterator is a binder.
    head === 'Loop' ||
    BINDS_NO_NAME.has(head) ||
    isFieldCall(call) ||
    isCollectionReduction(
      head,
      qualified === undefined ? call.nops : call.nops - 1
    ) ||
    callsItsLiterals(head, call.ops)
  );
}

/** The operands of the raw node `node` when it is a call of the library operator
 * `Table`, also a qualified one. */
function tableOperands(node: Call): readonly Expression[] | undefined {
  if (qualifiedName(node) === 'Table') return node.ops.slice(1);
  return node.operator === 'Table' && isLibraryOperator(node)
    ? node.ops
    : undefined;
}

/** Whether operand `i` of the raw call `call` is evaluated, so that a `Table` in it
 * can be the expression that it stands for. An operator that inspects its operand
 * as written, as `IsSame` and `Head` do, and a function with a `hold` parameter
 * keep the table. */
function isTablePosition(call: Call, i: number): boolean {
  if (isQuotedOperand(call.operator, i)) return isFormulaHead(call.operator);
  const quotation = quotationOperator(call);
  if (quotation !== undefined) return quotation === 'Evaluate';
  if (!isLibraryOperator(call) && qualifiedName(call) === undefined) {
    const def = call.engine.lookupDefinition(call.operator);
    // A function that holds only some arguments has a handler for their roles.
    if (isOperatorDef(def) && def.operator.operands !== undefined)
      return def.operator.operandRoles(call.ops)?.[i] === 'value';
  }
  if (tableOperands(call) || declaredBinders(call)) return true;
  return isValuePosition(call, i);
}

/**
 * The operands `ops` of a calculus operator, as written, where each `Table` of the
 * formula that has an iterator is the expression that it stands for
 * (`expandedTable()`): `table(k*p, (k, 3))` becomes `tabulate(k => k*p, 3)`, and
 * `table(k*p, k in xs)` becomes `[k*p for k in xs]`.
 *
 * `Table` declares no binding site, so the walks of a formula do not see that an
 * iterator binds a name. They see it in the literal or in the comprehension: they
 * read the formula of the caller in the body, and an index that would capture a
 * name of it gets another name. The canonical form is the same.
 *
 * A stage of a pipe that is a table with no slot, `p |> table((k, 1, 3))`, stays as
 * written: the type of the value of the pipe decides which operand it is.
 */
export function withoutTableIterators(ops: Expression[]): Expression[] {
  if (!ops[0]) return ops;
  if (
    !holdsNode(
      ops[0],
      (x) => isFunction(x) && !x.isCanonical && !!tableOperands(x)?.[1]
    )
  )
    return ops;
  const memo = new Map<Expression, Expression>();
  let depth = 0;
  const visit = (node: Expression): Expression => {
    if (!isFunction(node) || node.isCanonical || constructed.has(node))
      return node;
    if (depth >= MAX_NESTED_FORMULA_DEPTH) return node;
    let result = memo.get(node);
    if (!result) {
      depth += 1;
      const isBinder =
        tableOperands(node) !== undefined ||
        (!isFormulaHead(node.operator) && declaredBinders(node) !== undefined);
      result = rebuildRaw(
        node,
        node.ops.map((op, i) => {
          if (!isTablePosition(node, i)) return op;
          // The clause of an index: its bounds are values.
          if (isBinder && i > 0 && isFunction(op, 'Element'))
            return rebuildRaw(
              op,
              op.ops.map((x) => expanded(visit(x)))
            );
          const x = visit(op);
          return node.operator === 'Pipe' &&
            i > 0 &&
            freeAnonymousSlots(op).size === 0
            ? x
            : expanded(x);
        })
      );
      depth -= 1;
      memo.set(node, result);
    }
    return result;
  };
  const expanded = (node: Expression): Expression => {
    if (!isFunction(node) || node.isCanonical) return node;
    const table = tableOperands(node);
    return (table?.[1] && expandedTable(table)) || node;
  };
  const formula = expanded(visit(ops[0]));
  return formula === ops[0] ? ops : [formula, ...ops.slice(1)];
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
 * An explicit stack also handles very deep held syntax. `inFormula` is true for
 * the formula of a calculus operator. */
export function* quotationRequests(
  body: Expression,
  mode: 'construct' | 'scan' | 'store' = 'construct',
  rewrite?: (request: Call) => Expression,
  inFormula = false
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
  // A nested formula has no request when the formula holds no escape.
  let holdsEscape: boolean | undefined;
  const visits = (frame: Frame, i: number): boolean => {
    const position = frame.visit?.(i);
    if (position !== 'nested') return !!position;
    return (holdsEscape ??= holdsNode(body, (x) => {
      const op = quotationOperator(x);
      return op === 'Evaluate' || op === 'ReleaseHold';
    }));
  };
  const outside = newRecord();
  const records = new Map<string, typeof outside>();
  const recordOf = (
    nested: boolean,
    functions: ReadonlySet<string>,
    parameters: ReadonlySet<string>
  ) => {
    if (!nested && functions.size + parameters.size === 0) return outside;
    const key = JSON.stringify([nested, [...functions], [...parameters]]);
    let record = records.get(key);
    if (!record) records.set(key, (record = newRecord()));
    return record;
  };
  const inert = storing ? new Map<Expression, Expression>() : undefined;
  let requests = 0;
  let node = body;
  let active = true;
  let nested = false;
  let functions = NO_NAMES;
  let parameters = NO_NAMES;
  let record = outside;
  for (;;) {
    const { seen, copies } = record;
    const copy = (active ? copies : inert)?.get(node);
    const implicit =
      active && !nested && isSymbol(node) && parameterReads.get(node);
    if (implicit) {
      requests++;
      const value = rewrite ? rewrite(implicit) : yield implicit;
      if (value !== undefined && value !== implicit) {
        node = value;
        // A scope exit can turn this read into a captured splice.
        if (rewrite && isFunction(value) && quotationOperator(value))
          parameterPaths.add(value);
      }
    } else if (copy) node = copy;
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
        (parameterPaths.has(node)
          ? !nested
          : parameters.size === 0 || !node.has([...parameters]))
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
            ? (childPositions(node, inFormula, functions) ??
              (nested ? undefined : parameterPositions(node)))
            : undefined;
        if (visit || (storing && !node.isCanonical))
          stack.push({
            call: node,
            visit,
            active,
            nested,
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
        while (frame.next < call.nops && !visits(frame, frame.next))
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
            nested: frame.nested,
            functions: frame.functions,
            parameters: frame.parameters,
            next: 0,
            requests,
          });
          continue;
        }
        active = position === true || position === 'nested';
        const operand = frame.next - 1;
        nested = frame.nested || position === 'nested';
        functions = functionsBelow(call, operand, frame.functions);
        parameters = frame.parameters;
        if (!inFormula && node === appliedLiteral(call))
          parameters = withNames(
            parameters,
            new Set(literalParameters(node as Call))
          );
        record = recordOf(nested, functions, parameters);
        break;
      }
      stack.pop();
      active = frame.active;
      ({ nested, functions, parameters } = frame);
      record = recordOf(nested, functions, parameters);
      const reusable =
        frame.visit !== bounds && (frame.requests === requests || rewrite);
      if (active && reusable) record.seen.add(call);
      node = frame.changed
        ? call.engine.function(call.operator, frame.changed, { form: 'raw' })
        : call;
      if (frame.changed && parameterPaths.has(call)) parameterPaths.add(node);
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

/** `inFormula` is as in `quotationRequests()`. */
export function hasQuotationRequests(
  body: Expression,
  inFormula = false
): boolean {
  return !quotationRequests(body, 'scan', undefined, inFormula).next().done;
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
 * (`function-utils.ts`) rewrites these formulas, and the pending ones. */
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
 * or an `NSolve`, the variables of a `JacobianMatrix`, and the written
 * variable of a pending formula, which gets its scope when its requests have
 * run. An empty list is for a pending formula that is a function literal,
 * which binds its own variable.
 *
 * `undefined` for every other node, and when the variables are not known: an
 * `evaluate(...)` supplies one that `nameOf` does not know, or none is
 * written. The names of the formula then stay, since replacing one could
 * choose the variable. */
export function unscopedFormulaVariables(
  expr: Expression,
  nameOf: (variable: Expression) => string | undefined = (variable) =>
    isSymbol(variable) ? variable.symbol : undefined
): readonly string[] | undefined {
  const head = expr.operator;
  if (
    !isFormulaHead(head) ||
    !isFunction(expr) ||
    !expr.isCanonical ||
    constructed.has(expr) ||
    !isLibraryOperator(expr)
  )
    return undefined;
  const names: string[] = [];
  if (head === 'JacobianMatrix' || isSolverHead(head)) {
    for (const variable of solverVariables(expr)) {
      const name = nameOf(variable);
      if (name === undefined) return undefined;
      names.push(name);
    }
  } else {
    if (!pendingFormula(expr)) return undefined;
    for (const i of formulaSpecs(head, expr.ops)) {
      const spec = expr.ops[i];
      const name = nameOf(isFormulaClause(head, spec) ? spec.op1 : spec);
      if (name === undefined) return undefined;
      names.push(name);
    }
    if (names.length === 0 && isFunction(expr.op1, 'Function')) return names;
  }
  return names.length === 0 ? undefined : names;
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
 * unknown. In the same way, `rewrite` gets the names that the formula binds around
 * the request (`namesBoundAroundRequests()`): they are not names of the caller. */
export function rewriteQuotedOperand(
  expr: Expression,
  index: number,
  operand: Expression,
  rewrite: (request: Expression, bound?: readonly string[]) => Expression,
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
    if (!qualified && expr.isCanonical && !pendingFormula(expr)) {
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
  if (!isFormulaHead(head) || !isFunction(expr))
    return quotationRequests(operand, 'construct', rewrite).next().value;
  const bound = namesBoundAroundRequests(
    head,
    expr.operator === 'Apply' ? expr.ops.slice(1) : expr.ops
  );
  return quotationRequests(
    operand,
    'construct',
    (request) => {
      const around = bound.get(request);
      return rewrite(request, [
        ...(around?.names ?? []),
        ...(around?.variables ?? []),
      ]);
    },
    true
  ).next().value;
}

/** The canonical form of the operand of `request`, below the names `bound` of the
 * formula: an index `i` is not the imaginary unit. */
export function canonicalRequestOperand(
  request: Call,
  bound: readonly string[]
): Expression {
  const ce = request.engine;
  const operand = quotationArgument(request);
  const constants = bound.filter((name) => {
    const def = ce.lookupDefinition(name);
    return isValueDef(def) && def.value.isConstant;
  });
  if (constants.length === 0) return operand.canonical;
  const scope = { parent: ce.context.lexicalScope, bindings: new Map() };
  return ce._inScope(scope, () => {
    for (const name of constants) ce.declare(name, 'unknown');
    return operand.canonical;
  });
}

/** `request`, with its operand in canonical form when it holds a calculus operator:
 * the reads of parameters in the formula of that operator are then marked
 * (`requestComputedNames()`), and get their values. */
export function canonicalRequest(
  request: Expression,
  bound: readonly string[]
): Expression {
  if (!isFunction(request) || !holdsFormulaHead(quotationArgument(request)))
    return request;
  return rebuildRaw(request, [
    ...request.ops.slice(0, -1),
    canonicalRequestOperand(request, bound),
  ]);
}

/** Once a parameter read has supplied a symbolic value, preparing the
 * delayed formula must insert it as data. Evaluating it again could read
 * the point of the derivative instead of the original argument. */
export function captureFormulaRequest(
  request: Expression,
  replacement: Expression
): Expression {
  if (
    request === replacement ||
    !isFunction(request) ||
    !isFunction(replacement) ||
    quotationOperator(request) !== 'Evaluate' ||
    !isSymbol(quotationArgument(request))
  )
    return replacement;
  const value = quotationArgument(replacement);
  if (isNumber(value)) return replacement;
  const ce = request.engine;
  const hold = markConstructedQuotation(ce._fn('Hold', [value]));
  return ce.function('ReleaseHold', [hold], { form: 'raw' });
}

/** The free names of `expr`, the operand of a request or its value, with an explicit
 * stack for a very deep operand. The names of the functions that it calls are among
 * them, and so is the variable of a `D`, a `Series` or an indefinite `Integrate`,
 * whose value is a function of it. */
export function namesReadBy(expr: Expression): ReadonlySet<string> {
  const read = new Set<string>();
  const seen = new Map<ReadonlySet<string>, Set<Expression>>();
  const pending: [Expression, ReadonlySet<string>][] = [[expr, NO_NAMES]];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [node, hidden] = next;
    if (isSymbol(node) && !hidden.has(node.symbol)) read.add(node.symbol);
    if (isDictionary(node))
      for (const value of node.values) pending.push([value, hidden]);
    if (!isFunction(node) || node._numericStore !== undefined) continue;
    const symbol = writtenOutSymbol(node)?.symbol;
    for (const name of [
      node.operator,
      ...(symbol ? [symbol] : []),
      ...(resultVariableNames(node) ?? []),
    ])
      if (!hidden.has(name)) read.add(name);
    let done = seen.get(hidden);
    if (!done) seen.set(hidden, (done = new Set()));
    if (done.has(node)) continue;
    done.add(node);
    // A solver, and a numerical operator that writes no variable, bind names that
    // `mapScopedOperands()` does not give.
    const unknowns = isSolverHead(node.operator)
      ? formulaReadNames(node.operator, node.ops)
      : NO_NAMES;
    const implicit = implicitFormulaVariables(node) ?? NO_NAMES;
    mapScopedOperands(node, (part, names) => {
      const own = part === node.op1 ? withNames(unknowns, implicit) : unknowns;
      pending.push([part, withNames(withNames(hidden, names), own)]);
      return part;
    });
  }
  return read;
}

/** Whether `node` is an `evaluate(...)` that the program writes. */
function isWrittenRequest(node: Expression): boolean {
  return quotationOperator(node) === 'Evaluate' && !parameterPaths.has(node);
}

/** Whether a written `evaluate(...)` reads a name that the formula binds around it,
 * for the result `around` of `namesBoundAroundRequests()`. The names in the value of a
 * variable of the program are names of the formula too, and so is a name that the
 * operand computes or releases from a quotation, which can be any name. `isLocal` is
 * true for a parameter or a local of the running function, whose value has names of
 * the caller. Without it, only the names that the operand writes are read. */
export function readsBoundName(
  around: ReadonlyMap<Expression, BoundAround>,
  isLocal?: (symbol: Expression) => boolean
): boolean {
  return [...around].some(([request, { names, variables }]) => {
    if (names.size === 0 || !isWrittenRequest(request)) return false;
    const operand = quotationArgument(request as Call);
    const isBound = (read: ReadonlySet<string>) =>
      [...names].some((name) => read.has(name));
    const read = namesReadBy(operand);
    if (isBound(read)) return true;
    // `evaluate(symbol(nm))` asks for a name, not for its value.
    if (!isLocal || isComputedNameCall(operand)) return false;
    if (holdsNode(operand, givesHiddenName)) return true;
    return [...read].some((name) => {
      if (variables.has(name)) return false;
      const symbol = operand.engine.symbol(name, { canonical: false });
      const value = isLocal(symbol) ? undefined : programValue(symbol);
      return value !== undefined && isBound(namesOfFormula(value));
    });
  });
}

/** `formula`, the first operand of a calculus operator that stays unevaluated, with
 * the value of each variable of the program that a written `evaluate(...)` reads: a
 * later assignment does not change the result. A name that the formula binds and a
 * variable of an operator around the `evaluate` are not variables of the program.
 *
 * When the formula has a hidden name, or a binder in the operand would capture a
 * value, the operand is put in a `ReleaseHold`. It is then a hidden name itself
 * (`givesHiddenName()`), and no later evaluation gives the operator a value. */
export function withValuesInRequests(
  formula: Expression,
  around: ReadonlyMap<Expression, BoundAround>,
  isLocal: (symbol: Expression) => boolean
): Expression {
  const isHidden = holdsNode(formula, givesHiddenName);
  const rewrite = (request: Call): Expression => {
    const bound = around.get(request);
    if (!bound || !isWrittenRequest(request)) return request;
    const operand = quotationArgument(request);
    const names = withoutNames(
      withoutNames(namesReadBy(operand), bound.names),
      bound.variables
    );
    let isKept = isHidden;
    let value = withScopedValues(
      operand,
      names,
      (symbol) => (isLocal(symbol) ? undefined : programValue(symbol)),
      NO_NAMES,
      () => (isKept = true)
    );
    // A `ReleaseHold` of another call than `Hold` is a hidden name already.
    const isWrapped =
      isFunction(value, 'ReleaseHold') &&
      isFunction(value.op1) &&
      givesHiddenName(value);
    if (isKept && !isWrapped)
      value = value.engine.function('ReleaseHold', [value], { form: 'raw' });
    return rebuildRaw(request, [...request.ops.slice(0, -1), value]);
  };
  return quotationRequests(formula, 'construct', rewrite, true).next()
    .value as Expression;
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
        if (!offset && expr.isCanonical && !pendingFormula(expr))
          return undefined;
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

export {
  deferFormula,
  formulaBinder,
  pendingFormula,
  isUnboundPendingScope,
} from './operand-evaluation.js';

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

/** The names of `names` that are not in `hidden`. */
function withoutNames(
  names: ReadonlySet<string>,
  hidden: ReadonlySet<string>
): ReadonlySet<string> {
  return new Set([...names].filter((name) => !hidden.has(name)));
}

/** The formula in the operands `ops` of the operator `head`: the operand, or the
 * body of a function literal. */
export function formulaBody(
  head: string,
  ops: readonly Expression[]
): Expression {
  return formulaLiteral(head, ops)?.body ?? ops[0];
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
 * A variable that is computed later, as in `D(f, evaluate(v))`, is computed in
 * the call too: `f(evaluate(v))`. `valueOf` gives the value of a parameter or a
 * local, so that `D(f, x, evaluate(v))` with `x` for `v` is a derivative of
 * `f(x)`. A variable with an order of 0 is an argument only when there is no
 * other: `D(f, [x, 0])` is `f(x)`, and `D` drops the `y` of `D(f, x, [y, 0])`.
 *
 * `undefined` when `head` is another operator (`callsFormulaName()`), when it
 * names no variable, when the variable is the name `f` itself, and when the name
 * of a computed variable is not known.
 */
export function callOfFormulaName(
  head: string,
  ops: readonly Expression[],
  valueOf?: (symbol: Expression & { symbol: string }) => Expression | undefined
): Expression | undefined {
  const name = ops[0];
  if (!callsFormulaName(head) || !isSymbol(name)) return undefined;
  const ce = name.engine;
  const args: Expression[] = [];
  // One argument for each variable: `D(f, x, x)` is the second derivative of
  // `f(x)`.
  const seen = new Set(['Nothing']);
  // The name of a computed variable: `x` for `evaluate(v)` when `v` holds `x`.
  const nameOf = (request: Expression): string | undefined => {
    const variable = quotationArgument(request as Call);
    const value = isFunction(variable, 'Hold')
      ? variable.op1
      : isSymbol(variable)
        ? valueOf?.(variable)
        : undefined;
    return isSymbol(value) ? value.symbol : undefined;
  };
  const specs = [...formulaSpecs(head, ops)];
  const differentiated = specs.filter((i) => {
    let order = head === 'D' ? formulaOrder(ops[i]) : undefined;
    if (order && isForcedOperand(order))
      order = quotationArgument(order as Call);
    if (isSymbol(order)) order = valueOf?.(order);
    return !(isNumber(order) && order.isSame(0));
  });
  for (const i of differentiated.length > 0 ? differentiated : specs) {
    const request = formulaNameRequest(head, ops[i]);
    const computed = request && nameOf(request);
    if (request && computed === undefined) return undefined;
    const variables =
      computed !== undefined
        ? [computed]
        : formulaVariableNames(head, [name, ops[i]]);
    for (const variable of variables) {
      if (variable === name.symbol) return undefined;
      if (seen.has(variable)) continue;
      seen.add(variable);
      args.push(request ?? ce.symbol(variable, { canonical: false }));
    }
  }
  if (args.length === 0) return undefined;
  return ce.function(name.symbol, args, { form: 'raw' });
}

/** The variables in which the operator `head` reads its formula: those that it
 * names (`formulaVariableNames()`), or the parameter of a function literal
 * written as the formula. */
export function formulaReadNames(
  head: string,
  ops: readonly Expression[]
): Set<string> {
  return (
    formulaLiteral(head, ops)?.variables ?? formulaVariableNames(head, ops)
  );
}

/** Whether the operator `head`, on the operands `ops`, is a derivative or an
 * antiderivative that names no variable, as `D(j => p*j)`: it looks for the
 * variable in the names that are free in the formula, so a parameter must have
 * its value there. */
export function infersVariable(
  head: string,
  ops: readonly Expression[]
): boolean {
  return (
    isFunction(ops[0], 'Function') &&
    ((head === 'D' && formulaVariableNames(head, ops).size === 0) ||
      (head === 'Integrate' && ops.length === 1))
  );
}

/** Whether an operand after the formula of a calculus operator, in its operands
 * `ops`, reads a parameter that holds a collection: a variable, a bound or a
 * point. */
function specsReadList(
  ops: readonly Expression[],
  valueOf: (symbol: Expression) => Expression | undefined
): boolean {
  return ops
    .slice(1)
    .some((spec) =>
      [...symbolsOf(spec)].some((x) => valueOf(x)?.isCollection === true)
    );
}

/** The first of the operands `ops` of the operator `head`, with `rewrite`
 * applied to the formula: the operand, or the body of a function literal.
 * `rewriteParameter` is applied to the parameters of the literal. */
function rewriteFormula(
  head: string,
  ops: readonly Expression[],
  rewrite: (formula: Expression) => Expression,
  rewriteParameter: (parameter: Expression) => Expression = (x) => x
): Expression {
  const literal = formulaLiteral(head, ops);
  if (!literal) return rewrite(ops[0]);
  const written = ops[0] as Call;
  const body = rewrite(literal.body);
  const before = written.ops.slice(1);
  const parameters = before.map(rewriteParameter);
  if (body === literal.body && parameters.every((x, i) => x === before[i]))
    return written;
  const result = written.engine.function('Function', [body, ...parameters], {
    form: 'raw',
  });
  if (parameterPaths.has(written) || parameterPaths.has(body))
    parameterPaths.add(result);
  return result;
}

/** Whether a slot (`_`, `_1`, …) in the formula of the operator `head` is the
 * variable of the operator: the operator names no variable, and its formula is
 * more than a name. The `_` of `limit(_^2, 2)` is the variable, also in a
 * callback; the `_` of `limit(_, 2)` receives a formula. */
export function bindsSlot(head: string, ops: readonly Expression[]): boolean {
  return !isSymbol(ops[0]) && formulaVariableNames(head, ops).size === 0;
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

// A plain coefficient can stay bound to its parameter in the canonical
// formula. This keeps numeric lowering and paired list evaluation on the
// same path as a written scalar. Keep the original operands alongside it
// for an argument that contributes syntax or changes the result shape.
const parameterFormulas = new WeakMap<
  Expression,
  {
    raw: readonly Expression[];
    /** `written` is the scope where the node is, when it is a copy. */
    bind: (args: readonly Expression[], written?: Scope) => Expression;
    symbols: readonly Expression[];
    /** True when a copy got the formula from the node it copies. */
    carried?: boolean;
    /** Gives the names of the caller back to a node bound with `raw`, when `raw`
     * has temporary names. `bind` calls it. */
    restore?: RestoreNames;
  }
>();

type BindOperands = (
  args: readonly Expression[],
  written?: Scope
) => Expression;
type RestoreNames = (bound: Expression) => Expression;

/** `bind`, which binds the operands of a calculus operator, followed by
 * `restore`. */
export function bindAndRestore(
  bind: BindOperands,
  restore: RestoreNames | undefined
): BindOperands {
  return restore ? (args, written) => restore(bind(args, written)) : bind;
}

/**
 * The function that gives the names of the caller back in place of the temporary
 * names in the operands as written of the operators below `formula`, or
 * `undefined` when they have none. `spliceNestedFormulas()` puts these operands
 * in the formula of the outer operator, which is then bound without the operators
 * that hold the names.
 */
export function restoreOfNestedFormulas(
  formula: Expression
): RestoreNames | undefined {
  const restores = new Set<RestoreNames>();
  const seen = new Set<Expression>();
  const pending = [formula];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    seen.add(node);
    const nested = parameterFormulas.get(node);
    if (nested?.restore) restores.add(nested.restore);
    // One at a time: a list can have more elements than a call can have arguments.
    for (const op of node.ops) pending.push(op);
    for (const op of nested?.raw ?? []) pending.push(op);
  }
  if (restores.size === 0) return undefined;
  return (bound) => [...restores].reduce((x, restore) => restore(x), bound);
}

export function parameterFormula(call: Expression) {
  return parameterFormulas.get(call);
}

/**
 * Give `copy`, a copy of the calculus node `call`, the formula of `call`
 * (`parameterFormula()`), with the operands `raw` when names of the formula
 * were replaced. Without it, a formula of the caller that is put in `copy`
 * would not be read in the variable of the node.
 *
 * `written`, when given, is the scope where `copy` is: its formula is bound there,
 * and not where `call` was written. The parameters that have their value in `raw`
 * are then no longer read. `restore`, when given, gives the names of the caller
 * back to the node that is bound there, when `raw` has temporary names.
 *
 * A copy made with canonical operands can already have a formula: its canonical
 * form records those operands (`canonicalParameterFormula()`). In them, a function
 * literal that the formula applies is canonical, and no formula of the caller is
 * read in its body, so the formula as written replaces that one.
 */
export function carryParameterFormula(
  call: Expression,
  copy: Expression,
  raw?: readonly Expression[],
  written?: Scope,
  restore?: RestoreNames
): void {
  const known = parameterFormulas.get(call);
  if (!known || copy === call || parameterFormulas.get(copy)?.carried) return;
  const inner = known.restore;
  const formula = restore
    ? {
        ...known,
        bind: bindAndRestore(known.bind, restore),
        restore: (bound: Expression) => restore(inner ? inner(bound) : bound),
      }
    : known;
  if (raw && written) {
    const requested = requestedParameters(raw);
    parameterFormulas.set(copy, {
      raw,
      bind: (args, scope = written) => formula.bind(args, scope),
      restore: formula.restore,
      symbols: formula.symbols.filter(
        (x) => isSymbol(x) && requested.has(x.symbol)
      ),
      carried: true,
    });
    return;
  }
  // A parameter that has another name in `raw` is read by that name.
  const symbols =
    raw && formula.symbols.length > 0
      ? parameterRequests(raw[0]).map(quotationArgument)
      : formula.symbols;
  parameterFormulas.set(copy, {
    ...formula,
    raw: raw ?? formula.raw,
    symbols,
    carried: true,
  });
}

/** The reads of parameters in `formula`, the first operand as written of a
 * calculus operator. */
function parameterRequests(formula: Expression): Call[] {
  return [...quotationRequests(formula, 'scan', undefined, true)].filter(
    isParameterRequest
  );
}

/** Whether `symbol`, in the operands as written of a calculus operator, reads a
 * parameter, so that its value is a part of the formula. */
export function isParameterRead(symbol: Expression): boolean {
  return parameterReads.has(symbol);
}

/** The symbol `value` in place of `symbol` in the operands as written of a
 * calculus operator, for a parameter that gets another name: a read of the
 * parameter when `symbol` is one. */
export function renamedParameterRead(
  symbol: Expression,
  value: Expression
): Expression {
  return isParameterRead(symbol) ? markParameterRead(value) : value;
}

/** A copy of the symbol `symbol`, marked as a read of a parameter. */
function markParameterRead(symbol: Expression): Expression {
  // Interned symbols can occur in unrelated formulas.
  const copy = (symbol as unknown as { _unshared(): Expression })._unshared();
  const read = copy.engine.function('Evaluate', [copy], { form: 'raw' });
  parameterReads.set(copy, read as Call);
  parameterPaths.add(copy);
  parameterPaths.add(read);
  return copy;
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

/** Mark `copy`, a copy of `node`, as a path to the read of a parameter when
 * `node` is one. */
export function carryParameterPath(node: Expression, copy: Expression): void {
  if (parameterPaths.has(node)) parameterPaths.add(copy);
}

/** The largest depth at which `markNestedFormulas()` and
 * `spliceNestedFormulas()`, which are recursive, look for an operator. An
 * operator that is deeper reads a formula of the caller alone. */
const MAX_NESTED_FORMULA_DEPTH = 500;

/** Whether `formula` holds a calculus operator, outside a function literal that
 * is not a part of the formula (`isFormulaLiteral()`). An explicit stack handles
 * a very deep operand. */
export function holdsFormulaHead(formula: Expression): boolean {
  const seen = new Set<Expression>();
  const pending: Expression[] = [];
  const add = (x: Expression, isPart: boolean) => {
    if (isPart || !isFunction(x, 'Function') || isFormulaAtPoint(x))
      pending.push(x);
  };
  add(formula, false);
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (!isFunction(node)) continue;
    if (node._numericStore !== undefined || seen.has(node)) continue;
    if (isFormulaHead(node.operator)) return true;
    seen.add(node);
    for (const op of node.ops) add(op, isFormulaLiteral(node, op));
  }
  return false;
}

/** A function that gives the same value for the same set of names: `outside`
 * for no name, else one that `make` gives. The parts of a node that see the
 * same names then share a memo. */
function byNames<T>(
  outside: T,
  make: (names: ReadonlySet<string>) => T
): (names: ReadonlySet<string>) => T {
  const made = new Map<string, T>();
  return (names) => {
    if (names.size === 0) return outside;
    const key = JSON.stringify([...names]);
    let value = made.get(key);
    if (value === undefined) made.set(key, (value = make(names)));
    return value;
  };
}

/** The value of the variable of the program `symbol`, unless it is a function. */
function programValue(symbol: Expression): Expression | undefined {
  const bound = symbol.canonical;
  if (bound.operatorDefinition) return undefined;
  const value = bound.value;
  return value && !isFunction(value, 'Function') ? value : undefined;
}

/** The names that stay in `value`, the value of a variable of the program, when it is
 * evaluated: those that have no value. */
function namesOfFormula(value: Expression): ReadonlySet<string> {
  return new Set(
    [...namesOfCaller(value)].filter(
      (name) =>
        value.engine.symbol(name, { canonical: false }).canonical.value ===
        undefined
    )
  );
}

/** Whether `node` gives a name that its operand does not write: a computed name, or a
 * `ReleaseHold` of a quotation that is not written in it. */
function givesHiddenName(node: Expression): boolean {
  if (isComputedNameCall(node) || qualifiedName(node) === 'Symbol') return true;
  return (
    isFunction(node) &&
    quotationOperator(node) === 'ReleaseHold' &&
    !isFunction(quotationArgument(node), 'Hold')
  );
}

/** The indexes of the sums and of the other operators with indexes in
 * `formula`, the parameters of the function literals that are a part of it
 * (`isFormulaLiteral()`), and those of the literal of a calculus operator in it
 * that are not its variables (`formulaParameters()`). The variable of a calculus
 * operator and the parameter of another function literal are not indexes. */
function formulaIndexes(formula: Expression): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const pending = [formula];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    seen.add(node);
    for (const name of renamableIndexes(node)) names.add(name);
    const raw = writtenFormula(node);
    if (raw)
      for (const name of formulaParameters(node.operator, raw)) names.add(name);
    for (const op of node.ops) {
      if (!isFunction(op)) continue;
      if (isFormulaLiteral(node, op))
        for (const name of literalParameters(op)) names.add(name);
      pending.push(op);
    }
  }
  return names;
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

/** The parts of a block that hold formulas or names, each with the locals of the
 * block that are in scope in it, or the values of a dictionary, which has no
 * local (`dictionaryParts()`). */
type BlockParts = {
  parts: readonly { part: Expression; names: ReadonlySet<string> }[];
  /** The node with its parts replaced by `parts`, in the same order. */
  rebuild: (parts: readonly Expression[]) => Expression;
};

/**
 * The parts of the block `node`, which is not canonical and is not one
 * expression between braces; `undefined` for any other node. A local is in scope
 * in the whole block, except in its own initializer, which reads the name of the
 * scope around the block: in `{ let p = 2p; p*j }`, only the last `p` is the
 * local. A part is a statement, or the target or the value of a `Declare`: the
 * type and the keys of a declaration (`{"value" -> p}`) are not names of the
 * formula.
 */
function blockParts(node: Expression): BlockParts | undefined {
  if (!isFunction(node, 'Block') || node.isCanonical) return undefined;
  if (!isLibraryOperator(node)) return undefined;
  const locals = rawBlockLocals(node);
  if (
    node.nops === 0 ||
    (node.nops === 1 && locals.size === 0 && !isWrite(typedStatement(node.op1)))
  )
    return undefined;
  const parts: { part: Expression; names: ReadonlySet<string> }[] = [];
  type Rebuild = (next: () => Expression) => Expression;
  const add = (part: Expression, names: ReadonlySet<string>): Rebuild => {
    parts.push({ part, names });
    return (next) => next();
  };
  const within = (x: Call, below: (op: Expression, i: number) => Rebuild) => {
    const rebuilds = x.ops.map(below);
    return (next: () => Expression): Expression => {
      const ops = rebuilds.map((rebuild) => rebuild(next));
      const result = rebuildRaw(x, ops);
      if (ops.some((op) => parameterPaths.has(op))) parameterPaths.add(result);
      return result;
    };
  };
  const keep =
    (x: Expression): Rebuild =>
    () =>
      x;
  // The attributes `x` of a declaration, a dictionary that is not a raw call,
  // with another value for the local. The result is the raw call.
  const withValue =
    (x: Expression & DictionaryInterface, rebuild: Rebuild): Rebuild =>
    (next) => {
      const value = rebuild(next);
      if (value === x.get('value')) return x;
      const ce = x.engine;
      const raw = { form: 'raw' } as const;
      const pairs = x.keys.map((key) =>
        ce.function(
          'KeyValuePair',
          [ce.string(key), key === 'value' ? value : x.get(key)!],
          raw
        )
      );
      const result = ce.function('Dictionary', pairs, raw);
      if (parameterPaths.has(value)) parameterPaths.add(result);
      return result;
    };
  const statement = (op: Expression): Rebuild => {
    if (isFunction(op, 'Typed'))
      return within(op, (x, i) => (i === 0 ? statement(x) : keep(x)));
    if (!isFunction(op, 'Declare')) return add(op, locals);
    const own = new Set(statementDeclaredNames(op));
    const inValue = declarationReadsOuterNames(op.ops)
      ? new Set([...locals].filter((name) => !own.has(name)))
      : locals;
    return within(op, (x, i) => {
      if (i === 0) return add(x, new Set([...locals, '_']));
      if (isFunction(x, 'Dictionary'))
        return within(x, (pair) =>
          isFunction(pair, 'KeyValuePair') && pair.nops === 2
            ? within(pair, (y, j) => (j === 1 ? add(y, inValue) : keep(y)))
            : keep(pair)
        );
      if (isDictionary(x)) {
        const value = x.get('value');
        return value ? withValue(x, add(value, inValue)) : keep(x);
      }
      return i === 2 ? add(x, inValue) : keep(x);
    });
  };
  const rebuild = within(node, statement);
  return {
    parts,
    rebuild: (replaced) => {
      let i = 0;
      return rebuild(() => replaced[i++]);
    },
  };
}

/** The operators of an entry of a dictionary, a key and its value. */
const DICTIONARY_ENTRIES: ReadonlySet<string> = new Set([
  'KeyValuePair',
  'Tuple',
  'Pair',
]);

/**
 * The parts of the dictionary call `node`: the value of each entry, and the
 * operand of a spread; `undefined` for any other node. A key is not a name of
 * the formula, also when it is written as a symbol: in
 * `Dictionary(KeyValuePair(p, p))`, only the second `p` can be a parameter or
 * an index.
 */
function dictionaryParts(node: Expression): BlockParts | undefined {
  if (!isFunction(node, 'Dictionary')) return undefined;
  // Only a dictionary with a spread reads the definition of `Dictionary`, so
  // only that one can be a call of a function of the program.
  if (
    node.ops.some((op) => isFunction(op, 'Spread')) &&
    !isLibraryOperator(node)
  )
    return undefined;
  const isEntry = (op: Expression): op is Call =>
    isFunction(op) && op.nops === 2 && DICTIONARY_ENTRIES.has(op.operator);
  const rebuild = (x: Call, ops: readonly Expression[]): Expression => {
    const result = rebuildRaw(x, ops);
    if (ops.some((op) => parameterPaths.has(op))) parameterPaths.add(result);
    return result;
  };
  return {
    parts: node.ops.map((op) => ({
      part: isEntry(op) ? op.op2 : op,
      names: NO_NAMES,
    })),
    rebuild: (replaced) =>
      rebuild(
        node,
        node.ops.map((op, i) =>
          isEntry(op) ? rebuild(op, [op.op1, replaced[i]]) : replaced[i]
        )
      ),
  };
}

/** Whether `node` writes a name that is in scope: `x = 3` or `x += 3`. */
function isWrite(node: Expression): boolean {
  return (
    isFunction(node) &&
    (node.operator === 'Assign' || node.operator === 'AddTo') &&
    isLibraryOperator(node)
  );
}

/** The names that the statement `node` (`isWrite()`) writes. The write of an
 * element or of a field, `x[1] += 3`, writes `x`, and an assignment to `x_n`
 * defines `x`. The write of an element of a computed value, `f(x)[1] += 3`,
 * writes no name. */
function writtenNames(node: Call): string[] {
  const root = (target: Expression): string[] => {
    if (isSymbol(target)) return [target.symbol];
    if (!isFunction(target) || target.nops === 0) return [];
    if (target.operator === 'Tuple') return target.ops.flatMap(root);
    return ['At', 'Field', 'Subscript'].includes(target.operator)
      ? root(target.op1)
      : [];
  };
  return node.nops === 0 ? [] : root(node.op1);
}

/** The names that `formula` writes (`isWrite()`), at any depth, and that nothing
 * around the write in the formula binds. A parameter with such a name can have
 * another value than the one of the call. In
 * `p*j + do { let p = 1; p = p + 1; p }`, the write is one of the local. */
function assignedNames(formula: Expression): ReadonlySet<string> {
  const names = new Set<string>();
  // The scopes are read only when the formula has a write.
  if (!holdsWrite(formula)) return NO_NAMES;
  type Scoped = { hidden: ReadonlySet<string>; seen: Set<Expression> };
  const scopes = new Map<string, Scoped>();
  const outside: Scoped = { hidden: NO_NAMES, seen: new Set() };
  const within = (scope: Scoped, bound: ReadonlySet<string>): Scoped => {
    if ([...bound].every((name) => scope.hidden.has(name))) return scope;
    const hidden = new Set([...scope.hidden, ...bound]);
    const key = JSON.stringify([...hidden].sort());
    let result = scopes.get(key);
    if (!result) scopes.set(key, (result = { hidden, seen: new Set() }));
    return result;
  };
  const pending: [Expression, Scoped][] = [[formula, outside]];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [node, scope] = next;
    if (!isFunction(node) || scope.seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    scope.seen.add(node);
    if (isWrite(node))
      for (const name of writtenNames(node))
        if (!scope.hidden.has(name)) names.add(name);
    mapScopedOperands(node, (part, bound) => {
      if (isFunction(part)) pending.push([part, within(scope, bound)]);
      return part;
    });
  }
  return names;
}

/** Whether `formula` writes a name (`isWrite()`), at any depth. */
function holdsWrite(formula: Expression): boolean {
  return holdsNode(formula, isWrite);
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

/** The names that `node` binds and that can get another name: the indexes of its
 * clauses, and the locals of a block. The variable of `NDSolveFunction` is the
 * variable of a solver, in which a formula of the caller is read. */
function renamableIndexes(node: Expression): readonly string[] {
  if (isFunction(node) && blockParts(node)) return [...rawBlockLocals(node)];
  if (
    !isFunction(node) ||
    node.operator === 'Function' ||
    node.operator === 'NDSolveFunction' ||
    isFormulaHead(node.operator)
  )
    return [];
  return [...(declaredBinders(node)?.clauseLocal ?? [])];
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

/**
 * The operands of `node`, each replaced by `visit(part, names)`, where `names`
 * are the names that `node` binds and that are in scope in `part`. A part is
 * an operand, or an operand of a clause: the bounds of an index are outside
 * its scope, so in `Sum(b, (p, 1, p))`, the last `p` is not the index. The parts
 * of a block are those of `blockParts()`, and those of a dictionary are its
 * values (`dictionaryParts()`).
 */
function mapScopedOperands(
  node: Call,
  visit: (part: Expression, names: ReadonlySet<string>) => Expression
): readonly Expression[] {
  const block = blockParts(node) ?? dictionaryParts(node);
  if (block) {
    const result = block.rebuild(
      block.parts.map(({ part, names }) => visit(part, names))
    );
    return isFunction(result) ? result.ops : node.ops;
  }
  const binders = declaredBinders(node);
  if (!binders) return node.ops.map((op) => visit(op, NO_NAMES));
  return node.ops.map((op, i) => {
    const here = namesInOperand(i, binders);
    const parts = outsidePartsAt(node, i, binders);
    if (!parts) return visit(op, here);
    const clause = mapOperandParts(
      op,
      parts,
      undefined,
      here,
      (part, inner) => visit(part, inner ?? NO_NAMES),
      true
    );
    if (
      isFunction(clause) &&
      (parameterPaths.has(op) || clause.ops.some((x) => parameterPaths.has(x)))
    )
      parameterPaths.add(clause);
    return clause;
  });
}

/** The operands of the calculus operator `node` as written, when a formula of
 * the caller can still be put in it. */
function writtenFormula(node: Call): readonly Expression[] | undefined {
  const raw = parameterFormulas.get(node)?.raw;
  if (raw) return raw;
  return isFormulaHead(node.operator) &&
    isLibraryOperator(node) &&
    (!node.isCanonical || formulaBinder(node))
    ? node.ops
    : undefined;
}

/** The operands `raw` of the calculus operator `head`, each part replaced by
 * `visit(part, inFormula)`. `inFormula` is false for a bound, a point or an
 * order, which are outside the scope of the variables of the operator.
 * `visitParameter` replaces the parameters of a function literal written as the
 * formula. */
function mapFormulaOperands(
  head: string,
  raw: readonly Expression[],
  visit: (part: Expression, inFormula: boolean) => Expression,
  visitParameter?: (parameter: Expression) => Expression
): readonly Expression[] {
  const specs = new Set(formulaSpecs(head, raw));
  return raw.map((op, i) => {
    if (i === 0)
      return rewriteFormula(head, raw, (x) => visit(x, true), visitParameter);
    if (!specs.has(i)) return visit(op, false);
    if (!isFormulaClause(head, op)) return visit(op, true);
    return rebuildRaw(
      op,
      op.ops.map((x, j) => visit(x, j === 0))
    );
  });
}

/** The symbols of `formula`, also in the operands as written of the calculus
 * operators below it. An explicit stack handles a very deep operand. */
export function symbolsOf(
  formula: Expression
): ReadonlySet<Expression & { symbol: string }> {
  const symbols = new Set<Expression & { symbol: string }>();
  const seen = new Set<Expression>();
  const pending = [formula];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (isSymbol(node)) symbols.add(node);
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    seen.add(node);
    pending.push(...node.ops, ...(parameterFormulas.get(node)?.raw ?? []));
  }
  return symbols;
}

/** The parameters that the operands as written `raw` of a calculus operator
 * read, also in the calculus operators below it. An explicit stack handles a very
 * deep operand. */
export function requestedParameters(
  raw: readonly Expression[]
): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<Expression>();
  const pending = [...raw];
  for (let node = pending.pop(); node; node = pending.pop()) {
    // An implicit read of a parameter is its symbol, marked.
    if (isSymbol(node) && parameterReads.has(node)) names.add(node.symbol);
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    seen.add(node);
    if (isParameterRequest(node)) {
      const param = quotationArgument(node);
      if (isSymbol(param)) names.add(param.symbol);
    }
    pending.push(...node.ops, ...(parameterFormulas.get(node)?.raw ?? []));
  }
  return names;
}

/** `node` with the operands `ops`, as a raw expression, a call of `operator`. */
function rebuildRaw(
  node: Call,
  ops: readonly Expression[],
  operator = node.operator
): Expression {
  if (operator === node.operator && ops.every((op, i) => op === node.ops[i]))
    return node;
  const result = node.engine.function(operator, ops, { form: 'raw' });
  carryParameterPath(node, result);
  return result;
}

/**
 * The first of the operands `operands` of the calculus operator `operator`, as
 * written, with another name for each index that would capture a name of the
 * value of a parameter below it: with the value `t*x` of `p`,
 * `D(sum(t*p, (x, 1, 2)), t)` becomes `D(sum(t*p, (x_1, 1, 2)), t)`. The values
 * are not put in the formula here. The result is the operand when no index
 * gets another name. The parameters of a function literal that is a part of the
 * formula (`isFormulaLiteral()`) are indexes here: with the value `t*j`,
 * `D((j => j*p)(3), t)` becomes `D((j_1 => j_1*p)(3), t)`. So are the parameters of a function literal written
 * as the formula that are not variables of the operator: with the value `t*j`,
 * `D(t => p*t, j)` becomes `D(t_1 => p*t_1, j)`.
 *
 * `valueOf` gives the value of a parameter. A name of the value that is the
 * variable of a calculus operator between the index and the parameter is that
 * variable, and the index does not capture it.
 *
 * A written `evaluate(...)` reads the names of its operand, and those of the
 * functions that it calls.
 *
 * `around` holds the names that the binders around the operator bind. A new name is
 * not one of them.
 *
 * `undefined` when the formula has a written `evaluate(...)` and a name that must
 * change and cannot: the capture of a `match`, or an index next to a computed name or
 * to a quotation that `ReleaseHold` releases, which would not follow it.
 */
export function renameCapturingIndexes(
  operator: string,
  operands: readonly Expression[],
  valueOf: (symbol: Expression) => Expression | undefined,
  around: ReadonlySet<string> = NO_NAMES
): Expression | undefined {
  const written = operands[0];
  const literal = formulaLiteral(operator, operands);
  const formula = literal?.body ?? written;
  const parameters = literal?.parameters ?? NO_NAMES;
  const indexes = withNames(formulaIndexes(formula), parameters);
  const hasRequest = holdsNode(formula, isWrittenRequest);
  if (
    indexes.size === 0 &&
    !(hasRequest && holdsNode(formula, (x) => x.operator === 'MatchCase'))
  )
    return written;

  // The parameters read below a node, each with the names of its value that
  // are also names of indexes and that nothing below the node binds.
  type Reads = ReadonlyMap<string, ReadonlySet<string>>;
  const noReads: Reads = new Map();
  const valueNames = new Map<string, ReadonlySet<string>>();
  const values: Expression[] = [];
  const namesOfValue = (symbol: Expression & { symbol: string }) => {
    let names = valueNames.get(symbol.symbol);
    if (!names) {
      const value = valueOf(symbol);
      names =
        value && !isFunction(value, 'Function')
          ? new Set([...indexes].filter((name) => value.has(name)))
          : NO_NAMES;
      // A new name of an index must not be a name of any of the values.
      if (value) values.push(value);
      valueNames.set(symbol.symbol, names);
    }
    return names;
  };
  const without = (
    reads: Reads,
    hidden: ReadonlySet<string>,
    bound: ReadonlySet<string>
  ): Reads => {
    if (reads.size === 0 || (hidden.size === 0 && bound.size === 0))
      return reads;
    const result = new Map<string, ReadonlySet<string>>();
    for (const [name, names] of reads) {
      if (hidden.has(name)) continue;
      const left = [...names].filter((x) => !bound.has(x));
      if (left.length > 0) result.set(name, new Set(left));
    }
    return result;
  };
  const merge = (into: Map<string, ReadonlySet<string>>, reads: Reads) => {
    for (const [name, names] of reads)
      into.set(name, new Set([...(into.get(name) ?? []), ...names]));
  };
  // The names of the values that a request reads. The value of a function that it
  // calls has names of the caller too, and so has a function of the program.
  const requestReads = (request: Call): Reads => {
    const result = new Map<string, ReadonlySet<string>>();
    for (const name of namesReadBy(quotationArgument(request))) {
      const symbol = written.engine.symbol(name, { canonical: false });
      const local = valueOf(symbol);
      const own = local ? undefined : programValue(symbol);
      const value = local ?? own ?? symbol.canonical;
      values.push(value);
      if (!own)
        result.set(name, withNames(namesOfCaller(value), namesReadBy(value)));
    }
    return result;
  };
  if (
    ![...symbolsOf(formula)].some((x) => namesOfValue(x).size > 0) &&
    !hasRequest
  )
    return written;
  // The names of `own` that would capture a name of a value read in `reads`.
  const capturedIn = (
    reads: Reads,
    own: Iterable<string>
  ): ReadonlySet<string> =>
    new Set(
      [...own].filter((name) => [...reads.values()].some((x) => x.has(name)))
    );
  const captured = new Map<Expression, ReadonlySet<string>>();
  const known = new Map<Expression, Reads>();
  let isFixed = false;
  const readsOf = (node: Expression, applied = false): Reads => {
    if (isSymbol(node)) {
      const names = namesOfValue(node);
      return names.size > 0 ? new Map([[node.symbol, names]]) : noReads;
    }
    // No value is put in a quotation, or in a function literal that is not a
    // part of the formula.
    if (!isFunction(node)) return noReads;
    if (node.operator === 'Function' && !applied)
      return isFormulaAtPoint(node) ? readsOf(node.op1) : noReads;
    if (node._numericStore !== undefined) return noReads;
    const quotation = quotationOperator(node);
    if (quotation !== undefined)
      return quotation === 'Evaluate' ? requestReads(node) : noReads;
    const done = known.get(node);
    if (done) return done;
    const result = new Map<string, ReadonlySet<string>>();
    const head = node.operator;
    const raw = writtenFormula(node);
    if (raw) {
      const own = formulaReadNames(head, raw);
      const others = formulaParameters(head, raw);
      mapFormulaOperands(head, raw, (part, inFormula) => {
        let reads = readsOf(part);
        if (inFormula) {
          reads = without(reads, withNames(own, others), own);
          const capturing = capturedIn(reads, others);
          if (capturing.size > 0) captured.set(node, capturing);
        }
        merge(result, reads);
        return part;
      });
    } else {
      const own = applied ? literalParameters(node) : renamableIndexes(node);
      const isBlock = blockParts(node) !== undefined;
      const capturing = new Set<string>();
      mapScopedOperands(node, (part, names) => {
        const reads = without(
          readsOf(part, isFormulaLiteral(node, part)),
          names,
          NO_NAMES
        );
        if (hasRequest && node.operator === 'MatchCase')
          isFixed ||= capturedIn(reads, names).size > 0;
        // A local gets another name also for a value in its own initializer:
        // the value of the local `u` of `let u = p` is then not a name `u`.
        for (const found of reads.values())
          for (const name of own)
            if ((isBlock || names.has(name)) && found.has(name))
              capturing.add(name);
        merge(result, reads);
        return part;
      });
      if (capturing.size > 0) captured.set(node, capturing);
    }
    known.set(node, result);
    return result;
  };
  const capturingParameters = capturedIn(
    without(readsOf(formula), parameters, NO_NAMES),
    parameters
  );
  if (isFixed) return undefined;
  if (captured.size === 0 && capturingParameters.size === 0) return written;
  if (hasRequest && holdsNode(formula, givesHiddenName)) return undefined;

  const used = new Set<string>(around);
  const seen = new Set<Expression>();
  const pending = [...operands, ...values];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (isSymbol(node)) used.add(node.symbol);
    if (!isFunction(node) || seen.has(node)) continue;
    if (node._numericStore !== undefined) continue;
    seen.add(node);
    used.add(node.operator);
    const symbol = writtenOutSymbol(node);
    if (symbol) used.add(symbol.symbol);
    pending.push(...node.ops, ...(writtenFormula(node) ?? []));
  }
  const ce = written.engine;
  const freshName = (name: string): string => {
    let i = 1;
    while (used.has(`${name}_${i}`) || hasMeaning(ce, `${name}_${i}`)) i += 1;
    used.add(`${name}_${i}`);
    return `${name}_${i}`;
  };

  type Names = ReadonlyMap<string, string>;
  const hide = (names: Names, bound: ReadonlySet<string>): Names =>
    [...bound].some((name) => names.has(name))
      ? new Map([...names].filter(([name]) => !bound.has(name)))
      : names;
  const withFreshNames = (
    names: Names,
    chosen: ReadonlySet<string> = NO_NAMES
  ): Names =>
    chosen.size === 0
      ? names
      : new Map([
          ...names,
          ...[...chosen].map((name): [string, string] => [
            name,
            freshName(name),
          ]),
        ]);
  let inRequest = false;
  const visit = (
    node: Expression,
    names: Names,
    memo: Map<Expression, Expression>
  ): Expression => {
    if (isSymbol(node)) {
      const name = names.get(node.symbol);
      if (name !== undefined)
        return node.engine.symbol(name, { canonical: false });
      // An index binds the names in the value of a variable of the program that an
      // `evaluate` reads: the value takes the place of the variable, and its
      // names follow the index.
      const value =
        inRequest && !valueOf(node) ? programValue(node) : undefined;
      if (!value || ![...namesOfFormula(value)].some((x) => names.has(x)))
        return node;
      return visit(value, names, new Map());
    }
    if (!isFunction(node) || node._numericStore !== undefined) return node;
    const symbol = writtenOutSymbol(node);
    if (symbol)
      return names.has(symbol.symbol) ? visit(symbol, names, memo) : node;
    // Stored syntax keeps its names. A request puts the names that it reads in
    // the formula, where an index binds them, so a request follows the rename.
    const quotation = quotationOperator(node);
    if (quotation === 'Hold') return node;
    // The operand is the last one, also in a qualified `std::ReleaseHold`.
    const held = quotation === 'ReleaseHold' ? node.ops.at(-1) : undefined;
    if (held && isFunction(held) && quotationOperator(held) === 'Hold')
      return rebuildRaw(node, [
        ...node.ops.slice(0, -1),
        renameHeld(held, names),
      ]);
    let result = memo.get(node);
    if (!result) {
      const around = inRequest;
      inRequest ||= quotation === 'Evaluate';
      result = rename(node, names, inRequest === around ? memo : new Map());
      inRequest = around;
      memo.set(node, result);
    }
    return result;
  };
  const renameHeld = (hold: Call, names: Names): Expression =>
    rebuildRaw(
      hold,
      hold.ops.map((op) => visit(op, names, new Map()))
    );
  const rename = (
    node: Call,
    names: Names,
    memo: Map<Expression, Expression>
  ): Expression => {
    // The parts of a node that see the same names share a memo.
    const memos = new Map<string, [Names, Map<Expression, Expression>]>();
    const below = (part: Expression, inner: Names): Expression => {
      if (inner === names) return visit(part, names, memo);
      const key = JSON.stringify([...inner]);
      let entry = memos.get(key);
      if (!entry) memos.set(key, (entry = [inner, new Map()]));
      return visit(part, entry[0], entry[1]);
    };
    const head = node.operator;
    const raw = writtenFormula(node);
    if (raw) {
      const own = formulaReadNames(head, raw);
      const inner = withFreshNames(
        hide(names, withNames(own, formulaParameters(head, raw))),
        captured.get(node)
      );
      const ops = mapFormulaOperands(
        head,
        raw,
        (part, inFormula) => below(part, inFormula ? inner : names),
        (parameter) => below(parameter, inner)
      );
      let result: Expression = node;
      if (ops.some((op, i) => op !== raw[i])) {
        result = node.engine.function(head, ops, { form: 'raw' });
        carryParameterPath(node, result);
      }
      // The value of a `D`, a `Series` or an indefinite `Integrate` is a
      // function of its variable: when that variable is an index with another
      // name, the value is taken at the index.
      const points = [...(pointVariableNames(node) ?? [])].filter((name) =>
        names.has(name)
      );
      return points.length > 0
        ? atIndexes(
            result,
            points,
            points.map((name) => names.get(name)!)
          )
        : result;
    }
    const chosen = new Map(
      [...(captured.get(node) ?? [])].map((name) => [name, freshName(name)])
    );
    if (names.size === 0 && chosen.size === 0)
      return withArgumentNames(
        node,
        rebuildRaw(
          node,
          node.ops.map((op) => below(op, names))
        )
      );
    // An index can be written as `Hold(x)` in its clause.
    const heldIndexes = new Set(
      node.ops.map((op) =>
        isFunction(op, 'Hold') || !isFunction(op) ? op : op.op1
      )
    );
    return withArgumentNames(
      node,
      rebuildRaw(
        node,
        mapScopedOperands(node, (part, bound) => {
          const outer = hide(names, bound);
          const own = [...chosen].filter(([name]) => bound.has(name));
          const inner = own.length > 0 ? new Map([...outer, ...own]) : outer;
          return isFunction(part, 'Hold') &&
            part !== node.op1 &&
            heldIndexes.has(part) &&
            isSymbol(part.op1) &&
            chosen.has(part.op1.symbol)
            ? renameHeld(part, inner)
            : below(part, inner);
        }),
        // An index or a parameter can hold a function that the node calls.
        names.get(node.operator)
      )
    );
  };
  const names = withFreshNames(new Map(), capturingParameters);
  const memo = new Map<Expression, Expression>();
  const renamed = (x: Expression) => visit(x, names, memo);
  return rewriteFormula(operator, operands, renamed, renamed);
}

/**
 * The first of the operands `operands` of the calculus operator `operator`,
 * where the formula of a caller was put, with the value of each name that would
 * have two meanings in it. With `k` a parameter of value 3, and the value `k*t`
 * of `p`, `D(k*t*p, t)` has become `D(k*t*(k*t), t)`: the first `k` is replaced
 * by 3, and the second one is the name of the caller. The rules of the symbolic
 * operators (a common factor, the powers of one base) tell variables apart by
 * their names only.
 *
 * `valueOf` gives the value of a symbol of the operand, or `undefined` for a
 * symbol that has none, as a name of the caller. A value that has the name of a
 * variable or of an index around the symbol is not put in: the operator reads
 * the symbol as a constant. A name that the formula assigns is kept too. The
 * result is the operand when no name has two meanings.
 */
export function withValuesOfSharedNames(
  operator: string,
  operands: readonly Expression[],
  valueOf: (symbol: Expression & { symbol: string }) => Expression | undefined
): Expression {
  const formula = formulaLiteral(operator, operands)?.body ?? operands[0];
  const free = new Set<string>();
  const valued = new Set<string>();
  for (const symbol of symbolsOf(formula)) {
    if (valueOf(symbol) !== undefined) valued.add(symbol.symbol);
    else if (symbol.isCanonical) free.add(symbol.symbol);
  }
  const shared = new Set([...valued].filter((name) => free.has(name)));
  if (shared.size === 0) return operands[0];
  const own = withNames(
    formulaReadNames(operator, operands),
    formulaParameters(operator, operands)
  );
  return rewriteFormula(operator, operands, (x) =>
    withScopedValues(x, shared, valueOf, own)
  );
}

/** `formula` with the value of each symbol in `names`, except below a binder of its
 * name, and except a name that the formula assigns. A value that has a name bound around the symbol is not put in, and
 * `onCapture` is called. `bound` holds the names bound around `formula`. */
function withScopedValues(
  formula: Expression,
  names: ReadonlySet<string>,
  valueOf: (symbol: Expression & { symbol: string }) => Expression | undefined,
  bound: ReadonlySet<string>,
  onCapture?: () => void
): Expression {
  const replaced = withoutNames(names, assignedNames(formula));
  type Memo = Map<Expression, Expression>;
  const visit = (
    node: Expression,
    hidden: ReadonlySet<string>,
    memo: Memo
  ): Expression => {
    if (isSymbol(node)) {
      if (!replaced.has(node.symbol) || hidden.has(node.symbol)) return node;
      const value = valueOf(node);
      if (value === undefined) return node;
      if (!value.has([...hidden])) return value;
      onCapture?.();
      return node;
    }
    if (!isFunction(node) || node._numericStore !== undefined) return node;
    if (quotationOperator(node) === 'Hold') return node;
    // The occurrences in a canonical block are bound to its scope.
    if (
      (node.operator === 'Block' && node.nops !== 1 && !blockParts(node)) ||
      ['Declare', 'DefineFunction'].includes(node.operator)
    )
      return node;
    let result = memo.get(node);
    if (!result) {
      result = replace(node, hidden, memo);
      memo.set(node, result);
    }
    return result;
  };
  const replace = (
    node: Call,
    hidden: ReadonlySet<string>,
    memo: Memo
  ): Expression => {
    const below = byNames(
      { hidden, memo },
      (names: ReadonlySet<string>): { hidden: Set<string>; memo: Memo } => ({
        hidden: new Set([...hidden, ...names]),
        memo: new Map(),
      })
    );
    const visitBelow = (part: Expression, names: ReadonlySet<string>) => {
      const inner = below(names);
      return visit(part, inner.hidden, inner.memo);
    };
    const raw = writtenFormula(node);
    if (!raw) return rebuildRaw(node, mapScopedOperands(node, visitBelow));
    const own = withNames(
      formulaReadNames(node.operator, raw),
      formulaParameters(node.operator, raw)
    );
    const ops = mapFormulaOperands(node.operator, raw, (part, inFormula) =>
      visitBelow(part, inFormula ? own : NO_NAMES)
    );
    if (ops.every((op, i) => op === raw[i])) return node;
    const result = node.engine.function(node.operator, ops, { form: 'raw' });
    carryParameterPath(node, result);
    return result;
  };
  return visit(formula, bound, new Map());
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

/** Whether the function literal `node` holds one calculus operator, whose
 * variables are the parameters of the literal, as `atIndexes()` makes it. A
 * formula of the caller is read in these variables, not in the parameters. */
function isFormulaAtPoint(node: Expression): node is Call {
  if (!isFunction(node, 'Function') || !isFunction(node.op1)) return false;
  const raw = writtenFormula(node.op1);
  if (!raw || node.isCanonical) return false;
  const variables = formulaReadNames(node.op1.operator, raw);
  const parameters = node.ops.slice(1).map(functionLiteralParameterName);
  return (
    parameters.length > 0 && parameters.every((name) => variables.has(name))
  );
}

/**
 * The first of the operands `operands` of the calculus operator `operator`, as
 * written, with the reads of parameters marked (`requestComputedNames()`) in
 * the calculus operators below it, outside a quotation and a function literal
 * that is not the formula of an operator and not a part of it.
 * `undefined` when no operator below it reads a parameter. An index with the
 * name of a parameter hides it.
 */
export function markNestedFormulas(
  operator: string,
  operands: readonly Expression[],
  isParameter: (
    symbol: Expression & { symbol: string },
    inSlotFormula: boolean
  ) => boolean
): Expression | undefined {
  const formula = formulaLiteral(operator, operands)?.body ?? operands[0];
  if (!formula || !holdsFormulaHead(formula)) return undefined;
  let found = false;
  let depth = 0;
  type Marked = Map<Expression, Expression>;
  const visit = (
    node: Expression,
    hidden: ReadonlySet<string>,
    marked: Marked,
    applied = false
  ): Expression => {
    if (!isFunction(node)) return node;
    if (node.isCanonical) {
      if (parameterFormulas.has(node)) found = true;
      return node;
    }
    if (node.operator === 'Function' && !applied) return node;
    if (quotationOperator(node) !== undefined) return node;
    const known = marked.get(node);
    if (known) return known;
    if (depth >= MAX_NESTED_FORMULA_DEPTH) return node;
    const head = node.operator;
    let ops: readonly Expression[] = node.ops;
    const isFormula = isFormulaHead(head) && isLibraryOperator(node);
    if (isFormula) {
      const inSlotFormula = bindsSlot(head, ops);
      const visible = (x: Expression & { symbol: string }) =>
        !hidden.has(x.symbol) && isParameter(x, inSlotFormula);
      ops = requestComputedNames(head, [...ops], visible);
      const root = ops[0];
      if (
        root !== undefined &&
        (parameterPaths.has(root) ||
          (isSymbol(root) &&
            visible(root) &&
            !formulaVariableNames(head, ops).has(root.symbol)))
      )
        found = true;
    }
    depth += 1;
    if (isFormula) {
      const written = ops;
      const others = formulaParameters(head, written);
      const inner = withNames(hidden, others);
      const below = others.size === 0 ? marked : new Map();
      ops = ops.map((op, i) =>
        i === 0
          ? rewriteFormula(head, written, (x) => visit(x, inner, below))
          : visit(op, hidden, marked)
      );
    } else {
      const below = byNames(marked, () => new Map());
      ops = mapScopedOperands(node, (part, names) =>
        visit(
          part,
          names.size > 0 ? new Set([...hidden, ...names]) : hidden,
          below(names),
          isFormulaLiteral(node, part)
        )
      );
    }
    depth -= 1;
    let result: Expression = node;
    if (ops.some((op, i) => op !== node.ops[i])) {
      result = node.engine.function(head, ops, { form: 'raw' });
      if (parameterPaths.has(node) || ops.some((op) => parameterPaths.has(op)))
        parameterPaths.add(result);
    }
    marked.set(node, result);
    return result;
  };
  const hidden = withNames(
    assignedNames(formula),
    formulaParameters(operator, operands)
  );
  const result = rewriteFormula(operator, operands, (x) =>
    visit(x, hidden, new Map())
  );
  return found ? result : undefined;
}

/**
 * The first of the operands `operands` of the calculus operator `operator`,
 * with the values of the parameters put in the calculus operators below it. A
 * formula of the caller is read in the variables of every operator around it:
 * with `g(p) = D(D(u*t*p, u), t)`, `g(t)` is `D(D(u*t*t, u), t)`. An inner
 * operator alone would take the `t` of the caller for a constant.
 *
 * `valueOf` gives the value of a parameter, read where the outer operator is
 * written. An inner operator whose values have no variable of `operator` is
 * kept: it reads them itself. The result is the operand when nothing changes.
 *
 * With `putsLists`, a list is put in an inner operator too, unless a variable, a
 * bound or a point of that operator reads a list, with which it is paired.
 */
export function spliceNestedFormulas(
  operator: string,
  operands: readonly Expression[],
  valueOf: (symbol: Expression) => Expression | undefined,
  putsLists = false
): Expression {
  const formula = formulaLiteral(operator, operands)?.body ?? operands[0];
  if (!holdsFormulaHead(formula)) return operands[0];
  // `outer`: the variables of the operators around a node. `hidden`: the
  // indexes, the locals of the blocks and the parameters of the literals around
  // it (`isFormulaLiteral()`), which hide a parameter of the same name, and the
  // names that the formula assigns.
  // `inLiteral`: whether the node is in such a literal or in a block with
  // several statements. The evaluation of the literal does not keep the written
  // formula of an operator in it, so that operator does not read the values
  // itself.
  type Context = {
    outer: ReadonlySet<string>;
    hidden: ReadonlySet<string>;
    inLiteral: boolean;
    memo: Map<Expression, Expression>;
  };
  let depth = 0;
  const visit = (
    node: Expression,
    context: Context,
    applied = false
  ): Expression => {
    if (!isFunction(node)) return node;
    if (node.operator === 'Function' && !applied && !isFormulaAtPoint(node))
      return node;
    if (node._numericStore !== undefined) return node;
    if (quotationOperator(node) !== undefined) return node;
    const known = context.memo.get(node);
    if (known) return known;
    if (depth >= MAX_NESTED_FORMULA_DEPTH) return node;
    depth += 1;
    const result = splice(node, context);
    depth -= 1;
    context.memo.set(node, result);
    return result;
  };
  const splice = (node: Call, context: Context): Expression => {
    const { inLiteral } = context;
    const head = node.operator;
    const raw = writtenFormula(node);
    if (raw && isFormulaHead(head)) {
      const parameters = formulaParameters(head, raw);
      const hidden = withNames(context.hidden, parameters);
      const outer = new Set(
        [...context.outer].filter((name) => !parameters.has(name))
      );
      const all = new Set([...outer, ...formulaReadNames(head, raw)]);
      const indexes = [...hidden].filter((name) => !all.has(name));
      const lists = putsLists && !specsReadList(raw, valueOf);
      let reads = false;
      const read = (symbol: Expression): Expression | undefined => {
        if (!isSymbol(symbol)) return undefined;
        if (all.has(symbol.symbol) || hidden.has(symbol.symbol))
          return undefined;
        const value = valueOf(symbol);
        if (!value || isFunction(value, 'Function')) return undefined;
        if (isFunctionOfCaller(value, all)) return undefined;
        const isList = lists && isFunction(value, 'List');
        if (!isList && !value.has([...all])) return undefined;
        // An index around the operator that `renameCapturingIndexes()` did not
        // rename would capture this name of the value.
        if (indexes.length > 0 && value.has(indexes)) return undefined;
        if (isList || inLiteral || value.has([...outer])) reads = true;
        return value;
      };
      // The outer operator reads the call `f(x)`, and keeps the names of the
      // function `f` apart from its variables.
      const called =
        isSymbol(raw[0]) &&
        !all.has(raw[0].symbol) &&
        !hidden.has(raw[0].symbol) &&
        valueOf(raw[0])?.type.matches('function')
          ? callOfFormulaName(head, raw, (symbol) =>
              context.outer.has(symbol.symbol) ||
              context.hidden.has(symbol.symbol)
                ? undefined
                : valueOf(symbol)
            )
          : undefined;
      if (called) reads = true;
      const body = readsFormulaName(head, raw)
        ? (called ?? read(raw[0]) ?? raw[0])
        : (quotationRequests(
            raw[0],
            'construct',
            (request) =>
              isParameterRequest(request)
                ? (read(quotationArgument(request)) ?? request)
                : request,
            true
          ).next().value as Expression);
      const inner = rewriteFormula(head, [body, ...raw.slice(1)], (x) =>
        visit(x, { outer: all, hidden, inLiteral, memo: new Map() })
      );
      // A bound or a point is a value outside the operator.
      const specs = new Set(formulaSpecs(head, raw));
      const rest = raw.slice(1).map((op, i) => {
        if (!specs.has(i + 1)) return visit(op, context);
        if (!isFormulaClause(head, op)) return op;
        return rebuildRaw(
          op,
          op.ops.map((x, j) => (j === 0 ? x : visit(x, context)))
        );
      });
      if (!reads && inner === body && rest.every((x, i) => x === raw[i + 1]))
        return node;
      return node.engine.function(head, [inner, ...rest], { form: 'raw' });
    }
    const { outer, hidden } = context;
    // The occurrences in a node with a scope are bound to it.
    if (node.isCanonical && node.localScope) return node;
    const inBlock = inLiteral || blockParts(node) !== undefined;
    const below = byNames<Context>(
      inBlock === inLiteral
        ? context
        : { ...context, inLiteral: inBlock, memo: new Map() },
      (names) => ({
        outer: new Set([...outer].filter((x) => !names.has(x))),
        hidden: new Set([...hidden, ...names]),
        inLiteral: inBlock,
        memo: new Map(),
      })
    );
    return rebuildRaw(
      node,
      mapScopedOperands(node, (part, names) =>
        isFormulaLiteral(node, part)
          ? visit(
              part,
              { ...below(names), inLiteral: true, memo: new Map() },
              true
            )
          : visit(part, below(names))
      )
    );
  };
  return rewriteFormula(operator, operands, (x) =>
    visit(x, {
      outer: formulaReadNames(operator, operands),
      hidden: withNames(
        assignedNames(formula),
        formulaParameters(operator, operands)
      ),
      inLiteral: false,
      memo: new Map(),
    })
  );
}

/** Give the calculus node `call` its formula as written: an operator below it
 * waits for a formula of the caller (`markNestedFormulas()`). */
export function noteNestedFormula(
  call: Expression,
  raw: readonly Expression[],
  bind: (args: readonly Expression[], written?: Scope) => Expression
): void {
  if (isFunction(call) && !parameterFormulas.has(call))
    parameterFormulas.set(call, { raw, bind, symbols: [] });
}

export function canonicalParameterFormula(
  head: string,
  raw: readonly Expression[],
  bind: (args: readonly Expression[], written?: Scope) => Expression,
  canonical: () => Expression
): Expression | undefined {
  if (
    !parameterPaths.has(raw[0]) ||
    isSolverHead(head) ||
    head === 'JacobianMatrix' ||
    hasVariableRequests(head, raw) ||
    ![...formulaReadNames(head, raw)].some((v) => raw[0].has(v))
  )
    return undefined;
  const symbols: Expression[] = [];
  for (const request of quotationRequests(raw[0], 'scan', undefined, true)) {
    if (!isParameterRequest(request)) return undefined;
    symbols.push(quotationArgument(request));
  }
  if (!symbols.length || readsBoundName(namesBoundAroundRequests(head, raw)))
    return undefined;
  const result = canonical();
  if (isFunction(result, head))
    parameterFormulas.set(result, { raw, bind, symbols });
  return result;
}

export function hasFormulaRequests(
  head: string,
  ops: readonly Expression[]
): boolean {
  if (!ops.length) return false;
  // The slot of `map(limit(_, 2), [f])` waits for the function that takes its place.
  const [f] = ops;
  if (isSymbol(f) && f.symbol.startsWith('_') && readsFormulaName(head, ops))
    return true;
  return hasWrittenRequests(head, ops);
}

/** Whether the formula, a variable or an order writes a computation that runs before the
 * operator: `evaluate(k)*x`, `D(e, [x, n])`. */
export function hasWrittenRequests(
  head: string,
  ops: readonly Expression[]
): boolean {
  if (hasQuotationRequests(ops[0], true)) return true;
  // The operator does not run a request in an argument that a function holds.
  if (readsBoundName(namesBoundAroundRequests(head, ops))) return true;
  return hasVariableRequests(head, ops);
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

/** The lazy library operators that bind no name: `requestComputedNames()`
 * goes into their operands. */
const BINDS_NO_NAME: ReadonlySet<string> = new Set([
  'Add',
  'Multiply',
  'List',
  'Set',
  'Condition',
  'Limits',
  'Matrix',
  'Delimiter',
  'InvisibleOperator',
  'Simplify',
  'Expand',
  'Factor',
  'Together',
  'N',
  'Coalesce',
  'Sequence',
  'If',
  'Which',
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'Less',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'And',
  'Or',
  'Not',
  'NamedArgument',
  'Spread',
]);

/** Whether `node` calls a function that a field of a written dictionary holds,
 * `{f: z => z*t}.f(3)`. Such a call binds no name. A call `x.f(3)` of another
 * value can be a call of an operator that does. */
function isFieldCall(node: Expression): boolean {
  return (
    isFunction(node, 'MemberCall') &&
    isFunction(node.op1, 'Dictionary') &&
    isLibraryOperator(node)
  );
}

/** Whether a library operator `head`, called with `count` operands, adds or
 * multiplies the elements of a collection, as `sum([1, 2])` does. A `Sum` or a
 * `Product` binds a name only in the operands after its body, so this call binds
 * none. */
function isCollectionReduction(head: string, count: number): boolean {
  return (head === 'Sum' || head === 'Product') && count === 1;
}

/** Whether `x` is a block of one statement, as the branch of
 * `if x > 0 { x*c }`: its value is that statement. A block of several
 * statements can declare or assign a name that the next ones read
 * (`blockParts()`). */
function isSingleStatementBlock(x: Expression): boolean {
  return isFunction(x, 'Block') && x.nops === 1 && isLibraryOperator(x);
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

/** The symbol that a `Symbol` call with a written name stands for: `t` for
 * `symbol("t")`. `undefined` for a computed name and for any other node. */
function writtenOutSymbol(
  node: Call
): (Expression & { symbol: string }) | undefined {
  if (
    node.operator !== 'Symbol' ||
    node.nops === 0 ||
    !isLibraryOperator(node) ||
    isComputedNameCall(node)
  )
    return undefined;
  const symbol = node.canonical;
  return isSymbol(symbol) ? symbol : undefined;
}

/** The most terms that `expandedFiniteSum()` writes out for the sums of one
 * formula. */
const MAX_EXPANDED_TERMS = 1000;

/** The value of `x` when it is an integer literal, written as a number or as
 * the negation of a number. */
function integerLiteral(x: Expression): number | undefined {
  if (isFunction(x, 'Negate') && x.nops === 1 && isLibraryOperator(x)) {
    const value = integerLiteral(x.op1);
    return value === undefined ? undefined : -value;
  }
  if (!isNumber(x) || x.isInteger !== true) return undefined;
  const value = x.re;
  return Number.isSafeInteger(value) ? value : undefined;
}

/** The index and its values for the raw spec `spec` of a `Sum` or a
 * `Product` with integer literal bounds, written `Element(k, Range(a, b))`
 * (step 1), `Limits(k, a, b)`, `Tuple(k, a, b)` or `Triple(k, a, b)`.
 * `undefined` for another spec, for a spec whose operators are not those of
 * the library, and for an empty range. */
function literalIndex(
  spec: Expression
): { name: string; from: number; to: number } | undefined {
  if (!isFunction(spec) || !isLibraryOperator(spec)) return undefined;
  let name: Expression | undefined;
  let bounds: readonly Expression[] = [];
  if (spec.operator === 'Element' && spec.nops === 2) {
    const range = spec.op2;
    if (
      !isFunction(range, 'Range') ||
      !isLibraryOperator(range) ||
      range.nops < 2 ||
      range.nops > 3
    )
      return undefined;
    if (range.nops === 3 && integerLiteral(range.ops[2]) !== 1)
      return undefined;
    name = spec.op1;
    bounds = range.ops.slice(0, 2);
  } else if (
    ['Limits', 'Tuple', 'Triple'].includes(spec.operator) &&
    spec.nops === 3
  ) {
    name = spec.op1;
    bounds = spec.ops.slice(1);
  }
  if (name === undefined || !isSymbol(name)) return undefined;
  const from = integerLiteral(bounds[0]);
  const to = integerLiteral(bounds[1]);
  if (from === undefined || to === undefined || from > to) return undefined;
  return { name: name.symbol, from, to };
}

/** Whether `x` holds a `Symbol` call that computes its name and reads one
 * of `names`, or any such call when `names` is `undefined`. */
function holdsNameCall(
  x: Expression,
  names: ReadonlySet<string> | undefined
): boolean {
  const pending = [x];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (isComputedNameCall(node)) {
      if (names === undefined) return true;
      const parts = [node];
      for (let part = parts.pop(); part; part = parts.pop()) {
        if (isSymbol(part) && names.has(part.symbol)) return true;
        if (isFunction(part)) parts.push(...part.ops);
      }
    }
    if (isFunction(node)) pending.push(...node.ops);
  }
  return false;
}

/** The raw expression `x` with each symbol of `values` replaced by its
 * integer, or `undefined` when `x` holds a node that could bind one of
 * these names or hold it as data: a binder of the name, a scoped or a lazy
 * operator that is not known to bind no name, a qualified call other than a
 * `Symbol` call, a quotation, a `Symbol` call whose name starts with one of
 * these names. */
function substituteIndices(
  x: Expression,
  values: ReadonlyMap<string, number>
): Expression | undefined {
  if (isSymbol(x)) {
    const value = values.get(x.symbol);
    return value === undefined ? x : x.engine.number(value);
  }
  if (!isFunction(x)) return x;
  // The parts of the name of a qualified `Symbol` call follow its head
  // `Module(Symbol)`, which holds no index.
  let start = 0;
  if (isComputedNameCall(x)) {
    if (x.operator === 'Apply') start = 1;
    // The first part of the name, written as a symbol whose value is an
    // integer, gives its own name (`Symbol(k, "x")` is `kx`), not digits.
    const first = x.ops[start];
    if (isSymbol(first) && values.has(first.symbol)) return undefined;
  } else {
    const dictionary = dictionaryParts(x);
    if (dictionary) {
      const parts: Expression[] = [];
      for (const { part } of dictionary.parts) {
        const value = substituteIndices(part, values);
        if (value === undefined) return undefined;
        parts.push(value);
      }
      return dictionary.rebuild(parts);
    }
    if (quotationOperator(x) !== undefined || x.operator === 'Apply')
      return undefined;
    const binders = declaredBinders(x);
    if (binders) {
      for (const name of binders.visibleFrom.keys())
        if (values.has(name)) return undefined;
    } else if (!isSingleStatementBlock(x)) {
      const def = x.engine.lookupDefinition(x.operator);
      if (
        isOperatorDef(def) &&
        (def.operator.scoped ||
          (def.operator.lazy && !BINDS_NO_NAME.has(x.operator)))
      )
        return undefined;
    }
  }
  const ops: Expression[] = x.ops.slice(0, start);
  for (const op of x.ops.slice(start)) {
    const value = substituteIndices(op, values);
    if (value === undefined) return undefined;
    ops.push(value);
  }
  return ops.every((op, i) => op === x.ops[i])
    ? x
    : x.engine.function(x.operator, ops, { form: 'raw' });
}

/**
 * The raw `Sum` or `Product` `x` as the `Add` or the `Multiply` of its
 * terms, when its bounds are integer literals and its body holds a `Symbol`
 * call that computes its name and reads an index: `Sum(Symbol("x{k}")^2, k
 * in 1..3)` is `x1^2 + x2^2 + x3^2`. Each call of a term reads no index, so
 * it is a request of the caller (`requestComputedNames()`) and the formula
 * reads its symbol as a variable. A qualified `std::sum`, which the walk of
 * `requestComputedNames()` does not go into, is written out also for a call
 * that reads no index. `undefined` for another expression, for more terms
 * than are left in `budget`, and when a term cannot be written
 * (`substituteIndices()`). The terms written are taken from `budget`, which
 * is shared by the sums of one formula: an inner sum is written out once for
 * each term of the outer one.
 */
function expandedFiniteSum(
  x: Expression,
  budget: { terms: number }
): Expression | undefined {
  if (!isFunction(x)) return undefined;
  let head: string | undefined;
  let parts: readonly Expression[] = x.ops;
  if (
    x.operator === 'Apply' &&
    isFunction(x.op1, 'Module') &&
    x.op1.nops === 1 &&
    isSymbol(x.op1.op1)
  ) {
    head = x.op1.op1.symbol;
    parts = x.ops.slice(1);
  } else if (isLibraryOperator(x)) head = x.operator;
  if ((head !== 'Sum' && head !== 'Product') || parts.length < 2)
    return undefined;
  // The terms are joined by the library `Add` or `Multiply`: a binding of
  // the program with that name would read them as its own call.
  const join = head === 'Sum' ? 'Add' : 'Multiply';
  if (shadowsLibraryNameInOperand(x.engine, join)) return undefined;
  const [body, ...specs] = parts;
  const indices: { name: string; from: number; to: number }[] = [];
  let count = 1;
  for (const spec of specs) {
    const index = literalIndex(spec);
    if (!index) return undefined;
    indices.push(index);
    count *= index.to - index.from + 1;
    if (count > budget.terms) return undefined;
  }
  const names = new Set(indices.map((index) => index.name));
  if (names.size !== indices.length) return undefined;
  if (!holdsNameCall(body, x.operator === 'Apply' ? undefined : names))
    return undefined;
  const terms: Expression[] = [];
  const values = new Map<string, number>();
  const write = (i: number): boolean => {
    if (i === indices.length) {
      const term = substituteIndices(body, values);
      if (term === undefined) return false;
      terms.push(term);
      return true;
    }
    const { name, from, to } = indices[i];
    for (let value = from; value <= to; value++) {
      values.set(name, value);
      if (!write(i + 1)) return false;
    }
    return true;
  };
  if (!write(0)) return undefined;
  budget.terms -= count;
  return x.engine.function(join, terms, { form: 'raw' });
}

/**
 * The raw operands `ops` of the formula operator `head`, where each
 * `Symbol` call of the formula (the first operand) that computes its name is
 * the request `Evaluate(Symbol(…))`. The request runs in the caller, before the
 * operator binds its variables, so the name is a variable of the formula:
 * with `nm = "x"`, `D(Symbol(nm)^2, x)` is `2x`. Kept as a call, the name is
 * in a string, and the derivative would read the call as a constant.
 *
 * A variable operand that is such a call is a request too:
 * `D(Symbol(nm)^2, Symbol(nm))` is `2x`. A call of the formula is left as it
 * is when it reads a name that the formula binds, or the name of a variable
 * of the operator: in `Sum(Symbol(String("x", k)), …)`, the name reads the
 * index `k` of each term, and the caller has no such value. A sum or a
 * product with integer literal bounds is written out first, so that each
 * term has its name (`expandedFiniteSum()`). A bound, a point
 * or an order is a value of the caller, not a variable. A call in a block of
 * several statements, or in another scoped operator that declares no binding
 * site, stays too: in such a block, only the reads of parameters are requests.
 * A call whose name is written out with strings and integers is the symbol
 * itself (the canonical form of `Symbol`), and needs no request.
 */
export function requestComputedNames(
  head: FormulaHead,
  ops: Expression[],
  isParameter: (symbol: Expression & { symbol: string }) => boolean
): Expression[] {
  if (!ops[0]) return ops;
  const ce = ops[0].engine;

  // `x` as a request when it is a `Symbol` call that computes its name. The
  // request reads the name, not the value of the symbol (`syntaxRequests()`).
  const request = (
    x: Expression,
    variablePosition = false
  ): Expression | undefined => {
    if (!isComputedNameCall(x)) {
      if (
        variablePosition &&
        isFunction(x, 'Symbol') &&
        isLibraryOperator(x) &&
        x.nops > 0 &&
        isSymbol(x.canonical)
      )
        return x.canonical;
      return undefined;
    }
    const wrapped = ce.function('Evaluate', [x], { form: 'raw' });
    return quotationOperator(wrapped) === 'Evaluate' ? wrapped : x;
  };

  // The names of the variables, read from the positions of the variables
  // only: a bound, a point or an order is a value of the caller. A variable
  // that is a computed name is a request too (`formulaNameRequest()`,
  // `isVariableRequest()`).
  const args = [...ops];
  const variables = new Set<string>();
  const variable = (x: Expression): Expression => {
    const name = request(x, true) ?? x;
    if (isSymbol(name)) variables.add(name.symbol);
    return name;
  };
  const rebuild = (x: Expression & FunctionInterface, items: Expression[]) =>
    items.every((item, i) => item === x.ops[i])
      ? x
      : ce.function(x.operator, items, { form: 'raw' });
  if (head === 'JacobianMatrix' || isSolverHead(head)) {
    for (let i = 1; i < ops.length; i++) {
      const spec = ops[i];
      const item = (x: Expression): Expression => {
        const domain = isSolverHead(head) ? solverDomain(x) : undefined;
        if (!domain) return variable(x);
        return rebuild(domain, [variable(domain.op1), ...domain.ops.slice(1)]);
      };
      const items = variableItems(head, spec);
      args[i] =
        items.length === 1 && items[0] === spec
          ? item(spec)
          : rebuild(spec as Expression & FunctionInterface, items.map(item));
    }
  } else {
    // The positions of the variables depend on whether an operand is a
    // request (the variable of a `Limit`, the bounds after a flat variable
    // of an `Integrate`): read them with each computed name as a request.
    // The operands at the other positions stay as written.
    const requested = ops.map((op, i) => (i > 0 && request(op, true)) || op);
    for (const i of formulaSpecs(head, requested)) {
      const spec = requested[i];
      args[i] = isFormulaClause(head, spec)
        ? rebuild(spec, [variable(spec.op1), ...spec.ops.slice(1)])
        : variable(spec);
    }
  }
  // The body of a function literal whose parameters are the variables is the
  // formula, and is walked as one.
  const literal = formulaLiteral(head, args);
  const formula = literal?.body ?? ops[0];
  for (const name of literal?.variables ?? []) variables.add(name);
  const parameters = literal?.parameters ?? NO_NAMES;

  // Whether a symbol of `x` is one of `names`. An explicit stack, as in the
  // walk below, also handles a deep operand.
  const reads = (x: Expression, names: ReadonlySet<string>): boolean => {
    const pending = [x];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (isSymbol(node) && names.has(node.symbol)) return true;
      if (isFunction(node)) pending.push(...node.ops);
    }
    return false;
  };

  // The replacement of `node` when it is a leaf of the walk: a request, or
  // `node` itself when the walk does not go into it. When the walk visits
  // its operands, the names bound around it and those that it binds.
  // `entered` is true for a function literal that is a part of the formula
  // (`isFormulaLiteral()`). In such a literal, and in a block of several
  // statements (`inLiteral`), only the reads of parameters are requests: a
  // computed name can read a parameter of the literal or a local of the block.
  const leaf = (
    node: Expression,
    bound: ReadonlySet<string>,
    entered: boolean,
    inLiteral: boolean
  ):
    | Expression
    | {
        bound: ReadonlySet<string>;
        binders?: DeclaredBinders;
        block?: BlockParts;
      } => {
    if (
      node !== ops[0] &&
      isSymbol(node) &&
      !bound.has(node.symbol) &&
      isParameter(node)
    ) {
      return markParameterRead(head === 'D' ? node.canonical : node);
    }
    if (!isFunction(node) || constructed.has(node)) return node;
    if (entered) return { bound, binders: declaredBinders(node) };
    // Another function literal below the formula has its own lexical
    // environment. Its free variables keep their original bindings.
    if (node.operator === 'Function') return node;
    // EvaluateAt reads a stored formula before its surrounding operator
    // shields the coefficients. Its point stays in the mathematical scope.
    if (
      !inLiteral &&
      (head === 'D' || head === 'Limit' || head === 'Series') &&
      isFunction(node, 'EvaluateAt') &&
      isLibraryOperator(node) &&
      isSymbol(node.op1) &&
      !bound.has(node.op1.symbol)
    ) {
      const def = ce.lookupDefinition(node.op1.symbol);
      if (
        def &&
        'value' in def &&
        !def.value.isConstant &&
        !def.value.type.matches('function')
      )
        return rebuild(node, [
          ce.function('Evaluate', [node.op1], { form: 'raw' }),
          ...node.ops.slice(1),
        ]);
    }
    const wrapped = request(node);
    if (wrapped) return inLiteral || reads(node, bound) ? node : wrapped;
    // A request already runs in the caller, and the operand of a quotation
    // is not a formula of this operator.
    if (quotationOperator(node) !== undefined) return node;
    const binders = declaredBinders(node);
    if (binders) return { bound, binders };
    const block = blockParts(node) ?? dictionaryParts(node);
    if (block) return { bound, block };
    if (isSingleStatementBlock(node)) return { bound };
    // The statements of a block. The names that they assign are bound names.
    if (
      inLiteral &&
      (isWrite(node) ||
        (['Loop', 'DefineFunction', 'Typed'].includes(node.operator) &&
          isLibraryOperator(node)))
    )
      return { bound };
    if (
      isLibraryOperator(node) &&
      isCollectionReduction(node.operator, node.nops)
    )
      return { bound };
    const def = ce.lookupDefinition(node.operator);
    if (isOperatorDef(def) && def.operator.scoped) return node;
    // A qualified call (`std::sum(…)` is `Apply(Module(Sum), …)`) has no
    // binding site of its own: the walk does not go into a qualified binder
    // or a qualified scoped operator, which can bind a name its operands
    // read.
    if (
      node.operator === 'Apply' &&
      isFunction(node.op1, 'Module') &&
      node.op1.nops === 1 &&
      isSymbol(node.op1.op1)
    ) {
      const name = node.op1.op1.symbol;
      if (isCollectionReduction(name, node.nops - 1)) return { bound };
      const library = ce.lookupDefinition(name);
      if (
        !isOperatorDef(library) ||
        library.operator.scoped ||
        library.operator.bindingSites !== undefined ||
        (library.operator.lazy &&
          !BINDS_NO_NAME.has(name) &&
          !callsItsLiterals(name, node.ops.slice(1)) &&
          name !== 'Pipe')
      )
        return node;
      return { bound };
    }
    // A lazy operator holds its operands as written, and its canonical form
    // can bind a name that they read, as that of a `Table` with an iterator does
    // (`withoutTableIterators()` replaces a valid one). The walk goes only into the lazy operators
    // known to bind no name or to only call their function literals, and into a
    // pipe.
    if (
      isOperatorDef(def) &&
      def.operator.lazy &&
      !BINDS_NO_NAME.has(node.operator) &&
      !callsItsLiterals(node.operator, node.ops) &&
      !isFieldCall(node) &&
      node.operator !== 'Pipe' &&
      !appliedLiteral(node)
    )
      return node;
    return { bound };
  };

  // The names bound in operand `i` of a node.
  type BoundIn = (i: number) => ReadonlySet<string>;
  // The parts of a node that are outside the scope of a variable, and the names
  // bound in them.
  type Outside = {
    paths: OutsideParts['paths'];
    bound: ReadonlySet<string>;
  };
  type Frame = {
    node: Expression & FunctionInterface;
    // The operands to visit: those of the node, or the parts of a block or of a
    // dictionary.
    ops: readonly Expression[];
    block?: BlockParts;
    boundIn: BoundIn;
    // The parts of the operand `i` that are outside the scope of a variable.
    outside: (i: number) => Outside | undefined;
    inLiteral: boolean;
    next: number;
    changed?: Expression[];
  };
  const stack: Frame[] = [];
  // The terms that the sums of the formula may still write out.
  const budget = { terms: MAX_EXPANDED_TERMS };
  let result: Expression | undefined;
  type Start = {
    node: Expression;
    bound: ReadonlySet<string>;
    outside?: Outside;
    entered: boolean;
    inLiteral: boolean;
  };
  let start: Start | undefined = {
    node: formula,
    bound: new Set([...variables, ...parameters, ...assignedNames(formula)]),
    entered: false,
    // A computed name can be a parameter that is not a variable: such a literal
    // is read as one that the formula applies.
    inLiteral: parameters.size > 0,
  };
  for (;;) {
    if (start) {
      const { entered, inLiteral } = start;
      const node =
        (inLiteral ? undefined : expandedFiniteSum(start.node, budget)) ??
        start.node;
      const visit = leaf(node, start.bound, entered, inLiteral);
      if ('engine' in visit) result = visit;
      else {
        const call = node as Expression & FunctionInterface;
        const { bound, binders, block } = visit;
        const boundIn: BoundIn = binders
          ? (i) => new Set([...bound, ...namesInOperand(i, binders)])
          : block
            ? (i) => new Set([...bound, ...block.parts[i].names])
            : () => bound;
        const around = start.outside;
        stack.push({
          node: call,
          ops: block?.parts.map(({ part }) => part) ?? call.ops,
          block,
          boundIn,
          outside: (i) => {
            if (around)
              return { ...around, paths: partsBelow(around.paths, i) };
            const parts = outsidePartsAt(call, i, binders);
            return (
              parts && {
                paths: parts.paths,
                bound:
                  outsideShadow(bound, boundIn(i), parts.names) ?? NO_NAMES,
              }
            );
          },
          inLiteral,
          next: 0,
        });
      }
      start = undefined;
    }
    const frame = stack.at(-1);
    if (!frame) break;
    // Record the operand that the last step rewrote.
    if (result !== undefined) {
      const i = frame.next - 1;
      if (result !== frame.ops[i])
        (frame.changed ??= [...frame.ops])[i] = result;
      result = undefined;
    }
    while (
      frame.next < frame.ops.length &&
      (isQuotedOperand(frame.node.operator, frame.next) ||
        (frame.node.operator === 'Function' && frame.next > 0) ||
        (frame.node.operator === 'Apply' &&
          frame.next === 0 &&
          isSymbol(frame.node.op1)))
    )
      frame.next++;
    if (frame.next < frame.ops.length) {
      const i = frame.next++;
      const node = frame.ops[i];
      const entered = isFormulaLiteral(frame.node, node);
      const outside = frame.outside(i);
      const isOutside = outside?.paths.some((path) => path.length === 0);
      start = {
        node,
        bound: isOutside ? outside!.bound : frame.boundIn(i),
        outside: isOutside || !outside?.paths.length ? undefined : outside,
        entered,
        inLiteral:
          entered ||
          frame.inLiteral ||
          (frame.block !== undefined && frame.node.operator === 'Block'),
      };
      continue;
    }
    stack.pop();
    if (!frame.changed) result = frame.node;
    else if (frame.block) result = frame.block.rebuild(frame.changed);
    else
      result = ce.function(frame.node.operator, frame.changed, { form: 'raw' });
    if (frame.changed?.some((child) => parameterPaths.has(child)))
      parameterPaths.add(result);
  }
  if (result !== undefined) {
    const walked = result;
    args[0] = rewriteFormula(head, args, () => walked);
  }
  return args.every((x, i) => x === ops[i]) ? ops : args;
}
