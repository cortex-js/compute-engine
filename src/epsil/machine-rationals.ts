import type { Expression } from '../compute-engine.js';
import {
  isFunction,
  isNumber,
} from '../compute-engine/boxed-expression/type-guards.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import type { EpsilProgramSites } from './program-sites.js';
import { UnsupportedProgram } from './machine-patterns.js';

// A double cannot distinguish 27/10 from 2.7. Only a closed computation
// over integer literals licenses a finiteness test. This is a provenance
// proof for the value being tested, not an evaluation of the program.
export function planRationalTests(
  tests: Node[],
  checked: Map<Node, Expression>,
  parents: Map<Node, Node>,
  refs: Map<Node, number>,
  resolution: EpsilProgramSites,
  groups: Map<number, Node[]>
) {
  const result = new Map<Node, boolean | 'finite'>();
  if (!tests.length) return result;
  const id = (n: Node) => refs.get(n) ?? -1;
  const shadowed = new Set(
    resolution.bindings.filter((b) => b.kind !== 'library').map((b) => b.name)
  );
  function library(n: Node) {
    const index = id(n);
    return index >= 0
      ? resolution.bindings[index].kind === 'library'
      : !shadowed.has(operator(n));
  }
  function owner(n: Node) {
    let scope = parents.get(n);
    while (scope && operator(scope) !== 'Function') scope = parents.get(scope);
    return scope;
  }
  const init = new Map<number, { value: Node; field?: number }>();
  const writes = new Map<number, Node[]>();
  const counts = new Map<number, number>();
  for (const site of resolution.sites)
    if (site.role === 'write' || site.role === 'read-write')
      counts.set(site.binding, (counts.get(site.binding) ?? 0) + 1);
  for (const n of parents.keys()) {
    const args = operands(n);
    const target = args[0];
    if (operator(n) === 'Declare') {
      const pair = operands(args.at(-1)!).find(
        (p) => symbol(operands(p)[0]) === 'value'
      );
      if (!pair) continue;
      const value = operands(pair)[1];
      if (operator(target) === 'Tuple')
        operands(target).forEach((x, field) =>
          init.set(id(x), { value, field })
        );
      else init.set(id(target), { value });
    }
    if (operator(n) === 'Assign' && symbol(target)) {
      const index = id(target);
      const values = writes.get(index) ?? [];
      values.push(args[1]);
      writes.set(index, values);
    }
  }

  const fail = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Cannot prove rational provenance.');
  };
  for (const test of tests) {
    const subject = operands(test)[0];
    const site = checked.get(test);
    if (!isFunction(site, 'MatchesType')) throw new UnsupportedProgram(test);
    if (machineValue(subject) !== null && isNumber(site.op1)) {
      result.set(test, site.op1.isRational ?? fail(test));
      continue;
    }
    if (!site.op1.type.matches('number')) fail(test);

    // The initial value and every update must preserve the same domain.
    // A back edge can assume the invariant while checking an update.
    const known = new Set<number>();
    const obligations: Node[] = [];
    const pending = new Set<number>();
    let projection: Node | undefined;
    function prove(n: Node, field?: number): void {
      const index = id(n);
      const args = operands(n);
      const op = operator(n);
      if (field !== undefined) {
        if (op === 'Tuple') {
          if (args.some((x) => operator(x) === 'Spread')) fail(n);
          return prove(args[field] ?? fail(n));
        }
        if (op === 'Block') return prove(args.at(-1) ?? fail(n), field);
        if (op === 'Typed') return prove(args[0], field);
        const group = groups.get(index);
        // One direct call, with a fresh set of parameters. Do not let facts
        // from this call leak to a second invocation or a mutable capture.
        if (projection || group?.length !== 1 || counts.has(index))
          return fail(n);
        projection = group[0];
        const [body, ...params] = operands(group[0]);
        if (args.length !== params.length) fail(n);
        for (const [i, param] of params.entries()) {
          const target =
            operator(param) === 'Typed' ? operands(param)[0] : param;
          const binding = id(target);
          if (!symbol(target) || binding < 0 || counts.has(binding))
            fail(param);
          if (!integerInput(args[i])) fail(args[i]);
          known.add(binding);
        }
        return prove(body, field);
      }
      if (integerLiteral(n)) return;
      if (symbol(n)) {
        if (index < 0) fail(n);
        if (known.has(index)) return;
        const declaration = init.get(index) ?? fail(n);
        const updates = writes.get(index) ?? [];
        if (
          pending.has(index) ||
          updates.length !== (counts.get(index) ?? 0) ||
          (projection && owner(declaration.value) !== projection) ||
          updates.some((x) => owner(x) !== owner(declaration.value))
        )
          fail(n);
        pending.add(index);
        prove(declaration.value, declaration.field);
        pending.delete(index);
        known.add(index);
        obligations.push(...updates);
        return;
      }
      if (!library(n)) fail(n);
      switch (op) {
        case 'Comprehension':
        case 'At':
        case 'Repeat':
        case 'Sum':
        case 'Spread':
        case 'Negate':
          return prove(args[0]);
        case 'If':
          prove(args[1]);
          return prove(args[2] ?? fail(n));
        case 'List':
        case 'Add':
        case 'Subtract':
        case 'Multiply':
        case 'Divide':
          for (const arg of args) prove(arg);
          return;
        default:
          fail(n);
      }
    }
    const fn = parents.get(test);
    const call = fn && parents.get(fn);
    if (
      fn &&
      operator(fn) === 'Function' &&
      operands(fn).length === 2 &&
      call &&
      operator(call) === 'All' &&
      library(call) &&
      operands(call).length === 2 &&
      operands(call)[1] === fn &&
      symbol(subject) &&
      id(subject) >= 0 &&
      id(operands(fn)[1]) === id(subject) &&
      !counts.has(id(subject))
    ) {
      prove(operands(call)[0]);
    } else prove(subject);
    for (const update of obligations) prove(update);
    result.set(test, 'finite');
  }
  return result;
}

function integerLiteral(n: Node) {
  const spelling = typeof n === 'object' && 'num' in n ? n.num : n;
  return (
    Number.isSafeInteger(machineValue(n)) && /^-?\d+$/.test(String(spelling))
  );
}

function integerInput(n: Node): boolean {
  return operator(n) === 'List'
    ? operands(n).every(integerInput)
    : integerLiteral(n);
}
