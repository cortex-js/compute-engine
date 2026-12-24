import type { PointLayouts } from './machine-point.js';
import type { symbolicRules } from './machine-symbolic-rules.js';
import type { Expression } from '../compute-engine.js';
import {
  symbolicService,
  type SymbolicService,
} from '../compute-engine/library/machine-alternatives.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
  stringValue,
} from '../math-json/utils.js';
import { initializer } from './machine-facts.js';
import { type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// Follow free coordinates through lexical bindings and direct calls.
// A call reached through a formal can also have numerical callers. Its
// arithmetic sites therefore keep their ordinary numerical implementation.
export function symbolicPlan(
  facts: KernelFacts,
  engine: Expression['engine'],
  prepared: ReadonlySet<Node>,
  replacements: ReadonlyMap<Node, Node[]>,
  signatures: ReadonlyMap<Node, number[]>,
  live: ReturnType<typeof symbolicRules>,
  layouts: PointLayouts
) {
  const { id, op, parents, bindings, immutable, references } = facts;
  function service(node: Node) {
    if (!operator(node) || !facts.library(node)) return;
    const binding = engine.lookupDefinition(operator(node));
    if (binding && 'operator' in binding && binding.operator)
      return symbolicService(binding.operator);
  }
  function literal(n: Node) {
    if (op(n) === 'Negate' && operands(n).length === 1) {
      const value = machineValue(operands(n)[0]);
      return value === null ? null : -value;
    }
    return machineValue(n);
  }
  function constantPoint(n: Node): boolean {
    if (literal(n) !== null) return true;
    if (symbol(n) === 'i' && bindings[id(n)]?.kind === 'library') return true;
    return (
      ['Multiply', 'Divide', 'Power'].includes(op(n) as string) &&
      operands(n).length === 2 &&
      operands(n).every(constantPoint)
    );
  }
  const coordinates = new Map<number, string>();
  const equations = new Map<
    Node,
    { input: Node; variable: number; rhs: Node }
  >();
  const residual = new Set<Node>();
  let structural = live.calls.size > 0;
  for (const node of references.keys()) {
    const args = operands(node);
    const mode = service(node);
    if (mode === 'equation' && args.length === 2 && op(args[0]) === 'Equal') {
      const [lhs, rhs] = operands(args[0]);
      const variable = id(args[1]);
      if (
        operands(args[0]).length === 2 &&
        op(lhs) === 'Evaluate' &&
        operands(lhs).length === 1 &&
        literal(rhs) !== null &&
        symbol(args[1]) &&
        bindings[variable]?.kind === 'unresolved'
      ) {
        equations.set(node, { input: operands(lhs)[0], variable, rhs });
      }
    }
    if (
      mode ||
      ['Head', 'Tail', 'Same'].includes(operator(node)) ||
      (parents.has(node) && operator(parents.get(node)!) === 'Match')
    )
      structural = true;
    if (
      mode !== 'construct' &&
      mode !== 'coefficients' &&
      !(typeof mode === 'object' && mode.coordinate)
    )
      continue;
    const last = args.at(-1);
    if (!last || !symbol(last)) continue;
    const index = id(last);
    if (bindings[index]?.kind === 'unresolved')
      coordinates.set(index, bindings[index].name);
    // A coordinate written in the operand itself can be local to this
    // binder. Never reclassify a parameter or local from outside the call.
    if (
      mode !== 'construct' &&
      bindings[index]?.kind === 'local' &&
      facts.matched(index).every((x) => {
        let p: Node | undefined = x;
        while (p && p !== node) p = parents.get(p);
        return p === node;
      })
    )
      coordinates.set(index, bindings[index].name);
  }
  // A polynomial binder names the same indeterminate in its result
  // as the corresponding free name in a later library call.
  const representatives = new Map<string, number>();
  for (const [i, binding] of bindings.entries())
    if (binding.kind === 'unresolved') representatives.set(binding.name, i);
  for (const [i, name] of coordinates)
    if (!representatives.has(name)) representatives.set(name, i);
  function coordinate(i: number) {
    return representatives.get(bindings[i]?.name) ?? i;
  }
  // Explore each rule variable independently. A numerical slice has
  // first choice unless a use needs a materialized expression.
  const candidates = new Set(coordinates.keys());
  for (const ids of signatures.values()) for (const i of ids) candidates.add(i);
  if (structural)
    for (const [i, binding] of bindings.entries())
      if (binding.kind === 'unresolved') candidates.add(i);
  if (!candidates.size) return;
  const substitutions = new Map<Node, { args: Node[]; order: number[] }>();
  const services = new Map<string, SymbolicService>();
  const sites = new Set<Node>();
  const patterns = new Set<Node>();
  const nativeStores = new Set<Node>();
  const inputs = new Set<Node>();
  const lists = new Set<Node>();
  const scalars = new Set<Node>();
  const reject = (x: Node): never => {
    throw new UnsupportedProgram(x, 'Cannot prove a closed symbolic use.');
  };

  // A dependency can widen from scalar to vector, or lose evidence
  // that a coefficient consumer will see a polynomial.
  function trace(variable: number) {
    // Keep a path to the symbolic cell. A read of a sibling field
    // carries no dependency, even when the record is itself in a list.
    type Flow = {
      vector: boolean;
      general: boolean;
      member?: { tag: string; key: string | number; value: Flow };
    };
    function wrap(value: Flow, tag: string, key: string | number): Flow {
      return {
        vector: tag === 'List',
        general: value.general,
        member: { tag, key, value },
      };
    }
    function item(flow: Flow): Flow {
      return flow.member?.value ?? { vector: false, general: flow.general };
    }
    function collection(flow: Flow): Flow {
      return flow.member || flow.vector
        ? wrap(flow, 'List', 0)
        : { vector: true, general: flow.general };
    }
    type Frame = {
      mapped?: number;
      call?: Node;
      parent?: Frame;
      seen: Map<Node, Set<string>>;
    };
    let frame: Frame = { seen: new Map() };
    const pending: [Node, Flow, Frame][] = [];
    const vectors = new Set<Node>();
    const leaves = new Set<Node>();
    let budget = 20000;
    function follow(node: Node, flow: Flow, context = frame) {
      pending.push([node, flow, context]);
    }
    const patterns = new Set<Node>();
    const nativeStores = new Set<Node>();
    const operations = new Set<Node>();
    const rules = new Set<Node>();
    const variables = new Set<Node>();
    let needed = coordinates.has(variable);
    let transform = false;
    let observed = false;
    function reads(name: Node, flow: Flow) {
      if (operator(name) === 'Typed') name = operands(name)[0];
      if (operator(name) === 'Tuple' && flow.member?.tag === 'Tuple') {
        const field =
          operands(name)[Number(flow.member.key) - 1] ?? reject(name);
        reads(field, flow.member.value);
        return;
      }
      if (!symbol(name)) reject(name);
      if (!immutable(name)) {
        if (bindings[id(name)]?.kind !== 'local') reject(name);
        for (const use of facts.completeUses(name) ?? reject(name)) {
          const parent = parents.get(use) ?? reject(use);
          if (operator(parent) === 'Tuple' && parents.has(parent)) {
            const write = parents.get(parent)!;
            if (operator(write) === 'Assign' && operands(write)[0] === parent)
              continue;
          }
          if (
            operator(parent) === 'Declare' ||
            (operator(parent) === 'Assign' && operands(parent)[0] === use)
          )
            continue;
          follow(use, flow);
        }
        return;
      }
      const uses = facts.completeUses(name) ?? reject(name);
      if (!uses.length || uses.some((x) => !symbol(x))) reject(name);
      for (const use of uses) follow(use, flow);
    }
    for (const x of facts.matched(variable)) {
      const parent = parents.get(x);
      if (parent && op(parent) === 'Rule' && operands(parent)[0] === x) {
        if (live.consumers.has(parent)) {
          variables.add(x);
          needed = true;
        }
        continue;
      }
      if (parent && equations.has(parent) && operands(parent)[1] === x)
        continue;
      let p: Node | undefined = x;
      while (p && !prepared.has(p)) p = parents.get(p);
      if (p) continue;
      if (!symbol(x) || bindings[variable].name === 'i') reject(x);
      variables.add(x);
      follow(x, { vector: false, general: false });
    }
    while (pending.length) {
      const [x, next, context] = pending.pop()!;
      if (--budget < 0) reject(x);
      frame = context;
      const flow = next;
      const { vector, general, member } = flow;
      const prior = frame.seen.get(x) ?? new Set<string>();
      const path = member
        ? JSON.stringify(flow)
        : String(+vector + 2 * +general);
      if (prior.has(path)) continue;
      // A loop can keep nesting a value. Stop when the dependency
      // path keeps growing instead of converging on a storage shape.
      if (path.length > 2048) reject(x);
      prior.add(path);
      frame.seen.set(x, prior);
      if (!vector) leaves.add(x);
      if (op(x) === 'List' && !member) vectors.add(x);
      const p = parents.get(x) ?? reject(x);
      if (
        operator(p) === 'KeyValuePair' &&
        symbol(operands(p)[0]) === 'value'
      ) {
        const dict = parents.get(p) ?? reject(p);
        const decl = parents.get(dict) ?? reject(dict);
        if (operator(decl) === 'Declare' && initializer(decl) === x) {
          reads(operands(decl)[0], flow);
          continue;
        }
      }
      const head = op(p);
      const args = operands(p);
      const layout = layouts.get(operator(p));
      if (layout && typeof head !== 'number') {
        if (
          args.length !== layout.fields.length ||
          args.some((a) => ['NamedArgument', 'Spread'].includes(operator(a)))
        )
          reject(p);
        needed = true;
        follow(p, wrap(flow, operator(p), layout.fields[args.indexOf(x)]));
        continue;
      }
      if (typeof head === 'number') {
        const def = facts.definition(head) ?? reject(p);
        const fn = operands(def)[1];
        if (
          operator(def) !== 'DefineFunction' ||
          !immutable(p) ||
          operator(fn) !== 'Function' ||
          operands(fn).length !== args.length + 1 ||
          args.some((v) => ['Spread', 'NamedArgument'].includes(operator(v)))
        )
          reject(p);
        // Return an argument dependency only to the call that supplied
        // it. Captures, in contrast, reach every call of the function.
        for (let f: Frame | undefined = frame; f; f = f.parent)
          if (f.call === p) reject(p);
        frame = { call: p, parent: frame, seen: new Map() };
        reads(operands(fn)[args.indexOf(x) + 1], flow);
        continue;
      }
      const mode = service(p);
      if (mode) {
        if (member && mode !== 'linear') reject(p);
        // Expand and Simplify can disappear into a closed IR kernel.
        // Keep them live when a structural observation also needs them.
        transform = true;
        if (head !== 'Expand' && head !== 'Simplify') needed = true;
        if (mode === 'coefficients') {
          if (vector || general)
            throw new UnsupportedProgram(p, 'Expected a scalar polynomial.');
          if (
            args.length !== 2 ||
            coordinate(id(args[1])) !== coordinate(variable)
          )
            throw new UnsupportedProgram(
              p,
              'Expected the same polynomial coordinate.'
            );
          operations.add(p);
          continue;
        }
        if (mode === 'equation') reject(p);
        if (mode === 'linear') {
          if (args.length !== 2 || !vector) reject(p);
          operations.add(p);
          follow(p, { vector: true, general: true });
          continue;
        }
        if (typeof mode === 'object') {
          if (
            args.length !== mode.arity &&
            !(mode.orderOptions && args.length === mode.arity + 1)
          )
            reject(p);
          operations.add(p);
          if (
            mode.result === 'number' ||
            (mode.eliminatesCoordinate &&
              mode.coordinate &&
              coordinate(id(args[mode.coordinate])) === coordinate(variable))
          )
            continue;
          follow(p, {
            vector:
              mode.result === 'list' ||
              (!!mode.threadable &&
                (vector ||
                  args.some(
                    (a) =>
                      facts.collection(a) ||
                      op(a) === 'List' ||
                      op(a) === 'Range'
                  ))),
            general: mode.result === 'general',
          });
          continue;
        }
        if (mode === 'construct') {
          if (args.length !== 2 || args[1] !== x || id(x) !== variable)
            reject(p);
        } else if (args.length !== 1) reject(p);
        operations.add(p);
        follow(p, flow);
        continue;
      }
      let nonPolynomial = false;
      switch (head) {
        case 'Rule': {
          const uses = live.consumers.get(p) ?? reject(p);
          needed = true;
          for (const use of uses) {
            residual.add(use);
            follow(use, flow);
          }
          continue;
        }
        case 'Evaluate': {
          const call = parents.get(p) ?? reject(p);
          if (member && !vector) reject(p);
          const solver = parents.get(call);
          const eq = solver && equations.get(solver);
          if (solver && eq) {
            if (eq.input !== x || eq.variable !== variable || vector || member)
              reject(solver);
            needed = true;
            operations.add(solver);
            continue;
          }
          if (live.consumers.has(call)) {
            needed = true;
            continue;
          }
          const pairs = live.calls.get(call);
          if (pairs) {
            needed = true;
            const matches = (pair: Node) =>
              live.key(pair, frame.call) === coordinate(variable);
            if (
              !(live.alternatives.has(call)
                ? pairs.every(matches)
                : pairs.some(matches))
            ) {
              residual.add(call);
              follow(call, flow);
            }
            continue;
          }
          const contract = service(call);
          if (
            typeof contract === 'object' &&
            contract.coordinate &&
            contract.result === 'number' &&
            operands(call)[contract.coordinate] === p
          ) {
            operations.add(call);
            needed = true;
            continue;
          }
          const pair = replacements.get(call) ?? reject(p);
          const order = signatures.get(call);
          if (pair[0] !== x || !order?.includes(coordinate(variable)))
            throw new UnsupportedProgram(
              call,
              'Expected a rule for each symbolic variable.'
            );
          for (const point of pair.slice(1))
            if (
              !constantPoint(point) &&
              (!facts.passiveRule(point) || facts.shape(point) !== 'real')
            )
              reject(point);
          rules.add(call);
          continue;
        }
        case 'ReplaceAt': {
          // An assignment lowers to Assign(name, ReplaceAt(name, key,
          // rhs)). Only a declared numeric dictionary can discharge
          // a symbolic computation here. Check the value before storing.
          const write = parents.get(p) ?? reject(p);
          const target = operands(write)[0];
          const decl = facts.definition(id(target)) ?? reject(p);
          const annotation = stringValue(operands(decl)[1]);
          const type =
            annotation && engine._typeResolver.resolve(annotation)?.def;
          if (
            operator(write) !== 'Assign' ||
            args.length !== 3 ||
            symbol(args[0]) !== symbol(target) ||
            args[2] !== x ||
            !type ||
            typeof type !== 'object' ||
            type.kind !== 'dictionary' ||
            type.values !== 'number' ||
            !operations.has(x)
          )
            reject(p);
          nativeStores.add(x);
          continue;
        }
        case 'Typed':
          if (x !== args[0]) reject(p);
          follow(p, flow);
          continue;
        case 'KeyValuePair': {
          const dict = parents.get(p) ?? reject(p);
          const key = stringValue(args[0]);
          if (!key || x !== args[1] || op(dict) !== 'Dictionary') reject(p);
          needed = true;
          follow(dict, wrap(flow, 'Dictionary', key!));
          continue;
        }
        case 'Field':
          if (!member || args[0] !== x || args.length !== 2) reject(p);
          if (member!.key === stringValue(args[1])) follow(p, member!.value);
          continue;
        case 'Tuple':
          needed = true;
          if (args.some((a) => operator(a) === 'Spread')) reject(p);
          follow(p, wrap(flow, 'Tuple', args.indexOf(x) + 1));
          continue;
        case 'MatchesType':
          if (!member || args[0] !== x) reject(p);
          continue;
        case 'Flatten':
          if (
            args[0] !== x ||
            args.length !== 2 ||
            literal(args[1]) !== 1 ||
            !vector ||
            !item(flow).vector
          )
            reject(p);
          follow(p, item(flow));
          continue;
        case 'Pipe': {
          const stage = args[1];
          if (
            args[0] !== x ||
            !vector ||
            op(stage) !== 'Filter' ||
            operands(stage).length !== 1
          )
            reject(p);
          const fn = operands(stage)[0];
          if (operator(fn) !== 'Function' || operands(fn).length !== 2)
            reject(p);
          reads(operands(fn)[1], item(flow));
          follow(p, flow);
          continue;
        }
        case 'Assign':
          if (x !== args[1]) reject(p);
          reads(args[0], flow);
          continue;
        case 'Spread':
          if (
            !vector ||
            !['Apply', 'List'].includes(operator(parents.get(p) ?? reject(p)))
          )
            reject(p);
          follow(p, item(flow));
          continue;
        case 'Head':
        case 'Tail':
          // Core observes a call as written and a name by value.
          if (args.length !== 1 || !symbol(x) || vector || member) reject(p);
          operations.add(p);
          needed = true;
          if (head === 'Tail') {
            const list = parents.get(p) ?? reject(p);
            if (op(list) !== 'List' || operands(list).length !== 1) reject(p);
            leaves.add(p);
            follow(list, { vector: true, general });
          } else follow(p, { vector: false, general: true });
          continue;
        case 'Same':
          if (args.length !== 2) reject(p);
          operations.add(p);
          needed = true;
          continue;
        case 'Apply':
          if (op(args[0]) !== 'Head') reject(p);
          operations.add(p);
          follow(p, { vector: false, general: true });
          continue;
        case 'First':
        case 'Last':
        case 'Rest':
          if (args.length !== 1 || !vector) reject(p);
          follow(p, head === 'Rest' ? flow : item(flow));
          continue;
        case 'MatchCase':
          if (args.at(-1) !== x) reject(p);
          follow(parents.get(p) ?? reject(p), flow);
          continue;
        case 'Match':
          if (x !== args[0] || vector) reject(p);
          needed = true;
          for (const arm of args.slice(1)) {
            const [pattern] = operands(arm);
            if (member) {
              if (symbol(pattern) === '_') continue;
              const variants =
                operator(pattern) === 'Alternatives'
                  ? operands(pattern)
                  : [pattern];
              for (const variant of variants) {
                const fields =
                  layouts.get(operator(variant))?.fields ?? reject(variant);
                if (operator(variant) !== member.tag) continue;
                const part =
                  operands(variant)[fields.indexOf(String(member.key))] ??
                  reject(variant);
                if (symbol(part) === '_') continue;
                if (!symbol(part)?.startsWith('_') || id(part) < 0)
                  reject(part);
                for (const use of facts.matched(id(part)))
                  if (use !== part) follow(use, member.value);
              }
              continue;
            }
            if (symbol(pattern) === '_') continue;
            if (
              operands(arm).length !== 2 ||
              !['Add', 'Multiply', 'Power', 'Sin', 'Cos', 'Divide'].includes(
                operator(pattern)
              )
            )
              reject(pattern);
            patterns.add(pattern);
            for (const part of operands(pattern)) {
              if (!symbol(part)?.startsWith('_')) reject(part);
              if (symbol(part)!.replace(/^_+/, '') === '') continue;
              if (id(part) < 0) reject(part);
              for (const use of facts.matched(id(part)))
                if (use !== part) follow(use, flow);
            }
          }
          continue;
        case 'Element':
          if (
            ![2, 3].includes(args.length) ||
            args[1] !== x ||
            !vector ||
            !['Loop', 'Comprehension'].includes(
              operator(parents.get(p) ?? reject(p))
            )
          )
            reject(p);
          reads(args[0], item(flow));
          continue;
        case 'Length':
          if (!vector || args.length !== 1) reject(p);
          continue;
        case 'At': {
          if (args[0] !== x || args.length !== 2) reject(p);
          if (member && !vector) {
            const key =
              member.tag === 'Tuple' ? literal(args[1]) : stringValue(args[1]);
            if (
              key === null ||
              key === undefined ||
              (typeof key === 'number' &&
                (!Number.isSafeInteger(key) || key <= 0))
            )
              reject(p);
            if (member.key === key) follow(p, member.value);
            continue;
          }
          const index = args[1];
          if (
            !vector ||
            (!Number.isSafeInteger(literal(index)) &&
              bindings[id(index)]?.form !== 'loop' &&
              !(
                op(index) === 'Add' &&
                bindings[id(operands(index)[0])]?.form === 'loop' &&
                literal(operands(index)[1]) !== null
              ))
          )
            reject(p);
          follow(p, item(flow));
          continue;
        }
        case 'Sin':
        case 'Cos':
        case 'Exp':
        case 'Erf':
        case 'Negate':
        case 'Sum':
        case 'Product':
          if (args.length !== 1) reject(p);
          break;
        case 'Power':
        case 'Divide': {
          if (args.length !== 2) reject(p);
          const n = literal(args[1]);
          const reciprocal = head === 'Power' && n !== null && n < 0;
          if (reciprocal || (head === 'Divide' && args[1] === x)) {
            nonPolynomial = true;
            // A direct coordinate divisor stays with the scalar domain
            // proof. A compound denominator needs Core evaluation.
            if (reciprocal || id(x) !== variable) needed = true;
            if (id(x) === variable)
              for (const [call, order] of signatures) {
                const i = order.indexOf(variable);
                if (i < 0) continue;
                const point = literal(replacements.get(call)![i + 1]);
                if (point === 0) reject(p);
                if (point !== null && point < 0) needed = true;
              }
            if (!reciprocal) break;
          }
          if (args[0] !== x) reject(p);
          if (head === 'Power' && n === null) {
            // A vector of nonnegative powers can have a dynamic length.
            // Check its actual upper bound in the provider before expansion.
            if (
              vector ||
              op(args[1]) === 'At' ||
              bindings[id(args[1])]?.form === 'loop'
            )
              break;
            if (op(args[1]) !== 'Range') reject(p);
            const range = operands(args[1]);
            if (
              range.length !== 3 ||
              machineValue(range[0]) !== 0 ||
              machineValue(range[2]) !== 1
            )
              reject(p);
          }
          if (
            n !== null &&
            (head === 'Divide'
              ? n === 0
              : !Number.isSafeInteger(n) || Math.abs(n) > 64)
          )
            reject(p);
          break;
        }
        case 'Add':
        case 'Subtract':
        case 'Multiply':
          if (args.length !== 2) reject(p);
          break;
        case 'Equal': {
          observed = true;
          const consumer = parents.get(p);
          if (args.length !== 2 || !consumer || op(consumer) !== 'IsTrue')
            reject(p);
          continue;
        }
        case 'Print':
          observed = true;
          continue;
        case 'List':
          follow(p, collection(flow));
          continue;
        case 'Map': {
          // The source feeds the lexical parameter. Only a symbolic result
          // of the callback makes the mapped list symbolic.
          const fn = args[0];
          if (
            symbol(fn) &&
            args.length === 2 &&
            args[1] === x &&
            vector &&
            immutable(fn)
          ) {
            const def = facts.definition(id(fn)) ?? reject(p);
            const literal = operands(def)[1];
            if (
              operator(def) !== 'DefineFunction' ||
              operands(literal).length !== 2
            )
              reject(p);
            frame = { mapped: id(fn), call: p, parent: frame, seen: new Map() };
            needed = true;
            reads(operands(literal)[1], item(flow));
            continue;
          }
          if (
            !vector ||
            args.length !== 2 ||
            args[1] !== x ||
            operator(fn) !== 'Function' ||
            operands(fn).length !== 2
          )
            reject(p);
          needed = true;
          reads(operands(fn)[1], item(flow));
          continue;
        }
        case 'Comprehension':
          if (args[0] !== x) reject(p);
          follow(p, collection(flow));
          continue;
        case 'Block':
          if (args.at(-1) !== x) reject(p);
          // A single returned expression can stay in a numerical kernel.
          if (args.length > 1) needed = true;
          follow(p, flow);
          continue;
        case 'Function': {
          if (args[0] !== x) reject(p);
          const def = parents.get(p) ?? reject(p);
          if (
            op(def) === 'Map' &&
            operands(def)[0] === p &&
            operands(def).length === 2 &&
            args.length === 2
          ) {
            needed = true;
            follow(def, collection(flow));
            continue;
          }
          if (
            op(def) === 'Reduce' &&
            operands(def)[1] === p &&
            operands(def).length === 3 &&
            args.length === 3
          ) {
            reads(args[1], flow);
            follow(def, flow);
            continue;
          }
          if (operator(def) !== 'DefineFunction') reject(p);
          const target = operands(def)[0];
          if (frame.mapped === id(target)) {
            follow(frame.call!, collection(flow), frame.parent);
            continue;
          }
          const uses = facts.completeUses(target) ?? reject(p);
          if (
            !immutable(target) ||
            facts.definition(id(target)) !== def ||
            uses.some(
              (v) =>
                op(v) !== id(target) &&
                (!parents.has(v) || op(parents.get(v)!) !== 'Map')
            )
          )
            reject(p);
          if (frame.call !== undefined && id(frame.call) === id(target))
            follow(frame.call, flow, frame.parent);
          else
            for (const use of uses) {
              if (op(use) === id(target)) follow(use, flow);
              else if (operands(parents.get(use)!)[0] === use && !vector)
                follow(parents.get(use)!, collection(flow));
              else reject(use);
            }
          continue;
        }
        default:
          reject(p);
      }
      if (!facts.library(p) || member) reject(p);
      operations.add(p);
      const reduced = head === 'Sum' || head === 'Product';
      const broadcast = args.some(
        (arg) =>
          facts.collection(arg) || op(arg) === 'Range' || op(arg) === 'List'
      );
      follow(p, {
        vector: !reduced && (vector || broadcast),
        general:
          general ||
          nonPolynomial ||
          ['Sin', 'Cos', 'Exp', 'Erf'].includes(head),
      });
    }

    // A periodic solution family cannot cross the numeric root boundary.
    // Conservatively keep a coordinate with transcendental uses out of it.
    if (
      [...operations].some((n) => equations.has(n)) &&
      [...operations].some((n) =>
        ['Sin', 'Cos', 'Erf', 'Exp', 'Apply'].includes(operator(n))
      )
    )
      reject([...operations].find((n) => equations.has(n))!);
    return {
      vectors,
      leaves,
      operations,
      rules,
      variables,
      patterns,
      nativeStores,
      needed: needed || (transform && observed),
    };
  }

  const traces = new Map<number, ReturnType<typeof trace>>();
  for (const variable of candidates) {
    try {
      const path = trace(variable);
      traces.set(variable, path);
      if (path.needed) coordinates.set(variable, bindings[variable].name);
    } catch (error) {
      if (coordinates.has(variable) || !(error instanceof UnsupportedProgram))
        throw error;
      // The IR has its own proofs for binders, identities and tables.
    }
  }
  if (!coordinates.size) {
    if (live.calls.size) reject(live.calls.keys().next().value!);
    return;
  }
  // Iteration visits newly added dependencies too. A rule is one
  // operation, even when its variables arrive along separate paths.
  for (const variable of coordinates.keys()) {
    const path = traces.get(variable)!;
    for (const call of path.rules) {
      const order = signatures.get(call)!;
      for (const i of order) {
        if (!traces.has(i)) reject(call);
        coordinates.set(i, bindings[i].name);
      }
      substitutions.set(call, { args: replacements.get(call)!, order });
    }
    for (const node of path.nativeStores) nativeStores.add(node);
    for (const node of path.patterns) patterns.add(node);
    for (const node of path.variables) inputs.add(node);
    for (const node of path.operations) {
      sites.add(node);
      const mode = service(node);
      if (mode) services.set(operator(node), mode);
    }
    for (const node of path.vectors) lists.add(node);
    for (const node of path.leaves) scalars.add(node);
  }
  // Check siblings after every path has reached the list. A string or
  // an unrelated formula cannot enter a numerical substitution.
  for (const list of lists)
    for (const item of operands(list))
      if (
        machineValue(item) === null &&
        !scalars.has(item) &&
        !(
          op(item) === 'Spread' &&
          op(operands(item)[0]) === 'Repeat' &&
          literal(operands(operands(item)[0])[0]) !== null
        ) &&
        facts.shape(item) !== 'real'
      )
        reject(item);

  // Reject oversized literal products and powers before program entry.
  // A reduction over runtime data also checks the accumulated degree.
  const bounds = new Map<Node, number>();
  function degree(x: Node): number {
    if (inputs.has(x)) return 1;
    if (!sites.has(x)) return 0;
    if (bounds.has(x)) return bounds.get(x)!;
    const [a, b] = operands(x);
    const left = degree(a);
    const right = b === undefined ? 0 : degree(b);
    const head = op(x);
    const bound =
      head === 'Power'
        ? left * Math.abs(literal(b) ?? 0)
        : head === 'Multiply'
          ? left + right
          : typeof head === 'string' && services.get(head) === 'coefficients'
            ? 0
            : Math.max(left, right);
    if (bound > 128) reject(x);
    bounds.set(x, bound);
    return bound;
  }
  sites.forEach(degree);
  // CoefficientList inspects its operand before evaluation. In particular
  // x - x has two zero coefficients here, but one after assignment.
  const held = new Set<Node>();
  function hold(x: Node) {
    if (
      !sites.has(x) ||
      !['Add', 'Subtract', 'Multiply', 'Power', 'Negate', 'Divide'].includes(
        op(x) as string
      )
    )
      return;
    held.add(x);
    operands(x).forEach(hold);
  }
  for (const site of sites)
    if (services.get(operator(site)) === 'coefficients')
      hold(operands(site)[0]);
  return {
    coordinates: new Map(
      [...coordinates].map(([i, name]) => [coordinate(i), name])
    ),
    services,
    substitutions,
    patterns,
    equations: new Set([...equations.keys()].filter((node) => sites.has(node))),
    firstInput: inputs.values().next().value!,
    // Only these sites emit a call. Lists, aliases and functions keep
    // their ordinary lexical representation.
    operation(node: Node) {
      if (inputs.has(node))
        return { id: coordinate(id(node)), kind: 'variable' } as const;
      const eq = equations.get(node);
      if (eq && sites.has(node)) return { kind: 'equation', ...eq } as const;
      if (live.calls.has(node))
        return { kind: 'replace', closed: !residual.has(node) } as const;
      if (live.consumers.has(node))
        return { kind: 'rule', quoted: live.quoted.has(node) } as const;
      const rule = substitutions.get(node);
      if (rule) return { ...rule, kind: 'substitute' } as const;
      if (
        sites.has(node) &&
        ['Apply', 'Same', 'Head', 'Tail'].includes(operator(node))
      )
        return { kind: 'structure' } as const;
      if (sites.has(node))
        return {
          kind: 'apply',
          held: held.has(node),
          number: nativeStores.has(node),
          numeric:
            !services.has(operator(node)) ||
            services.get(operator(node)) === 'linear',
        } as const;
      return;
    },
  };
}
