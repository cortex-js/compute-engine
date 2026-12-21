import type { Expression } from '../compute-engine.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { isMatrixTyped } from '../compute-engine/boxed-expression/arithmetic-power.js';
import { isCollectionShaped } from '../compute-engine/collection-utils.js';
import { isLibraryOperator } from '../compute-engine/library-shadowing.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, stringValue, symbol } from '../math-json/utils.js';
import type { EpsilProgramSites } from './program-sites.js';
import { UnsupportedProgram } from './machine-patterns.js';

export const relations = new Map([
  ['Less', '<'],
  ['LessEqual', '<='],
  ['Greater', '>'],
  ['GreaterEqual', '>='],
  ['Equal', '==='],
  ['NotEqual', '!=='],
]);

type Sites = {
  checked: Map<Node, Expression>;
  scalar: Set<Node>;
  reversed: Set<Node>;
  products: Set<Node>;
  origins: Map<readonly number[], Node>;
};

// Inspect types before erasure. A scalar short circuit would lose the
// shape of an operand that it skips, and can skip effects of a vector If.
function checkOperation(node: Expression, statement: Node, sites: Sites): void {
  if (isDictionary(node)) {
    for (const value of node.values) checkOperation(value, statement, sites);
    return;
  }
  if (!isFunction(node)) return;
  if (node.isCanonical) {
    const raw = node.sourceOffsets && sites.origins.get(node.sourceOffsets);
    if (raw && operator(raw) === node.operator) sites.checked.set(raw, node);
    const relation = relations.has(node.operator);
    if (
      (relation || node.operator === 'Add' || node.operator === 'Multiply') &&
      isLibraryOperator(node)
    ) {
      // Boxing forwards the metadata object of a surviving occurrence.
      // Equal coordinates on two synthetic nodes do not imply identity.
      if (
        raw &&
        relation &&
        node.nops === 2 &&
        node.ops.every((x) => x.type.matches('real'))
      )
        sites.scalar.add(raw);
      if (!node.isPure && raw) {
        const args = operands(raw);
        const ordered = node.ops.map(
          (x) => x.sourceOffsets && sites.origins.get(x.sourceOffsets)
        );
        if (
          args.length === 2 &&
          ordered.length === 2 &&
          ordered[0] === args[1] &&
          ordered[1] === args[0]
        )
          sites.reversed.add(raw);
        else if (ordered.length >= 2) {
          const leaves: Node[] = [];
          function flatten(n: Node) {
            if (
              operator(n) === node.operator ||
              (node.operator === 'Add' && operator(n) === 'Subtract')
            )
              operands(n).forEach(flatten);
            else leaves.push(n);
          }
          args.forEach(flatten);
          const positions = ordered.map((n) =>
            n === undefined ? -1 : leaves.indexOf(n)
          );
          const known = positions.filter((i) => i >= 0);
          if (known.some((i, j) => j && i < known[j - 1]))
            throw new UnsupportedProgram(
              raw,
              'Cannot reorder effectful operands.'
            );
        }
      }
    }
    switch (node.operator) {
      case 'If':
      case 'And':
      case 'Or': {
        const conditions = node.operator === 'If' ? [node.op1] : node.ops;
        if (!isLibraryOperator(node)) break;
        for (const test of conditions) {
          if (isCollectionShaped(test))
            throw new UnsupportedProgram(
              statement,
              'Cannot select branches with a list condition.'
            );
        }
        break;
      }
      case 'MatrixPower':
      case 'Multiply':
        if (!isLibraryOperator(node)) break;
        if (node.operator === 'MatrixPower')
          throw new UnsupportedProgram(
            statement,
            'Cannot lower matrix powers.'
          );
        if (
          node.ops.filter(isCollectionShaped).length > 1 &&
          node.ops.some((x) => isMatrixTyped(x) || x.type.matches('list<list>'))
        ) {
          // Only dynamic products with a surviving source operation can
          // use the rank-dispatched kernels. Leave literal folding alone.
          if (
            !raw ||
            operator(raw) !== 'Multiply' ||
            operands(raw).length !== 2 ||
            operands(raw).every((n) => operator(n) === 'List')
          )
            throw new UnsupportedProgram(
              statement,
              'Cannot identify a dynamic matrix product.'
            );
          sites.products.add(raw);
        }
        break;
    }
  }
  for (const child of node.ops) checkOperation(child, statement, sites);
}

