import { analyzers, connectives } from './machine-logic.js';
import { verifyRanks } from './machine-point.js';
import { planDerivatives } from './machine-derivative.js';
import { COLLECTION_SHAPE_TYPE } from '../common/type/primitive.js';
import { kernelFacts, type KernelShape } from './machine-kernels.js';
import { machineErrors } from './machine-errors.js';
import { initializer, isRewrittenAs, machineFacts } from './machine-facts.js';
import { functionResult, isPointElementType } from '../common/type/utils.js';
import { derivativeValueShape } from '../compute-engine/library/calculus.js';
import { typeToString } from '../common/type/serialize.js';
import { applyTypeReference } from '../common/type/reference.js';
import type { Type } from '../common/type/types.js';
import { protocolEdges } from '../compute-engine/conformance-store.js';
import { lookupRecord } from '../compute-engine/scoped-registry.js';
import { planRationalTests } from './machine-rationals.js';
import { rewritePlan } from './machine-rewrite.js';
import { planFormulas } from './machine-formulas.js';
import { mathHeads } from './machine-math.js';
import { standardListProviders } from '../compute-engine/compilation/javascript-list-providers.js';
import type { ScalarCatalog } from './machine-catalog.js';
import { planPipes } from './machine-pipes.js';
import { machineEffects } from './machine-effects.js';
import { effectInputs } from './machine-effect-inputs.js';
import { checkViewEffects } from './machine-view-effects.js';
import { planServices } from './machine-services.js';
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
import { isLiteralParamName } from '../math-json/symbols.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import type { ProgramTreeSites } from './program-sites.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Type tests and protocol dispatch share a closed set of machine predicates.
const tests = new Map(
  Object.entries({
    'integer': 'isInteger',
    'number': 'isNumber',
    'record': 'isRecord',
    'string': 'isString',
    'character': 'isCharacter',
    'error': 'IsError',
    '!error': 'IsError',
    '!missing': 'IsMissing',
  })
);
function predicate(type: string, site: Node) {
  const name = tests.get(type);
  if (!name)
    throw new UnsupportedProgram(
      site,
      'Cannot distinguish this type at machine precision.'
    );
  return { name, negate: type.startsWith('!') };
}

export const relations = new Map([
  ['Less', '<'],
  ['LessEqual', '<='],
  ['Greater', '>'],
  ['GreaterEqual', '>='],
  ['Equal', '==='],
  ['NotEqual', '!=='],
  // `machine-program.ts` emits these two as a test of the difference.
  ['ApproxEqual', '~='],
  ['NotApproxEqual', '!~='],
]);

/** The relations that compare two collections as a whole. */
const equalities = new Set([
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
]);

type Sites = {
  stableReads: Set<Node>;
  constantReads: Set<Node>;
  libraryDivide: boolean;
  /** The runtime helper that applies the stage of a pipe. */
  pipeRoutes: Map<Node, string>;
  projections: Set<Node>;
  frameReads: Set<Node>;
  checked: Map<Node, Expression>;
  /** The canonical form of a call when it has another operator: the sum of a
   * subtraction, and the product of a quotient such as `xs * 3 / 2`. */
  rewritten: Map<Node, Expression>;
  scalar: Set<Node>;
  chains: Map<Node, { reverse: boolean; broadcast: boolean; eager: boolean }>;
  chainScalars: Set<Node>;
  evaluation: Map<Node, 'forward' | 'reverse'>;
  products: Set<Node>;
  /** Products that boxing does not reorder, with their factors that are not
   * numbers. */
  ordered: Map<Node, Node[]>;
  origins: Map<readonly number[], Node>;
};

function origin(x: Expression, sites: Sites) {
  return x.sourceOffsets && sites.origins.get(x.sourceOffsets);
}

/** Record the product `raw`, and the products that are its first factor, when
 * `boxed` has the factors in the order of the source. Boxing sorts the factors
 * that have no declared type, but a product of matrices depends on the order. */
function recordOrder(
  raw: Node,
  boxed: readonly Expression[],
  sites: Sites
): void {
  const products: Node[] = [];
  const written: Node[] = [];
  let first = raw;
  while (operator(first) === 'Multiply' && operands(first).length === 2) {
    products.push(first);
    written.unshift(operands(first)[1]);
    first = operands(first)[0];
  }
  written.unshift(first);
  // A number commutes with every factor.
  const factors = written.filter((n) => machineValue(n) === null);
  const origins = boxed
    .filter((x) => !isNumber(x))
    .map((x) => origin(x, sites));
  if (
    factors.length === origins.length &&
    factors.every((n, i) => n === origins[i])
  )
    for (const n of products) sites.ordered.set(n, factors);
}

// Boxing interns constants and can put a sign on a subtrahend without
// preserving its origin. Never infer an origin for a call by its name.
function signedConstant(x: Expression): boolean {
  if (isFunction(x, 'Negate') && isLibraryOperator(x)) x = x.op1;
  return isSymbol(x, 'Pi') || isSymbol(x, 'ExponentialE');
}

// Purity alone does not make a read stable across a call. Restrict the
// proof to scalar arithmetic on immutable occurrences. Collection access
// can observe mutation even when the binding itself cannot change.
function stableSource(n: Node, sites: Sites): boolean {
  if (machineValue(n) !== null || sites.stableReads.has(n)) return true;
  return (
    ['Add', 'Subtract', 'Multiply', 'Negate', 'Power'].includes(operator(n)) &&
    operands(n).every((arg) => stableSource(arg, sites))
  );
}

