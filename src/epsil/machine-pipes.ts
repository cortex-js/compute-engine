/** How each pipe of the program gives the piped value to its stage. The
 * engine decides, from the types of the value and of the stage, as it does
 * when it evaluates the pipe. */
import type { Expression } from '../compute-engine.js';
import {
  isFunction,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { isPipeMappableType } from '../compute-engine/library/core.js';
import { isSubtype, provablyDisjoint } from '../common/type/subtype.js';
import { collectionElementType, functionResult } from '../common/type/utils.js';
import type { Type } from '../common/type/types.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, stringValue, symbol } from '../math-json/utils.js';
import {
  initializer,
  isRewrittenAs,
  type MachineFacts,
} from './machine-facts.js';

/**
 * - `whole`: one call with the piped value;
 * - `Map`, `Filter`: one call for each element of a list;
 * - `scalar`: `Map` when the value is a list at run time, and one call for
 *   any other value;
 * - `project`: the same, and a list of booleans selects the elements.
 */
export type PipeRoute = 'whole' | 'Map' | 'Filter' | 'scalar' | 'project';

type Context = {
  facts: MachineFacts;
  /** The node that `x` was boxed from. */
  origin: (x: Expression) => Node | undefined;
  /** What the name `n` denotes. */
  binding: (
    n: Node
  ) => { kind: string; form?: string; mutable: boolean } | undefined;
};

export type MachinePipes = ReturnType<typeof planPipes>;

type LexicalScope = Parameters<Expression['engine']['_inScope']>[0];

export function planPipes(
  program: Expression,
  { facts, origin, binding }: Context
) {
  const ce = program.engine;
  /** The use of a stage that is a function. Absent when it is not known. */
  const routes = new Map<Node, PipeRoute>();
  /** For a stage that is a call with a missing argument, the arguments with
   * the piped value in its place, or undefined when that is not known. */
  const completed = new Map<Node, readonly Node[] | undefined>();

  /** The canonical form of each call that a pipe holds: its piped value, the
   * written arguments of its stage, and the calls in them. The canonical form
   * of the pipe holds them as they are written, with no type and, when they
   * read a variable, no origin. The form of a subtracted product can have the
   * other sign: `-2 * xs` for `2 * xs` in `rs - 2 * xs`. Read its type and its
   * operators, never its value. */
  const held = new Map<Node, Expression>();
  /** The canonical form of the stage of a pipe, when the stage is a call. */
  const stages = new Map<Node, Expression>();
  /** The calls of `held` that are pipes, by canonical form. */
  const heldPipes = new Map<Expression, Node>();
  function isFormOf(source: string, canonical: string): boolean {
    return source === canonical || isRewrittenAs(source, canonical);
  }

  function hold(n: Node, x: Expression): void {
    if (!isFunction(x) || !x.isCanonical) return;
    if (!isFormOf(operator(n), x.operator)) return;
    // The type of `abs(_)` takes the piped value for one number.
    if (held.get(n) === x || readsPipedValue(n)) return;
    held.set(n, x);
    if (operator(n) === 'Pipe') {
      heldPipes.set(x, n);
      return;
    }
    if (x.operator === operator(n)) holdOperands(operands(n), x.ops);
    if (x.operator === 'Add' || x.operator === 'Multiply')
      holdTerms(operands(n), x.operator, x.ops);
  }

  /** Hold the operands `args` of a sum or a product, and those of the inner sums
   * that its canonical form merges. The terms of this form can have another
   * order and a minus sign, so the names and the numbers in a term tell which
   * operand it is. */
  function holdTerms(
    args: readonly Node[],
    head: 'Add' | 'Multiply',
    terms: readonly Expression[]
  ): void {
    const written = new Set<Node>();
    const collect = (arg: Node): void => {
      if (isFormOf(operator(arg), head)) operands(arg).forEach(collect);
      else written.add(arg);
    };
    args.forEach(collect);
    const termsOf = new Map<Node, Expression[]>();
    for (const x of terms) {
      const found = new Set<Node | undefined>();
      findOperands(x, written, found);
      const [arg] = found;
      if (found.size !== 1 || arg === undefined) continue;
      const known = termsOf.get(arg);
      if (known) known.push(x);
      else termsOf.set(arg, [x]);
    }
    for (const [arg, found] of termsOf) {
      const [x] = found;
      const isNegated = isFunction(x, 'Negate');
      if (found.length === 1 && isNegated === (operator(arg) === 'Negate'))
        hold(arg, x);
      // The minus sign goes to each term of an inner sum: `-(a - b) - 1`.
      else if (operator(arg) === 'Negate')
        holdTerms(operands(arg), head, found);
      else if (found.length === 1 && isNegated) hold(arg, x.op1);
    }
  }

  /** Add to `found` each operand of `written` that holds a name or a number of
   * `x`, and undefined for one that no operand holds. */
  function findOperands(
    x: Expression,
    written: ReadonlySet<Node>,
    found: Set<Node | undefined>
  ): void {
    if (isFunction(x)) {
      for (const y of x.ops) findOperands(y, written, found);
      return;
    }
    let node = origin(x);
    // A constant such as `pi`, or a number that is computed, has no origin.
    if (node === undefined) return;
    while (node !== undefined && !written.has(node))
      node = facts.parents.get(node);
    found.add(node);
  }

  /** Hold the operands of a call, unless its canonical form has other operands
   * or another order. */
  function holdOperands(
    args: readonly Node[],
    ops: readonly Expression[]
  ): void {
    if (args.length !== ops.length) return;
    const heads = args.map(operator);
    if (ops.some((x, i) => heads[i] && !isFormOf(heads[i], x.operator))) return;
    for (const [i, x] of ops.entries())
      if (heads.indexOf(heads[i]) === heads.lastIndexOf(heads[i]))
        hold(args[i], x);
  }

  /** Whether `n` holds a `_` that stands for a piped value. */
  function readsPipedValue(n: Node): boolean {
    if (symbol(n) === '_') return true;
    const args = operands(n);
    return (operator(n) === 'Pipe' ? args.slice(0, 1) : args).some(
      readsPipedValue
    );
  }

  const temporaries = new Map<string, Expression>();
  /** A symbol that stands for a piped value of the given type. The first call
   * for a type declares the symbol in the current scope. */
  function valueOf(type: 'unknown' | 'list<unknown>'): Expression {
    let value = temporaries.get(type);
    if (!value) {
      let name = 'pipedValue';
      while (ce.lookupDefinition(name)) name += '_';
      ce.declare(name, type);
      value = ce.symbol(name);
      temporaries.set(type, value);
    }
    return value;
  }

  /** The use of `stage`, which is a function or the name of one. */
  function use(topic: Expression, stage: Expression): PipeRoute | undefined {
    const made = ce._pipeFunctionStageAsCall(topic, stage);
    if (!made) return;
    if (made.stageAt === undefined) return 'whole';
    const head = made.call.operator;
    return head === 'Map' || head === 'Filter' ? head : 'whole';
  }

  /** The use when only the piped value tells whether it is a list. A list
   * whose elements have no known type stands for it. */
  function useByValue(stage: Expression): PipeRoute | undefined {
    const list = valueOf('list<unknown>');
    const route = use(list, stage);
    if (route === 'Map') return 'scalar';
    if (route === 'Filter') return 'project';
    if (route) return route;
    // With no element type, `x + 1` can be a number or a list. The signature
    // tells whether a result can be a boolean, and `project` reads each one.
    const signature = stage.type.type;
    if (typeof signature !== 'object' || signature.kind !== 'signature') return;
    const param = [...(signature.args ?? []), ...(signature.optArgs ?? [])][0]
      ?.type;
    if (!param) return;
    if (param !== 'unknown' && !provablyDisjoint(param, list.type.type)) return;
    const result = functionResult(signature);
    if (!result || result === 'never') return;
    if (isSubtype(result, 'boolean')) return 'project';
    return provablyDisjoint(result, 'boolean') ? 'scalar' : undefined;
  }

  function isMappable(topic: Expression): boolean | undefined {
    const type = topic.type.type;
    return type === 'unknown' || type === 'any'
      ? undefined
      : isPipeMappableType(type);
  }

  function isChain(n: Node): boolean {
    return operator(n) === 'Pipe';
  }

  /** Whether the annotation `n` tells which values are lists, at each
   * depth. `any` and `number | list<number>` do not. */
  function isDecided(n: Node): boolean {
    const text = stringValue(operands(n)[1]);
    if (!text || /\b(any|unknown|value|expression)\b/.test(text)) return false;
    try {
      let type: Type | undefined = ce.type(text).type;
      // An alias can be a list of itself: `type alias tree = list<tree>`.
      for (let depth = 0; type && isPipeMappableType(type); depth++) {
        if (depth === 8) return false;
        type = collectionElementType(type);
      }
      return type !== undefined && isPipeMappableType(type) === false;
    } catch {
      // A type parameter has no meaning outside its function.
      return false;
    }
  }

  /** Whether `n` has the same value and no effect wherever it is computed. */
  function isFixed(n: Node): boolean {
    const name = binding(n);
    if (['Field', 'MemberCall', 'At'].includes(operator(n))) return false;
    if (name && name.kind !== 'library' && (operator(n) || name.mutable))
      return false;
    return operands(n).every(isFixed);
  }

  /** Whether the static type of `n` is the type of its value. The type of
   * `v |> sqrt` takes a `v` of no known type for one number, and `v` can
   * hold a list. The engine evaluates the piped value of a chain first, and
   * reads the type of what it gives. */
  function isSettled(n: Node, seen = new Set<Node>()): boolean {
    const name = binding(n);
    if (name && name.kind !== 'library') {
      if (operator(n) || name.mutable || seen.has(n)) return false;
      seen.add(n);
      if (name.form !== 'function') {
        const index = facts.references.get(n)!;
        const annotation = facts
          .matched(index)
          .map((x) => facts.parents.get(x))
          .find(
            (x) =>
              x &&
              ['Typed', 'Declare'].includes(operator(x)) &&
              stringValue(operands(x)[1]) !== null
          );
        const declaration = facts.definition(index);
        const value = declaration && initializer(declaration);
        if (
          annotation
            ? !isDecided(annotation)
            : !(value && isSettled(value, seen))
        )
          return false;
      }
    }
    return operands(n).every((x) => isSettled(x, seen));
  }

  /** The position of the piped value, when each value of its type takes the
   * same one. The engine reads the type of the value at run time, and the
   * last parameter that accepts it wins. */
  function slotOf(
    topic: Expression,
    stage: Expression,
    input: Node
  ): number | undefined {
    const at = ce._pipeStageAsCall(topic, stage)?.topicAt;
    const definition = ce.lookupDefinition(stage.operator);
    if (at === undefined || !definition || !('operator' in definition)) return;
    const signature = definition.operator.signature.type;
    if (typeof signature !== 'object' || signature.kind !== 'signature') return;
    const params: Type[] = [
      ...(signature.args ?? []),
      ...(signature.optArgs ?? []),
    ].map((p) => p.type);
    const param = params[at];
    const typed = !isChain(input) || isSettled(input);
    if (param !== 'unknown' && !(typed && param && topic.type.matches(param)))
      return;
    const written = isFunction(stage) ? stage.nops : 0;
    return params
      .slice(at + 1, written + 1)
      .every(
        (p) => typed && p !== 'unknown' && provablyDisjoint(topic.type.type, p)
      )
      ? at
      : undefined;
  }

  function complete(pipe: Node, topic: Expression, stage: Expression) {
    const [input, call] = operands(pipe);
    const at = slotOf(topic, stage, input);
    if (at === undefined) return;
    // The engine evaluates the inner pipe of a chain before the written
    // arguments, and the elements of the lazy list it can give after them.
    if (
      isChain(input) &&
      !(
        operands(call).every(isFixed) &&
        isFunction(stage) &&
        stage.ops.every((x) => x.canonical.isPure)
      )
    )
      return;
    const args = [...operands(call)];
    args.splice(at, 0, input);
    return args;
  }

  /** The function literals of the program, by the node of each. */
  const literals = new Map<Node, Expression>();

  /** The function whose signature tells how the pipe uses the stage `n`.
   * Undefined for a variable that can hold another function when the pipe
   * runs, and for a parameter that receives any function. */
  function functionOf(n: Node, stage: Expression): Expression | undefined {
    if (!isSymbol(stage)) return stage;
    const definition = ce.lookupDefinition(stage.symbol);
    if (definition && 'operator' in definition) return stage;
    if (binding(n)?.mutable) return;
    const type = stage.type.type;
    if (typeof type === 'object' && type.kind === 'signature') return stage;
    const index = facts.references.get(n);
    const declaration =
      index === undefined ? undefined : facts.definition(index);
    if (!declaration) return;
    const body =
      operator(declaration) === 'DefineFunction'
        ? operands(declaration)[1]
        : initializer(declaration);
    return body === undefined ? undefined : literals.get(body);
  }

  function routeOf(topic: Expression, stage: Expression, pipe: Node) {
    const [input, written] = operands(pipe);
    const fn = functionOf(written, stage);
    if (isChain(input) && !isSettled(input)) return fn && useByValue(fn);
    if (isMappable(topic) === false) return 'whole';
    return fn && (use(topic, fn) ?? useByValue(fn));
  }

  /** Whether the stage is a call, with no `_`, of a variable that holds a
   * function. Only a literal that takes the written arguments gives the
   * function to apply. Any other call can miss the piped value. */
  function isPartial(stage: Node): boolean {
    const name = binding(stage);
    if (!operator(stage) || !name) return false;
    if (name.kind === 'library' || !name.form) return false;
    if (name.form === 'function' || name.form === 'type') return false;
    if (hasSlot(stage)) return false;
    const declaration = facts.definition(facts.references.get(stage)!);
    const value = declaration && initializer(declaration);
    return (
      name.mutable ||
      !value ||
      operator(value) !== 'Function' ||
      operands(value).length - 1 !== operands(stage).length
    );
  }

  /** Whether `_` is an argument of a stage. */
  function hasSlot(call: Node): boolean {
    return operands(call).some(
      (x) =>
        symbol(x) === '_' ||
        (operator(x) === 'Spread' && symbol(operands(x)[0]) === '_')
    );
  }

  /** The value that `_` stands for in the stage of a pipe. Any other node is
   * its own value. */
  function pipedValue(n: Node): Node {
    while (symbol(n) === '_') {
      let child = n;
      let parent = facts.parents.get(n);
      while (
        parent &&
        !(operator(parent) === 'Pipe' && operands(parent)[1] === child)
      ) {
        child = parent;
        parent = facts.parents.get(child);
      }
      if (!parent) break;
      n = operands(parent)[0];
    }
    return n;
  }

  /** The arguments of the call in the stage of a pipe. The piped value is
   * `_` where the program writes it. Undefined when its position is not
   * known. */
  function stageArguments(pipe: Node): readonly Node[] | undefined {
    const stage = operands(pipe)[1];
    return hasSlot(stage) ? operands(stage) : completed.get(pipe);
  }

  /** Whether `_` is an argument of the stage of a pipe, and another argument
   * is a formula with `_`. */
  function hasMixedSlots(pipe: Node): boolean {
    const stage = operands(pipe)[1];
    return (
      hasSlot(stage) &&
      operands(stage).some((x) => !!operator(x) && readsPipedValue(x))
    );
  }

  const uses: (() => void)[] = [];
  const visited = new Set<Expression>();
  function visit(node: Expression, scope: LexicalScope): void {
    if (visited.has(node) || !node.isCanonical) return;
    visited.add(node);
    if (isFunction(node, 'Function')) {
      const raw = origin(node);
      if (raw) literals.set(raw, node);
    }
    if (isFunction(node, 'Pipe') && node.nops === 2) {
      const [input, stage] = node.ops;
      const raw = origin(node);
      const source = raw ?? heldPipes.get(node);
      ce._inScope(scope, () => {
        // The canonical form of a pipe holds the piped value unbound.
        const topic = input.canonical;
        const isPipe = raw && operator(raw) === 'Pipe';
        const [written, call] =
          source && operator(source) === 'Pipe' ? operands(source) : [];
        if (written) hold(written, topic);
        if (isSymbol(stage) || isFunction(stage, 'Function')) {
          // A function can be used before the declaration that holds it.
          if (isPipe)
            uses.push(() =>
              ce._inScope(scope, () => {
                const route = routeOf(topic, stage, raw);
                if (route) routes.set(raw, route);
              })
            );
        } else {
          const checked = ce._pipeStageAsCall(topic, stage);
          if (isPipe && checked?.topicAt !== undefined)
            completed.set(raw, complete(raw, topic, stage));
          if (source && checked) stages.set(source, checked.call);
          if (call && isFunction(checked?.call)) {
            const at = checked.topicAt;
            holdOperands(
              operands(call),
              checked.call.ops.filter((_, i) => i !== at)
            );
          }
          if (checked) visit(checked.call, scope);
        }
        visit(topic, scope);
      });
      visit(stage, scope);
      return;
    }
    const inner = node.localScope ?? scope;
    const { ops, values } = node as {
      ops?: readonly Expression[];
      values?: readonly Expression[];
    };
    if (Array.isArray(values)) for (const x of values) visit(x, inner);
    for (const x of ops ?? []) visit(x, inner);
  }
  visit(program, undefined);
  for (const settle of uses) settle();

  // The body of a protocol method or of a match case is not canonical. The
  // use of a stage in it is known from the stage alone. The names that the
  // body binds have no known type.
  function declareLocals(n: Node): void {
    const name = symbol(n) || operator(n);
    if (
      name &&
      binding(n)?.kind === 'local' &&
      !ce.context.lexicalScope.bindings.has(name)
    )
      ce.declare(name, 'unknown');
    for (const child of operands(n)) declareLocals(child);
  }
  for (const n of facts.parents.keys()) {
    if (operator(n) !== 'Pipe' || routes.has(n) || completed.has(n)) continue;
    const stage = operands(n)[1];
    const topic = valueOf('unknown');
    valueOf('list<unknown>');
    ce.pushScope();
    try {
      declareLocals(stage);
      if (symbol(stage) || operator(stage) === 'Function') {
        const fn = functionOf(stage, ce.box(stage));
        const route = fn && useByValue(fn);
        if (route) routes.set(n, route);
      } else if (operator(stage)) {
        const call = ce.box(stage, { form: 'raw' });
        if (ce._pipeStageAsCall(topic, call)?.topicAt !== undefined)
          completed.set(n, complete(n, topic, call));
      }
    } finally {
      ce.popScope();
    }
  }
  for (const n of facts.parents.keys())
    if (operator(n) === 'Pipe' && isPartial(operands(n)[1]))
      completed.set(n, undefined);
  return {
    routes,
    completed,
    held,
    stages,
    hasSlot,
    pipedValue,
    stageArguments,
    hasMixedSlots,
  };
}
