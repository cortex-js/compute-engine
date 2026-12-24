import { ComputeEngine } from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  symbol,
} from '../math-json/utils.js';
import { integerLiteral, type KernelFacts } from './machine-kernels.js';
import { UnsupportedProgram } from './machine-patterns.js';

// A closed symbolic result can participate in a comparison without a
// runtime representation. The caller must still prove that equality is
// the only observation of both arguments.
export function closedIdentities(facts: KernelFacts) {
  const { id, bindings, op, parents } = facts;
  const pairs = new Map<Node, [Node, Node]>();
  const reject = (n: Node): never => {
    throw new UnsupportedProgram(n, 'Cannot prove this symbolic identity.');
  };
  for (const site of facts.references.keys()) {
    const head = op(site);
    let left = site;
    const parent = parents.get(site);
    if (!parent || !facts.library(site)) continue;
    if (head === 'Series' && op(parent) === 'Subtract') left = parent;
    else if (
      (head === 'Sum' || head === 'Product') &&
      op(parent) === 'Simplify'
    )
      left = parent;
    else if (head !== 'RSolve') continue;
    const call = parents.get(left);
    if (!call || !(op(call) === 'Equal' || typeof op(call) === 'number'))
      continue;
    const other = operands(call).filter((x) => x !== left && operator(x));
    if (other.length !== 1) continue;
    const right = other[0];
    if (pairs.has(call)) reject(call);
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    let budget = 128;
    const names = new Map<number, string>();
    const free = (x: Node) => bindings[id(x)]?.kind === 'unresolved';
    const name = (x: Node) => 'epsilName' + id(x);
    const [, binder, index] = operands(site);
    if (head === 'RSolve') {
      if (
        operands(site).length !== 3 ||
        !binder ||
        !index ||
        !symbol(binder) ||
        !symbol(index) ||
        !free(binder) ||
        bindings[id(index)]?.kind !== 'local'
      )
        reject(site);
    } else if (head === 'Series') {
      if (
        !binder ||
        !symbol(binder) ||
        bindings[id(binder)]?.kind !== 'local' ||
        operands(site).length !== 4 ||
        machineValue(index) !== 0 ||
        !integerLiteral(operands(site)[3]) ||
        machineValue(operands(site)[3])! > 12
      )
        reject(site);
    } else {
      if (
        operands(site).length !== 2 ||
        !binder ||
        op(binder) !== 'Tuple' ||
        operands(binder).length !== 3
      )
        continue;
      const [k, start, end] = operands(binder);
      if (
        !symbol(k) ||
        bindings[id(k)]?.kind !== 'local' ||
        !integerLiteral(start) ||
        !symbol(end) ||
        !free(end)
      )
        continue;
      names.set(id(k), name(k));
    }
    if (head === 'Series' || head === 'RSolve') {
      const dummy = head === 'Series' ? binder : index;
      const coordinate = bindings.findIndex(
        (b) => b.kind === 'unresolved' && b.name === symbol(dummy)
      );
      if (coordinate < 0) reject(dummy);
      names.set(id(dummy), 'epsilName' + coordinate);
    }
    function lower(x: Node): Node {
      if (--budget < 0) return reject(x);
      if (integerLiteral(x) && Math.abs(machineValue(x)!) <= 64)
        return machineValue(x)!;
      if (symbol(x)) return names.get(id(x)) ?? (free(x) ? name(x) : reject(x));
      const args = operands(x);
      const [a, b] = args;
      if (head === 'RSolve' && id(x) === id(binder) && args.length === 1) {
        if (
          !symbol(a) &&
          !integerLiteral(a) &&
          !(
            op(a) === 'Add' &&
            operands(a).length === 2 &&
            symbol(operands(a)[0]) &&
            integerLiteral(operands(a)[1]) &&
            [1, 2].includes(machineValue(operands(a)[1])!)
          )
        )
          reject(a);
        return [name(binder), lower(a)];
      }
      if (!facts.library(x)) return reject(x);
      const h = operator(x);
      if (h === 'Comprehension' && head === 'Series' && args.length === 2) {
        const [k, domain] = operands(b);
        if (
          op(b) !== 'Element' ||
          operands(b).length !== 2 ||
          !symbol(k) ||
          bindings[id(k)]?.form !== 'loop' ||
          op(domain) !== 'Range' ||
          operands(domain).length !== 3 ||
          !operands(domain).every(integerLiteral)
        )
          return reject(x);
        const [lo, hi, step] = operands(domain).map((v) => machineValue(v)!);
        if (lo < 0 || hi < lo || hi > 12 || step !== 1) reject(domain);
        names.set(id(k), name(k));
        const term = ce.box(lower(a));
        return [
          'List',
          ...Array.from(
            { length: hi - lo + 1 },
            (_, i) =>
              term.subs({ [name(k)]: ce.number(lo + i) }).evaluate().json
          ),
        ];
      }
      if (
        h === 'Power' &&
        (args.length !== 2 ||
          (!integerLiteral(a) && !symbol(a)) ||
          (!symbol(b) &&
            !integerLiteral(b) &&
            !(
              integerLiteral(a) &&
              ['Add', 'Subtract'].includes(operator(b)) &&
              operands(b).length === 2 &&
              symbol(operands(b)[0]) &&
              integerLiteral(operands(b)[1])
            )))
      )
        reject(x);
      if (h === 'Binomial' && (args.length !== 2 || !args.every(symbol)))
        reject(x);
      if (h === 'Factorial' && (args.length !== 1 || !symbol(a))) reject(x);
      if (
        h === 'Fibonacci' &&
        !(
          head === 'Series' &&
          args.length === 1 &&
          op(a) === 'Add' &&
          operands(a).length === 2 &&
          symbol(operands(a)[0]) &&
          integerLiteral(operands(a)[1])
        )
      )
        reject(x);
      if (
        x !== site &&
        x !== left &&
        ![
          'List',
          'Equal',
          'Tuple',
          'Power',
          'Add',
          'Subtract',
          'Multiply',
          'Divide',
          'Negate',
          'Binomial',
          'Factorial',
          'Fibonacci',
          'BigO',
        ].includes(h) &&
        !(
          h === 'Sum' &&
          head === 'Series' &&
          args.length === 1 &&
          op(a) === 'Comprehension'
        )
      )
        return reject(x);
      return [h, ...args.map(lower)];
    }
    const actual = ce.box(lower(left)).evaluate();
    const expected = ce.box(lower(right)).evaluate();
    if (
      !actual.unknowns.length ||
      !actual.isValid ||
      !expected.isValid ||
      !actual.isSame(expected)
    )
      reject(left);
    pairs.set(call, [left, right]);
  }
  return pairs;
}