function stableArithmetic(x: Expression, sites: Sites): boolean {
  if (isNumber(x)) return true;
  if (isSymbol(x)) {
    const source = origin(x, sites);
    return (
      !!source && sites.stableReads.has(source) && x.type.matches('number')
    );
  }
  return (
    isFunction(x) &&
    ['Add', 'Multiply', 'Negate', 'Power'].includes(x.operator) &&
    isLibraryOperator(x) &&
    x.isPure &&
    x.type.matches('number') &&
    x.ops.every((arg) => stableArithmetic(arg, sites))
  );
}

// Check both representations. A rewrite may have lost a source read,
// and an apparently scalar source operation may actually broadcast.
function stableOperand(n: Node, x: Expression, sites: Sites) {
  return stableSource(n, sites) && stableArithmetic(x, sites);
}

// The engine reverses a descending chain as a whole. Its first
// comparison determines which remaining operands are evaluated.
function checkChain(raw: Node, node: Expression, sites: Sites) {
  if (!isFunction(node)) return;
  const head = operator(raw);
  const reverse = head === 'Greater' || head === 'GreaterEqual';
  const canonical =
    head === 'Greater' ? 'Less' : head === 'GreaterEqual' ? 'LessEqual' : head;
  const args = [...operands(raw)];
  if (reverse) args.reverse();
  if (
    node.operator !== canonical ||
    node.nops !== args.length ||
    args.some(
      (a, i) =>
        operator(a) === 'Spread' ||
        (!node.isPure &&
          origin(node.ops[i], sites) !== a &&
          machineValue(a) === null)
    )
  )
    throw new UnsupportedProgram(raw, 'Cannot prove comparison chain order.');

  const equality = equalities.has(head);
  const eager = node.ops.some(isCollectionShaped);
  // A list may be threaded before its elements are evaluated. Do
  // not move calls inside it ahead of a scalar comparison.
  if (eager && !node.isPure)
    throw new UnsupportedProgram(raw, 'Cannot prove collection chain order.');
  // Multiple collections can select whole-value equality for the
  // entire chain, which cannot be inferred from each pair separately.
  if (equality && eager)
    throw new UnsupportedProgram(raw, 'Expected a scalar equality chain.');
  let broadcast = eager;
  for (const [i, x] of node.ops.entries()) {
    if (!equality && x.type.matches('boolean'))
      throw new UnsupportedProgram(
        args[i],
        'Expected ordered comparison operands.'
      );
    if (
      x.type.matches('number') ||
      x.type.matches('string') ||
      x.type.matches('boolean')
    )
      continue;
    // A skipped operand must not determine the shape of the result.
    // Both members of the first pair are evaluated unconditionally.
    if (equality || (!eager && i >= 2)) sites.chainScalars.add(args[i]);
    else broadcast = true;
  }
  sites.chains.set(raw, { reverse, broadcast, eager });
}