export function verifyMachinePlan(
  resolution: EpsilProgramSites,
  tree: Node,
  program: Expression,
  order: readonly number[]
) {
  const raw = operands(tree);
  if (
    !isFunction(program, 'Program') ||
    !program.isValid ||
    order.length !== raw.length
  )
    throw new UnsupportedProgram(tree);
  if (
    program.nops !== raw.length ||
    new Set(order).size !== raw.length ||
    order.some((i) => !Number.isInteger(i) || i < 0 || i >= raw.length)
  )
    throw new UnsupportedProgram(tree, 'Invalid statement order.');
  const statements = order.map((i) => raw[i]);
  // Each method keeps the original function node. Its captures and
  // argument identities are checked by the same walk as named functions.
  const methods = new Map<string, Map<string, Node>>();
  for (const statement of statements) {
    if (operator(statement) !== 'DeclareConformance') continue;
    const [target, , members, ...rest] = operands(statement);
    const receiver = stringValue(target);
    if (!receiver || rest.length || operator(members) !== 'Dictionary')
      throw new UnsupportedProgram(statement);
    for (const pair of operands(members)) {
      const [key, fn] = operands(pair);
      const name = symbol(key);
      if (!name || operator(fn) !== 'Function' || operands(fn).length < 2)
        throw new UnsupportedProgram(pair);
      const cases = methods.get(name) ?? new Map<string, Node>();
      if (cases.has(receiver)) throw new UnsupportedProgram(pair);
      cases.set(receiver, fn);
      methods.set(name, cases);
    }
  }
  const sites: Sites = {
    checked: new Map(),
    scalar: new Set(),
    reversed: new Set(),
    products: new Set(),
    origins: new Map(),
  };
  const occurrences = new Map(resolution.sites.map((s) => [s.start, s]));
  const bindings = resolution.bindings.map((binding, index) => ({
    ...binding,
    index,
    owner: tree,
    mutable: false,
    storage:
      binding.kind === 'external'
        ? 'real'
        : binding.form === 'function'
          ? 'procedure'
          : 'value',
  }));
  const references = new Map<Node, number>();
  const captures = new Map<Node, Set<number>>();
  const services = new Map<string, { index: number; first: Node }>();
  const calls = new Map<
    Node,
    {
      name: string;
      signature:
        NonNullable<Expression['operatorDefinition']>['signature'] | undefined;
      arity: number | 'dynamic';
      failure: 'value-or-throw' | 'throw';
    }
  >();
  const logs: [number, number][] = [];
  const logSites = new Map<Node, number>();
  const uses: [Node, number][] = [];
  const propositions = new Set<number>();
  const analyzers = new Set([
    'IsTautology',
    'IsSatisfiable',
    'TruthTable',
    'ToCNF',
    'ToDNF',
    'MinimalDNF',
    'MinimalCNF',
    'PrimeImplicants',
    'PrimeImplicates',
  ]);
  const connectives = new Set([
    'And',
    'Or',
    'Not',
    'Implies',
    'Equivalent',
    'Xor',
    'Nand',
    'Nor',
    ...analyzers,
  ]);
  let symbolic = false;
  function visit(n: Node, owner: Node) {
    const range =
      typeof n === 'object' && 'sourceOffsets' in n && n.sourceOffsets;
    const head = operator(n);
    if (range) {
      if (head) sites.origins.set(range, n);
      else if (!sites.origins.has(range)) sites.origins.set(range, n);
      const spelling = symbol(n);
      // A sequence pattern includes the ellipsis in the node but the
      // resolver records the occurrence of the identifier alone.
      const site =
        occurrences.get(range[0]) ??
        (spelling?.startsWith('___')
          ? occurrences.get(range[1] - spelling.length + 3)
          : undefined);
      if (site && site.role !== 'reference') {
        const binding = bindings[site.binding];
        const name = head || symbol(n);
        if (
          binding &&
          (name === binding.name ||
            (binding.form === 'pattern' &&
              name?.replace(/^_+/, '') === binding.name))
        ) {
          references.set(n, binding.index);
          if (site.role === 'definition') binding.owner = owner;
          else {
            if (site.role === 'write' || site.role === 'read-write')
              binding.mutable = true;
            uses.push([owner, binding.index]);
          }
        }
      }
    }
    if (head === 'Function') {
      owner = n;
      captures.set(owner, new Set());
    }
    for (const child of operands(n)) visit(child, owner);
    if (connectives.has(head)) {
      for (const child of operands(n)) {
        const index = references.get(child);
        if (
          index !== undefined &&
          symbol(child) &&
          bindings[index].kind === 'unresolved'
        )
          propositions.add(index);
      }
    }
    if (head === 'Symbol' || analyzers.has(head)) symbolic = true;
    if (
      ['ForAll', 'Exists', 'ExistsUnique', 'NotForAll', 'NotExists'].includes(
        head
      )
    ) {
      // The resolver groups a finite quantifier parameter with its reads,
      // including the occurrence introducing it in the domain clause.
      const clause = operands(n)[0];
      if (operator(clause) === 'Element') {
        const index = references.get(operands(clause)[0]);
        if (index !== undefined && bindings[index].form === 'parameter')
          bindings[index].owner = owner;
      }
    }
  }
  visit(tree, tree);
  for (const fn of captures.keys()) {
    for (const param of operands(fn).slice(1)) {
      if (operator(param) !== 'Typed') continue;
      const [target, type] = operands(param);
      const annotation = stringValue(type);
      const index = references.get(target);
      if (
        index !== undefined &&
        bindings[index].form === 'parameter' &&
        (annotation === 'real' || annotation === 'integer')
      )
        bindings[index].storage = 'real';
    }
  }
  for (const [owner, index] of uses) {
    const b = bindings[index];
    if (owner !== b.owner && b.kind !== 'library' && b.kind !== 'unresolved')
      captures.get(owner)?.add(index);
  }
  // Follow result positions through direct calls before erasure. A
  // handled error (for example under IsError) is an ordinary operand.
  const bodies = new Map<number, Node>();
  for (const statement of statements) {
    if (operator(statement) !== 'DefineFunction') continue;
    const [name, fn] = operands(statement);
    const index = references.get(name);
    if (index !== undefined) bodies.set(index, operands(fn)[0]);
  }
  function mayReturnError(n: Node, seen = new Set<number>()): boolean {
    const head = operator(n);
    const args = operands(n);
    switch (head) {
      case 'RuntimeError':
      case 'NumberFrom':
        return true;
      case 'Block':
        return !!args.length && mayReturnError(args.at(-1)!, seen);
      case 'Typed':
        return mayReturnError(args[0], seen);
      case 'If':
        return args.slice(1).some((x) => mayReturnError(x, seen));
    }
    const index = references.get(n);
    if (!head || index === undefined || seen.has(index)) return false;
    const body = bodies.get(index);
    return !!body && mayReturnError(body, seen.add(index));
  }
  for (const [i, node] of program.ops.entries()) {
    // A top-level write reports an error in its value even though the
    // statement itself returns Nothing. NumberFrom can fail dynamically.
    let value = node;
    if (isFunction(node, 'Declare')) {
      const attrs = node.ops.at(-1);
      if (isDictionary(attrs)) value = attrs.get('value') ?? node;
    } else if (isFunction(node, 'Assign')) value = node.op2;
    if (
      value.type.type === 'never' ||
      isLibraryOperator(value, 'NumberFrom') ||
      mayReturnError(statements[i])
    )
      throw new UnsupportedProgram(
        statements[i],
        'Cannot report an unhandled error.'
      );
    checkOperation(node, statements[i], sites);
  }
  // Membership in exact number sets cannot be recovered from a double.
  // Retain checked literal lists only while their binding is immutable.
  const rationals = new Map<number, boolean[]>();
  for (const [i, raw] of statements.entries()) {
    if (operator(raw) !== 'Declare') continue;
    const index = references.get(operands(raw)[0]);
    const stmt = program.ops[i];
    if (
      index === undefined ||
      bindings[index].mutable ||
      !isFunction(stmt, 'Declare')
    )
      continue;
    const attrs = stmt.ops.at(-1);
    const init = isDictionary(attrs) ? attrs.get('value') : undefined;
    if (!init || !isFunction(init, 'List')) continue;
    const flags = init.ops.map((x) =>
      isNumber(x)
        ? x.isRational
        : isSymbol(x, 'Pi') || isSymbol(x, 'ExponentialE')
          ? false
          : undefined
    );
    if (flags.every((x) => x !== undefined)) rationals.set(index, flags);
  }
  // Only source binders have an ordinal. Implicit pipe arguments and
  // parser-generated names remain lexical to their introducing construct.
  function key(n: Node, name: string): number | string {
    const index = references.get(n);
    if (index === undefined) return name;
    const b = bindings[index];
    return b.name === name &&
      (b.kind === 'program' || b.kind === 'local' || b.kind === 'external') &&
      b.form !== 'type'
      ? index
      : name;
  }
  // Static services take machine values and return a machine value
  // (including an Error for RuntimeError or NumberFrom). The checker
  // has validated source calls. First-class references retain their
  // callable signature. A throw propagates out of the invocation.
  function service(node: Node, name: string) {
    let slot = services.get(name);
    if (!slot) {
      slot = { index: services.size, first: node };
      services.set(name, slot);
    }
    const args = operands(node);
    const dynamic =
      !operator(node) || args.some((a) => operator(a) === 'Spread');
    calls.set(node, {
      name,
      signature: sites.checked.get(node)?.operatorDefinition?.signature,
      arity: dynamic ? 'dynamic' : args.length,
      failure:
        name === 'RuntimeError' || name === 'NumberFrom'
          ? 'value-or-throw'
          : 'throw',
    });
    return 'R.ops[' + slot.index + ']';
  }

  function link(implementations: object) {
    return Array.from(services, ([name, { first }]) => {
      const operation: unknown = Reflect.get(implementations, name);
      if (
        !Object.hasOwn(implementations, name) ||
        typeof operation !== 'function'
      )
        throw new UnsupportedProgram(
          first,
          'Missing machine service `' + name + '`.'
        );
      return operation;
    });
  }

  function registerLog(n: Node) {
    let id = logSites.get(n);
    if (id === undefined) {
      const range =
        typeof n === 'object' && 'sourceOffsets' in n && n.sourceOffsets;
      if (!range) throw new UnsupportedProgram(n, 'Missing print location.');
      id = logs.push(range) - 1;
      logSites.set(n, id);
    }
    return id;
  }
  return {
    propositions,
    symbolic,
    rationals,
    statements,
    methods,
    sites,
    key,
    references,
    bindings,
    captures,
    logs,
    registerLog,
    calls,
    service,
    link,
  };
}

/** The only host service of a structured entry. Formatting runs before
 * the call. A failure stops the invocation at the executing site. */
export function linkMachineLog(
  sites: readonly [number, number][],
  log?: (line: string) => void
) {
  if (!sites.length) return undefined;
  if (typeof log !== 'function') throw new TypeError('Expected a log service.');
  return (site: number, line: string): void => {
    try {
      log(line);
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : 'Log service failed.';
      throw Object.assign(new Error(message, { cause }), {
        range: [...sites[site]],
      });
    }
  };
}