// Inspect types before erasure. A scalar short circuit would lose the
// shape of an operand that it skips, and can skip effects of a vector If.
function checkOperation(
  node: Expression,
  statement: Node,
  sites: Sites,
  raw = origin(node, sites)
): void {
  if (isDictionary(node)) {
    for (const value of node.values) checkOperation(value, statement, sites);
    return;
  }
  if (!isFunction(node)) return;
  // A held method body can retain a noncanonical comparison. Without
  // checked shapes, only combine masks eagerly for plain value reads.
  // A call here could run an effect that a scalar chain skips.
  if (
    !node.isCanonical &&
    node.nops > 2 &&
    ['Less', 'LessEqual', 'Greater', 'GreaterEqual'].includes(node.operator)
  ) {
    if (
      raw &&
      operator(raw) === node.operator &&
      operands(raw).length === node.nops &&
      operands(raw).every((a) => symbol(a) || machineValue(a) !== null)
    )
      sites.chains.set(raw, {
        reverse:
          node.operator === 'Greater' || node.operator === 'GreaterEqual',
        broadcast: true,
        eager: true,
      });
  }
  if (node.isCanonical) {
    // The canonical form of `a !~= b` is the negation of one comparison,
    // which has the operands of the source occurrence.
    if (
      raw &&
      operator(raw) === 'NotApproxEqual' &&
      isFunction(node, 'Not') &&
      isLibraryOperator(node) &&
      isFunction(node.op1, 'ApproxEqual')
    )
      return checkOperation(node.op1, statement, sites, raw);
    if (raw && operator(raw) === node.operator) sites.checked.set(raw, node);
    else if (
      raw &&
      isRewrittenAs(operator(raw), node.operator) &&
      isLibraryOperator(node) &&
      !sites.rewritten.has(raw)
    )
      sites.rewritten.set(raw, node);
    // A negated equality with pure middle terms canonicalizes to And. With
    // scalar leaves there is no intervening effect or hidden call.
    if (
      raw &&
      ['NotEqual', 'NotApproxEqual'].includes(operator(raw)) &&
      node.operator === 'And' &&
      isLibraryOperator(node)
    ) {
      const args = operands(raw);
      if (
        args.length > 2 &&
        args.every(
          (a) =>
            symbol(a) || machineValue(a) !== null || stringValue(a) !== null
        )
      ) {
        for (const a of args) if (symbol(a)) sites.chainScalars.add(a);
        sites.chains.set(raw, {
          reverse: false,
          broadcast: false,
          eager: false,
        });
      }
    }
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
      if (!node.isPure && !raw) {
        // Canonicalization can synthesize a product inside a quotient.
        // Its order is immaterial only when at most one operand remains
        // after excluding constants and stable scalar computations.
        const evaluations = node.ops.filter((x) => {
          if (isNumber(x)) return false;
          const source = origin(x, sites);
          if (!source) return true;
          if (isSymbol(x)) return !sites.stableReads.has(source);
          return !stableOperand(source, x, sites);
        });
        if (evaluations.length > 1)
          throw new UnsupportedProgram(statement, 'Missing operand origins.');
      }
      if (relation && raw && operands(raw).length > 2) {
        checkChain(raw, node, sites);
      } else if (!node.isPure && raw) {
        const args = operands(raw);
        const ordered = node.ops.map((x) => origin(x, sites));
        if (
          args.length === 2 &&
          ordered.length === 2 &&
          ordered[0] === args[1] &&
          ordered[1] === args[0]
        ) {
          sites.evaluation.set(raw, 'reverse');
        } else {
          const leaves: Node[] = [];
          function flatten(n: Node) {
            // A literal denominator may be absorbed into the product's
            // coefficient. Keep the numerator's original occurrence.
            if (sites.libraryDivide && operator(n) === 'Divide') {
              const [numerator, denominator, ...rest] = operands(n);
              const d = machineValue(denominator);
              if (!rest.length && d !== null && Number.isFinite(d) && d !== 0) {
                if (machineValue(numerator) !== null) return;
                if (
                  node.operator === 'Multiply' &&
                  ordered.includes(numerator)
                ) {
                  leaves.push(numerator);
                  return;
                }
              }
            }
            if (
              operator(n) === node.operator ||
              (node.operator === 'Add' && operator(n) === 'Subtract')
            )
              operands(n).forEach(flatten);
            else leaves.push(n);
          }
          args.forEach(flatten);
          // A literal may lose its origin during boxing. Never drop an
          // unknown computation from either side of the correspondence.
          const original = leaves.filter(
            (n) => !sites.constantReads.has(n) && (operator(n) || symbol(n))
          );
          const stable = new Set<Node>();
          const checked = ordered.filter((n, i) => {
            const x = node.ops[i];
            if (isNumber(x)) return false;
            if (!n || sites.constantReads.has(n)) return !signedConstant(x);
            if (operator(n) && stableOperand(n, x, sites)) stable.add(n);
            return operator(n) || symbol(n);
          });
          // An indirect call cannot rebind a local it does not capture.
          // Move such reads only across expressions without inline writes.
          function noWrites(n: Node): boolean {
            return (
              !['Block', 'Assign', 'AddTo', 'Declare', 'Loop'].includes(
                operator(n)
              ) && operands(n).every(noWrites)
            );
          }
          const movable = noWrites(raw);
          const retain = (n: Node | undefined) =>
            !n ||
            !(
              stable.has(n) ||
              sites.stableReads.has(n) ||
              (movable && sites.frameReads.has(n))
            );
          const sequence = checked.filter(retain);
          const before = original.filter(retain);
          if (
            original.length !== checked.length ||
            original.some((n) => !checked.includes(n)) ||
            before.length !== sequence.length ||
            before.some((n, i) => sequence[i] !== n)
          )
            throw new UnsupportedProgram(
              raw,
              'Cannot prove operand evaluation order.'
            );
          sites.evaluation.set(raw, 'forward');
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
        if (node.operator === 'MatrixPower') {
          // Power can canonicalize to MatrixPower. The source Power still
          // uses broadcasting and loses the exponent's exactness at runtime.
          if (!raw || operator(raw) !== 'MatrixPower')
            throw new UnsupportedProgram(
              statement,
              'Cannot lower matrix powers.'
            );
          break;
        }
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
        } else if (raw && node.isCanonical) recordOrder(raw, node.ops, sites);
        break;
    }
  }
  for (const child of node.ops) checkOperation(child, statement, sites);
}

export function verifyMachinePlan(
  resolution: ProgramTreeSites,
  tree: Node,
  program: Expression,
  order: readonly number[],
  reportDirectErrors = false,
  scalar?: ReturnType<ScalarCatalog['planner']>,
  listProviders = standardListProviders
) {
  // External inputs are snapshotted into immutable slots. Reject even
  // deferred writes before lowering any statement that could emit effects.
  if (resolution.externalWrites.length) {
    const write = resolution.sites.find(
      (s) =>
        (s.role === 'write' || s.role === 'read-write') &&
        resolution.bindings[s.binding].kind === 'external'
    );
    throw new UnsupportedProgram(
      write
        ? {
            sym: resolution.bindings[write.binding].name,
            sourceOffsets: [write.start, write.end],
          }
        : tree,
      'Cannot assign to a program input.'
    );
  }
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
  const fail = (node: Node, reason?: string): never => {
    throw new UnsupportedProgram(node, reason);
  };
  const types = statements.filter((s) =>
    ['DeclareType', 'DeclareSumType'].includes(operator(s))
  );

  const variants = new Map<string, string[]>();
  const layouts = new Map<string, { fields: string[]; kind: string }>();
  for (const t of types) {
    const [name, ...metadata] = operands(t);
    const cases = metadata.filter((c) => operator(c) !== 'Dictionary');
    const variant = operator(t) === 'DeclareSumType';
    const tags = variant
      ? cases.map((c) => stringValue(operands(c)[0]) || fail(c))
      : [symbol(name) || fail(name)];
    if (variant) variants.set(symbol(name) || fail(t), tags);
    for (const tag of tags) {
      const type = program.engine._typeResolver.resolve(tag);
      if (type?.alias && !variant) continue;
      const def = type?.def;
      let fields: string[] = [];
      if (typeof def === 'object' && def.kind === 'tuple')
        fields = def.elements.map((e) => e.name || fail(t));
      else if (
        typeof def === 'object' &&
        (def.kind === 'record' || def.kind === 'object')
      )
        fields = Object.keys(def.elements);
      else if (
        !variant ||
        stringValue(operands(cases[tags.indexOf(tag)])[1]) !== 'nothing'
      )
        fail(t, 'Cannot resolve layout of ' + tag);
      const kind = variant
        ? 'variant'
        : typeof def === 'object'
          ? def.kind
          : fail(t);
      layouts.set(tag, { fields, kind });
    }
  }
  // Each method keeps the original function node. Its captures and
  // argument identities are checked by the same walk as named functions.
  const resolver = program.engine._typeResolver;
  function homogeneousTuple(name: string, site: Node) {
    const type = resolver.resolve(name);
    const def = type?.def;
    if (
      !type ||
      type.alias ||
      type.typeParams?.length !== 1 ||
      !def ||
      typeof def === 'string' ||
      def.kind !== 'tuple' ||
      !def.elements.length ||
      !def.elements.every(
        (e) =>
          typeof e.type === 'object' &&
          e.type.kind === 'variable' &&
          e.type.name === type.typeParams![0].name
      )
    )
      throw new UnsupportedProgram(site);
    return { type, arity: def.elements.length };
  }
  // A checked conditional implementation has a unique receiver head.
  // Its bound is not a second dispatch axis. Reject competing bodies below.
  const methods = new Map<string, Map<string, Node>>();
  for (const statement of statements) {
    if (operator(statement) !== 'DeclareConformance') continue;
    const [target, protocols, ...tail] = operands(statement);
    const members = tail.at(-1)!;
    const rawTarget = stringValue(target) || fail(target);
    const receiver = rawTarget.split('<')[0];
    if (tail.length === 2) {
      const protocol = symbol(operands(protocols)[0]) || fail(statement);
      if (operands(protocols).length !== 1) fail(statement);
      const record =
        lookupRecord(
          program.engine._protocolRegistry,
          protocol,
          program.engine
        ) ?? fail(statement);
      const edge = protocolEdges(record, program.engine).find(
        (e) =>
          typeof e.target === 'object' &&
          (e.target.kind === 'reference' ? e.target.name : e.target.kind) ===
            receiver &&
          e.where
      );
      if (!edge || rawTarget !== receiver + '<' + edge.where?.[0].name + '>')
        throw new UnsupportedProgram(statement);
      if (
        edge.where?.length !== 1 ||
        edge.where[0].bound ||
        edge.where[0].protocols?.length !== 1
      )
        throw new UnsupportedProgram(statement);
      if (receiver !== 'list') homogeneousTuple(receiver, statement);
    } else if (rawTarget !== receiver) fail(statement);
    if (!receiver || tail.length > 2 || operator(members) !== 'Dictionary')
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
    stableReads: new Set(),
    constantReads: new Set(),
    libraryDivide: !resolution.bindings.some(
      (b) => b.name === 'Divide' && b.kind !== 'library'
    ),
    pipeRoutes: new Map(),
    projections: new Set(),
    frameReads: new Set(),
    checked: new Map(),
    rewritten: new Map(),
    scalar: new Set(),
    chains: new Map(),
    chainScalars: new Set(),
    evaluation: new Map(),
    products: new Set(),
    ordered: new Map(),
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
  const parents = new Map<Node, Node>();
  const references = new Map<Node, number>();
  const captures = new Map<Node, Set<number>>();
  const logs: [number, number][] = [];
  const logSites = new Map<Node, number>();
  const uses: [Node, number][] = [];
  const propositions = new Set<number>();
  let symbolic = false;
  let hasReplacement = false;
  const syntax = new Map<Node, Node>();
  const fanout = new Map<Node, [Node, Node][]>();
  const selectors = new Set<Node>();
  const cycles = new Map<Node, Node[]>();
  const rationalQueries: Node[] = [];
  const predicates = new Map<
    Node,
    {
      name: string;
      negate: boolean;
      tag?: string;
      tags?: string[];
      literal?: number;
    }
  >();
  function selectPredicate(site: Node, type: string) {
    if (type === 'real' || type === 'list') {
      predicates.set(site, {
        name: type === 'real' ? 'isReal' : 'isList',
        negate: false,
      });
      return;
    }
    if (variants.has(type)) {
      predicates.set(site, {
        name: 'tag',
        negate: false,
        tags: variants.get(type),
      });
      return;
    }
    predicates.set(
      site,
      layouts.has(type)
        ? { name: 'tag', tag: type, negate: false }
        : predicate(type, site)
    );
  }
  const conformanceTests = new Map<Node, boolean>();
  const getters = new Map<Node, string>();
  const standard = new Map<Node, string>();
  for (const cases of methods.values()) {
    if (['number', 'real', 'integer'].filter((t) => cases.has(t)).length > 1)
      fail(tree, 'Ambiguous numeric receivers.');
    for (const [type, body] of cases) selectPredicate(body, type);
  }
  let distinguishCharacters =
    methods.size > 0 &&
    [...methods.values()].some(
      (cases) => cases.has('string') || cases.has('character')
    );
  let parallel: Node | undefined;
  let seeded = false;
  let hasSolver = false;
  function visit(n: Node, owner: Node) {
    const range =
      typeof n === 'object' && 'sourceOffsets' in n && n.sourceOffsets;
    const head = operator(n);
    if (head === 'ParallelLoop' || head === 'ParallelComprehension')
      parallel = n;
    if (head === 'WithRandomSeed') seeded = true;
    if (head === 'FindRoot' || head === 'FindFit') hasSolver = true;
    const read = resolution.islands?.references.get(n);
    if (read !== undefined) {
      references.set(n, read);
      if (resolution.islands?.definitions.get(read) === n)
        bindings[read].owner = owner;
      else uses.push([owner, read]);
    }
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
      if (read === undefined && site && site.role !== 'reference') {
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
    if (head === 'Conforms' && key(n, head) === head) {
      if (owner !== tree) fail(n);
      conformanceTests.set(n, false);
    }
    if (head === 'Field') {
      const getter = '__get__' + stringValue(operands(n)[1]);
      if (methods.has(getter)) getters.set(n, getter);
    }
    if (head === 'Apply' && operator(operands(n)[0]) === 'Module') {
      const [module, ...args] = operands(n);
      const name = symbol(operands(module)[0]) || fail(module);
      if (
        mathHeads.has(name) &&
        operands(module).length === 1 &&
        !args.some((a) => operator(a) === 'Spread')
      )
        standard.set(n, name);
    }
    if (head === 'ReplaceAll') hasReplacement = true;
    // Keep just the sites that can observe syntax, with their lexical
    // owners. Check direct held calls after collecting all references.
    if (
      ['Hold', 'IsSame', 'Assume', 'ReplaceAll', 'FixedPoint', 'Rule', 'Factor'].includes(head) ||
      (head === 'DefineFunction' && operands(n).length > 2) ||
      (head === 'Declare' && stringValue(operands(n)[1])?.includes('->'))
    )
      syntax.set(n, owner);
    if (head === 'MatchesType') {
      const type = operands(n)[1];
      const name =
        operator(type) === 'TypeFrom' && stringValue(operands(type)[0]);
      if (!name) throw new UnsupportedProgram(n);
      if (name === 'string' || name === 'character')
        distinguishCharacters = true;
      if (name === 'rational') rationalQueries.push(n);
      else selectPredicate(n, name);
    }
    if (head === 'Print' && key(n, head) === head) registerLog(n);
    if (head === 'Function') {
      owner = n;
      captures.set(owner, new Set());
    }
    for (const child of operands(n)) {
      parents.set(child, n);
      visit(child, owner);
    }
    if (['GroupBy', 'MinBy', 'MaxBy'].includes(head) && key(n, head) === head) {
      const callback = operands(n)[1];
      if (
        ['Field', 'At'].includes(operator(callback)) &&
        symbol(operands(callback)[0]) === '_'
      )
        selectors.add(callback);
    }
    // Fuse a bounded prefix of a cycle. An unbounded source has no
    // standalone value and still declines if it escapes the pipe.
    if (head === 'Pipe' && key(n, head) === head) {
      const [input, take] = operands(n);
      if (operator(take) === 'Function') {
        const [body, param] = operands(take);
        if (
          operator(body) === 'Field' &&
          references.has(param) &&
          references.get(operands(body)[0]) === references.get(param)
        )
          sites.projections.add(n);
      }
      if (
        symbol(take) === 'NumberFrom' &&
        key(take, 'NumberFrom') === 'NumberFrom'
      )
        sites.pipeRoutes.set(n, 'scalar');
      if (
        operator(take) === 'By' &&
        key(take, 'By') === 'By' &&
        operands(take).length === 1 &&
        operator(operands(take)[0]) === 'Function' &&
        operands(operands(take)[0]).length === 3
      )
        sites.pipeRoutes.set(n, 'Sort');
      if (operator(take) === 'Dictionary') {
        const entries = operands(take).map((p) => {
          if (operator(p) !== 'KeyValuePair') return fail(p);
          const [k, v] = operands(p);
          // Constructing the stage must be effect free. A dictionary
          // of data instead denotes lookup, which has no lowering here.
          const binding = bindings[references.get(v) ?? -1];
          if (
            operator(v) !== 'Function' &&
            (!symbol(v) ||
              !(binding?.form === 'function' || binding?.kind === 'library'))
          )
            return fail(v);
          return [k, v] as [Node, Node];
        });
        if (!entries.length) fail(take);
        fanout.set(n, entries);
      }
      const is = (x: Node, h: string) => operator(x) === h && key(x, h) === h;
      const stage = (x: Node, h: string) =>
        is(x, h) && operands(x).length === 2 && symbol(operands(x)[0]) === '_';
      if (stage(take, 'Take')) {
        const skip = is(input, 'Pipe') && stage(operands(input)[1], 'Drop');
        const source = skip ? operands(input)[0] : input;
        if (is(source, 'Cycle') && operands(source).length === 1)
          cycles.set(n, [
            operands(source)[0],
            skip ? operands(operands(input)[1])[1] : 0,
            operands(take)[1],
          ]);
      }
    }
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
    // A library name can be passed directly to map or another callback.
    const operation = head || symbol(n);
    if (
      operation &&
      (operation === 'Symbol' || analyzers.has(operation)) &&
      key(n, operation) === operation
    )
      symbolic = true;
    // A join takes a character as one element and splices a string. The type
    // of an operand does not tell them apart: the type of a parameter with no
    // written type comes from the body of its function.
    if (operation === 'Join' && key(n, operation) === operation)
      distinguishCharacters = true;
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
  // Each parallel pass needs an independent child of the active random
  // frame. A seed can reach it dynamically through a call, even when the
  // parallel expression is outside the lexical scope of WithRandomSeed.
  if (parallel && seeded)
    fail(parallel, 'Parallel random frames are unavailable.');
  const needsShapes = hasSolver || hasReplacement;
  const declarations = new Map<number, KernelShape>();
  function collectionAnnotation(annotation: string) {
    // A method's Self or a local type parameter may only resolve inside
    // its declaring scope. Such annotations give no independent evidence.
    try {
      return program.engine.type(annotation).matches(COLLECTION_SHAPE_TYPE);
    } catch {
      return false;
    }
  }
  const erased = new Map<Node, Node>();
  for (const fn of captures.keys()) {
    // A composition of unary/scalar pointwise operations already
    // threads through lists. Exclude effects, reductions and products
    // where two list operands might select matrix multiplication.
    let usesArgument = false;
    function pointwise(x: Node, param: Node): boolean {
      if (!operator(x)) {
        if (machineValue(x) !== null) return true;
        if (
          !references.has(param) ||
          references.get(param) !== references.get(x)
        )
          return false;
        usesArgument = true;
        return true;
      }
      const op = operator(x);
      if (op === 'Block' && operands(x).length === 1)
        return pointwise(operands(x)[0], param);
      return (
        mathHeads.has(op) &&
        key(x, op) === op &&
        op !== 'Multiply' &&
        op !== 'Power' &&
        operands(x).every((child) => pointwise(child, param))
      );
    }
    const [body, ...parameters] = operands(fn);
    for (const param of parameters) {
      if (operator(param) !== 'Typed') continue;
      const [target, type] = operands(param);
      const annotation = stringValue(type);
      if (annotation?.includes('broadcastable')) {
        if (
          parameters.length !== 1 ||
          annotation !== 'broadcastable<real>' ||
          !pointwise(body, target) ||
          !usesArgument
        )
          fail(param, 'Cannot erase this broadcast annotation.');
        erased.set(param, target);
      }
      const index = references.get(target);
      if (index === undefined || bindings[index].form !== 'parameter') continue;
      if (annotation === 'real' || annotation === 'integer')
        bindings[index].storage = 'real';
      else if (annotation) {
        if (annotation === 'list<real>' || annotation === 'list<integer>')
          bindings[index].storage = 'real-list';
        if (needsShapes && collectionAnnotation(annotation))
          declarations.set(index, 'collection');
      }
    }
  }
  for (const [owner, index] of uses) {
    const b = bindings[index];
    if (owner !== b.owner && b.kind !== 'library' && b.kind !== 'unresolved')
      captures.get(owner)?.add(index);
  }
  const captured = new Set([...captures.values()].flatMap((s) => [...s]));
  for (const [read, index] of references) {
    const b = bindings[index];
    if (
      b.kind === 'library' &&
      ['Pi', 'ExponentialE', 'e'].includes(symbol(read) ?? '')
    )
      sites.constantReads.add(read);
    if (
      symbol(read) &&
      b.kind === 'local' &&
      b.form === 'variable' &&
      !captured.has(index)
    )
      sites.frameReads.add(read);
    if (
      symbol(read) &&
      (b.storage === 'real' || b.kind === 'local') &&
      !b.mutable
    )
      sites.stableReads.add(read);
  }
  // Follow result positions through direct calls before erasure. A
  // handled error (for example under IsError) is an ordinary operand.
  const bodies = new Map<number, Node>();
  const groups = new Map<number, Node[]>();
  const parameters = new Map<number, Node[]>();
  for (const statement of statements) {
    if (operator(statement) !== 'DefineFunction') continue;
    const [name, fn] = operands(statement);
    const index = references.get(name);
    if (index !== undefined) {
      const group = groups.get(index) ?? [];
      group.push(fn);
      groups.set(index, group);
      bodies.set(index, operands(fn)[0]);
      parameters.set(index, operands(fn).slice(1));
    }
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
  // Integer base cases precede the general clause in either source order.
  // Require the same literal positions in every base case so they cannot
  // overlap or require further specificity comparisons.
  function literalParameter(p: Node) {
    return (
      operator(p) === 'Typed' &&
      isLiteralParamName(symbol(operands(p)[0]) ?? '')
    );
  }
  function integerClauses(group: Node[]): Node[] {
    const arity = operands(group[0]).length - 1;
    const cases = new Map<string, Node>();
    let positions: string | undefined;
    let fallback: Node | undefined;
    for (const fn of group) {
      const [body, ...params] = operands(fn);
      if (params.length !== arity || mayReturnError(body)) fail(fn);
      const literals: number[] = [];
      const axes: number[] = [];
      for (const [i, p] of params.entries()) {
        const [target, annotation] = operands(p);
        if (operator(p) !== 'Typed' || !symbol(target)) fail(p);
        const type = stringValue(annotation) || fail(p);
        if (literalParameter(p)) {
          const value = Number(type);
          if (!Number.isSafeInteger(value) || String(value) !== type) fail(p);
          predicates.set(p, { name: 'literal', negate: false, literal: value });
          axes.push(i);
          literals.push(value);
        } else {
          if (type !== 'integer') fail(p);
          selectPredicate(p, type);
        }
      }
      if (!axes.length) {
        if (fallback) fail(fn);
        fallback = fn;
      } else {
        positions ??= axes.join();
        if (positions !== axes.join() || cases.has(literals.join())) fail(fn);
        cases.set(literals.join(), fn);
      }
    }
    return [...cases.values(), fallback ?? fail(group[0])];
  }
  // Overload order is irrelevant only for pairwise disjoint signatures.
  // Real and number overlap, and generic arguments must be wildcards.
  const overloads = new Map<Node, Node[]>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    if (group.some((fn) => operands(fn).slice(1).some(literalParameter))) {
      overloads.set(group[0], integerClauses(group));
      continue;
    }
    const seen: string[][] = [];
    for (const fn of group) {
      if (mayReturnError(operands(fn)[0])) fail(fn);
      const signature = operands(fn)
        .slice(1)
        .map((p) => {
          if (operator(p) !== 'Typed' || !symbol(operands(p)[0])) fail(p);
          const raw = stringValue(operands(p)[1]) || fail(p);
          const type = raw.replace(/<any>$/, '');
          const numeric = type === 'real' || type === 'number';
          if (
            numeric
              ? raw !== type
              : !layouts.has(type) ||
                (raw !== type &&
                  resolver.resolve(type)?.typeParams?.length !== 1)
          )
            fail(p);
          selectPredicate(p, type);
          return numeric ? 'number' : type;
        });
      if (
        !signature.length ||
        seen.some(
          (prev) =>
            prev.length !== signature.length ||
            prev.every((t, i) => t === signature[i])
        )
      )
        fail(fn);
      seen.push(signature);
    }
    overloads.set(group[0], group);
  }
  for (const [i, node] of program.ops.entries()) {
    // A top-level write reports an error in its value even though the
    // statement itself returns Nothing. NumberFrom can fail dynamically.
    let value = node;
    if (isFunction(node, 'Declare')) {
      const attrs = node.ops.at(-1);
      if (isDictionary(attrs)) value = attrs.get('value') ?? node;
      const index = references.get(operands(statements[i])[0]);
      if (index !== undefined && !bindings[index].mutable && needsShapes) {
        if (value.type.matches('list')) declarations.set(index, 'list');
        else if (value.type.matches('real')) declarations.set(index, 'real');
        else if (isCollectionShaped(value))
          declarations.set(index, 'collection');
      }
    } else if (isFunction(node, 'Assign')) value = node.op2;
    if (
      !(reportDirectErrors && operator(statements[i]) === 'RuntimeError') &&
      (value.type.type === 'never' ||
        isLibraryOperator(value, 'NumberFrom') ||
        mayReturnError(statements[i]))
    )
      throw new UnsupportedProgram(
        statements[i],
        'Cannot report an unhandled error.'
      );
    checkOperation(node, statements[i], sites);
  }
  const facts = machineFacts(resolution, parents, references);
  const pipes = planPipes(program, {
    facts,
    origin: (x) => origin(x, sites),
    binding: (n) => bindings[references.get(n) ?? -1],
  });
  for (const [n, route] of pipes.routes) {
    const [, stage] = operands(n);
    if (route !== 'whole' || (symbol(stage) === 'N' && key(stage, 'N') === 'N'))
      sites.pipeRoutes.set(n, route);
  }
  for (const n of sites.projections)
    if (!pipes.routes.has(n)) sites.pipeRoutes.set(n, 'project');
  // Function declarations have a fixed checked signature. Resolve the
  // type comparison before erasure. A local's inferred type, by contrast,
  // can depend on the current value of its binding.
  const typeTests = new Map<Node, boolean>();
  for (const [n, c] of sites.checked) {
    if (!isFunction(c, 'Subtype') || !isLibraryOperator(c)) continue;
    const [query, target] = operands(n);
    if (
      !isFunction(c.op1, 'Type') ||
      !isLibraryOperator(c.op1) ||
      stringValue(target) === null ||
      operator(query) !== 'Type'
    )
      continue;
    const name = operands(query)[0];
    if (!symbol(name) || !groups.has(references.get(name) ?? -1)) continue;
    const result = c.evaluate();
    if (isSymbol(result, 'True') || isSymbol(result, 'False'))
      typeTests.set(n, isSymbol(result, 'True'));
  }
  // The shared stencil probes an unknown shape once. Preserve that
  // decision for named functions too, since samples can have effects.
  const derivatives = new Map<Node, 'scalar' | 'vector' | undefined>();
  for (const [n, c] of sites.checked) {
    if (operator(n) !== 'ND' || key(n, 'ND') !== 'ND' || !isFunction(c, 'ND'))
      continue;
    const f = operands(n)[0];
    let result = functionResult(c.op1.type.type);
    if (symbol(f)) {
      const index = references.get(f) ?? fail(n);
      if (groups.get(index)?.length !== 1) fail(n);
      const i = statements.findIndex(
        (s) =>
          operator(s) === 'DefineFunction' &&
          references.get(operands(s)[0]) === index
      );
      const decl = program.ops[i];
      if (!isFunction(decl, 'DefineFunction')) throw new UnsupportedProgram(n);
      result = functionResult(decl.op2.type.type);
    } else if (operator(f) !== 'Function') fail(n);
    if (isPointElementType(result)) fail(n);
    derivatives.set(n, derivativeValueShape(result));
  }
  // Ask the engine once for a settled, homogeneous literal. Testing each
  // field at run time is unsound for mixed generic arguments. Never use
  // the final registry for a test preceding a conformance declaration.
  if (conformanceTests.size) {
    function exact(n: Node): Type {
      if (stringValue(n) !== null) return 'string';
      if (machineValue(n) !== null && Number.isSafeInteger(machineValue(n)))
        return 'integer';
      const { type, arity } = homogeneousTuple(operator(n), n);
      const args = operands(n);
      if (arity !== args.length) fail(n);
      const children = args.map(exact);
      if (
        children.some(
          (t) =>
            t !== children[0] && typeToString(t) !== typeToString(children[0])
        )
      )
        fail(n);
      return applyTypeReference(type, [children[0]]);
    }
    const last = statements
      .map((s) => operator(s))
      .lastIndexOf('DeclareConformance');
    for (const n of conformanceTests.keys()) {
      let root = n;
      while (parents.has(root) && parents.get(root) !== tree)
        root = parents.get(root)!;
      if (statements.indexOf(root) <= last || operands(n).length !== 2) fail(n);
      const [subject, protocol] = operands(n);
      const key =
        resolver.protocolKey?.(stringValue(protocol) || fail(n)) ?? fail(n);
      let literal = subject;
      if (symbol(subject)) {
        const id = references.get(subject) ?? fail(n);
        if (bindings[id].mutable) fail(n);
        const declaration =
          statements.find(
            (s) =>
              operator(s) === 'Declare' && references.get(operands(s)[0]) === id
          ) ?? fail(n);
        literal = initializer(declaration) ?? fail(n);
      }
      conformanceTests.set(
        n,
        resolver.conformsTo?.(exact(literal), key) ?? fail(n)
      );
    }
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
  // A service passed as a value needs a known invocation shape. Follow
  // a direct parameter only when every use is a call of the same arity.
  function callbackArity(node: Node): number | 'dynamic' {
    const parent = parents.get(node);
    if (!parent) return 'dynamic';
    const args = operands(parent);
    const position = args.indexOf(node);
    const op = operator(parent);
    if (op === 'Pipe' && position === 1) return 1;
    if (op === 'KeyValuePair' && position === 1) {
      const dict = parents.get(parent);
      const pipe = dict && parents.get(dict);
      if (pipe && fanout.has(pipe)) return 1;
    }
    if (op === 'Tuple') {
      const pipe = parents.get(parent);
      if (pipe && operator(pipe) === 'Pipe' && operands(pipe)[1] === parent)
        return 1;
    }
    if (typeof key(parent, op) === 'string') {
      if (op === 'By') return 1;
      if (
        position === 1 &&
        args.length === 2 &&
        [
          'All',
          'Any',
          'MinBy',
          'MaxBy',
          'ChunkBy',
          'FlatMap',
          'TakeWhile',
          'DropWhile',
          'CountIf',
          'GroupBy',
          'Filter',
          'Partition',
        ].includes(op)
      )
        return 1;
      if (
        op === 'Map' &&
        position === 0 &&
        !args.some((x) => operator(x) === 'Spread')
      )
        return Math.max(1, args.length - 1);
      return 'dynamic';
    }
    if (args.some((x) => operator(x) === 'Spread')) return 'dynamic';
    const param = parameters.get(references.get(parent)!)?.[position];
    if (!param || !symbol(param)) return 'dynamic';
    const index = references.get(param);
    if (index === undefined || bindings[index].mutable) return 'dynamic';
    const counts = new Set<number>();
    for (const use of facts.matched(index)) {
      if (use === param) continue;
      if (!operator(use) || operands(use).some((x) => operator(x) === 'Spread'))
        return 'dynamic';
      counts.add(operands(use).length);
    }
    return counts.size === 1 ? [...counts][0] : 'dynamic';
  }

  function callArity(node: Node): number | 'dynamic' {
    if (!operator(node)) return callbackArity(node);
    // Every link invokes the same binary service.
    if (sites.chains.has(node)) return 2;
    const args = operands(node);
    return args.some((x) => operator(x) === 'Spread') ? 'dynamic' : args.length;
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
  const kernels = kernelFacts(
    facts,
    bindings,
    key,
    declarations,
    sites.checked
  );
  if (sites.chainScalars.size)
    verifyRanks(kernels, layouts, {
      scalars: sites.chainScalars,
      calls: new Map(),
      message: 'Expected a scalar comparison operand.',
    });
  // The interpreter gives all the parameters of a function their values at
  // once. A factor that has its value before another one, such as a parameter
  // that a callback captures, can move when the product is boxed again.
  function ofOneFunction(factors: readonly Node[]): boolean {
    const [first, ...rest] = factors.map(
      (n) => symbol(n) && bindings[references.get(n) ?? -1]
    );
    return (
      !!first &&
      [first, ...rest].every(
        (b) =>
          b &&
          b.form === 'parameter' &&
          !b.mutable &&
          b.owner === first.owner
      )
    );
  }
  const matrixProducts = new Set<Node>();
  for (const [n, factors] of sites.ordered)
    if (ofOneFunction(factors)) matrixProducts.add(n);
  const calls = planServices([tree, ...parents.keys()], {
    matrixProducts,
    engine: program.engine,
    scalar,
    listProviders,
    evaluation: sites.evaluation,
    checked: sites.checked,
    integerExponent: kernels.integerExpression,
    kernels,
    references,
    derivatives,
    key,
    standard,
    callArity,
  });
  /** The type of the array that a call of `arrayFrom` makes. A call that is
   * an operand of a pipe has no checked type: its second argument names the
   * type of the cells, and the interpreter gives the type `any` to the cells
   * of `arrayFrom(_)`. */
  function arrayType(n: Node): Type | undefined {
    const checked = sites.checked.get(n);
    if (checked) return checked.type.type;
    const [source, type] = operands(n);
    const cells = type ? stringValue(type) : symbol(source) === '_' && 'any';
    return cells ? writtenType(`array<${cells}>`) : undefined;
  }
  function writtenType(text: string): Type | undefined {
    try {
      return program.engine.type(text).type;
    } catch {
      return undefined;
    }
  }
  const inputs = effectInputs({
    facts,
    bindings,
    pipes,
    checked: sites.checked,
    rewritten: sites.rewritten,
    origins: sites.origins,
    layouts,
  });
  const errors = machineErrors(statements, facts, bindings, layouts);
  checkViewEffects({
    statements,
    facts,
    bindings,
    layouts,
    pipes,
    received: inputs.received,
    errors,
    effects: machineEffects({
      facts,
      bindings,
      layouts,
      methods,
      getters,
      received: inputs.received,
      isScalar: inputs.isScalar,
      writtenType,
      seeded,
    }),
  });
  return {
    arrayType,
    listProviders,
    fanout,
    pipes,
    typeTests,
    selectors,
    cycles,
    kernels,
    analytic: planDerivatives(kernels, layouts),
    formulas: planFormulas(
      statements,
      kernels,
      layouts,
      program.engine,
      rewritePlan(
        syntax,
        statements.at(-1)!,
        kernels,
        sites.scalar,
        program.engine
      )
    ),
    layouts,
    erased,
    predicates,
    distinguishCharacters,
    logSites,
    propositions,
    symbolic: symbolic || propositions.size > 0,
    rationals,
    facts,
    errors,
    rationalTests: planRationalTests(
      rationalQueries,
      sites.checked,
      facts,
      groups
    ),
    statements,
    sourceStatements: raw,
    methods,
    derivatives,
    conformanceTests,
    getters,
    standard,
    overloads,
    sites,
    key,
    references,
    bindings,
    captures,
    logs,
    calls,
    tolerance: program.engine.tolerance,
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
