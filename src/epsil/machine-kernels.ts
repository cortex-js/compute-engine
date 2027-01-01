import type { Expression } from '../compute-engine.js';
import { isFunction } from '../compute-engine/boxed-expression/type-guards.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import type { EpsilSiteBinding } from './program-sites.js';
import { initializer, type MachineFacts } from './machine-facts.js';

export function integerLiteral(n: Node) {
  const spelling = typeof n === 'object' && 'num' in n ? n.num : n;
  return (
    Number.isSafeInteger(machineValue(n)) && /^-?\d+$/.test(String(spelling))
  );
}

export function finiteLiteral(n: Node) {
  const x = machineValue(n);
  return x !== null && Number.isFinite(x) ? x : undefined;
}

// A local lifted out of its lexical block must have no other attributes
// whose semantics the kernel would discard.
export function simpleInitializer(n: Node) {
  const args = operands(n);
  if (args.length !== 2 || operands(args[1]).length !== 1) return;
  return initializer(n);
}

// The target and right sides retain their evaluation order. An empty
// order denotes an indexed rule list with a separate order per caller.
export type Point = { args: Node[]; order: number[] };

export type KernelShape = 'real' | 'list' | 'collection';
export type KernelFacts = ReturnType<typeof kernelFacts>;

export function kernelFacts(
  facts: MachineFacts,
  bindings: readonly (EpsilSiteBinding & {
    owner: Node;
    mutable: boolean;
    storage: string;
  })[],
  key: (n: Node, name: string) => number | string,
  declarations: ReadonlyMap<number, KernelShape>,
  checked: ReadonlyMap<Node, Expression>
) {
  const id = (n: Node) => facts.references.get(n) ?? -1;
  const op = (n: Node) => key(n, operator(n));
  const immutable = (n: Node) => bindings[id(n)]?.mutable === false;

  // Inspect an explicit value only at an operand that accepts it.
  function explicit(n: Node) {
    if (op(n) === 'Evaluate' && facts.library(n) && operands(n).length === 1)
      return operands(n)[0];
  }

  function equationSides(n: Node) {
    return op(n) === 'Equal' ? operands(n) : [n, 0];
  }

  // Storage is guaranteed by the input/parameter contract. Inferred
  // declaration shapes only license the symbolic rules that checked them.
  function scalarInput(index: number) {
    const binding = bindings[index];
    return binding?.storage === 'real' && !binding.mutable;
  }
  // A positional formal has a closed set of sources only when every
  // occurrence of its owner is a direct call supplying that position.
  function parameterSources(index: number) {
    if (bindings[index]?.form !== 'parameter' || bindings[index].mutable)
      return;
    for (const name of facts.matched(index)) {
      const p = facts.parents.get(name);
      if (!p) continue;
      const param =
        operator(p) === 'Typed' && operands(p)[0] === name ? p : name;
      const fn = facts.parents.get(param);
      if (!fn || operator(fn) !== 'Function') continue;
      const position = operands(fn).indexOf(param) - 1;
      const def = facts.parents.get(fn);
      if (position < 0 || !def || operator(def) !== 'DefineFunction') continue;
      const target = operands(def)[0];
      if (!immutable(target) || facts.definition(id(target)) !== def) return;
      const calls = facts.completeUses(target);
      if (!calls?.length) return;
      const args: Node[] = [];
      for (const call of calls) {
        const actual = operands(call);
        if (
          operator(call) !== symbol(target) ||
          position >= actual.length ||
          actual.some((a) => operator(a) === 'Spread')
        )
          return;
        args.push(actual[position]);
      }
      return { name, args, calls, position };
    }
  }

  // A local's checked type can widen from vector<integer> to list<number>.
  // Inspect the initializer only when no write can replace that value.
  function realListArgument(call: Node, position: number) {
    const fn = checked.get(call);
    if (!fn || !isFunction(fn) || fn.nops !== operands(call).length)
      return false;
    if (fn.ops[position].type.matches('list<real>')) return true;
    const arg = operands(call)[position];
    if (!symbol(arg) || !immutable(arg)) return false;
    const def = facts.definition(id(arg));
    if (!def || operator(def) !== 'Declare') return false;
    const value = initializer(def);
    return (
      value !== undefined &&
      checked.get(value)?.type.matches('list<real>') === true
    );
  }

  // A checked element type alone does not establish array storage. Follow
  // simple immutable aliases to a declared vector or a dense list literal.
  function numericList(n: Node): boolean {
    const seen = new Set<number>();
    while (symbol(n)) {
      const index = id(n);
      if (!immutable(n) || seen.has(index) || facts.writeCount(index))
        return false;
      if (bindings[index].storage === 'real-list') return true;
      seen.add(index);
      const def = facts.definition(index);
      if (!def || operator(def) !== 'Declare') return false;
      const value = initializer(def);
      if (value === undefined) return false;
      n = value;
    }
    if (op(n) !== 'List') return false;
    return operands(n).every(
      (item) =>
        machineValue(item) !== null || (!!symbol(item) && scalarInput(id(item)))
    );
  }

  function shape(n: Node) {
    const index = id(n);
    if (bindings[index]?.storage === 'real') return 'real';
    const known = declarations.get(index);
    if (known) return known;
    // Follow immutable aliases only to rule out scalar captures. They
    // cannot establish scalar storage or license a list specialization.
    const seen = new Set<number>();
    let current = index;
    while (bindings[current]?.mutable === false && !seen.has(current)) {
      seen.add(current);
      const d = facts.definition(current);
      if (!d || operator(d) !== 'Declare') break;
      const value = initializer(d);
      if (value === undefined) break;
      const head = operator(value);
      if (head === 'List' || head === 'Tuple') return 'collection';
      if (!symbol(value)) break;
      current = id(value);
      const alias = declarations.get(current);
      if (alias === 'list' || alias === 'collection') return 'collection';
    }
    return 'unknown';
  }

  function collection(n: Node) {
    const known = shape(n);
    return known === 'list' || known === 'collection';
  }

  // An immutable name for a decimal keeps the exponent's spelling.
  // An out-of-range integer can also miss the safe integer proof, so
  // check the spelling before selecting an entrywise power.
  function decimalExponent(n: Node): boolean {
    if (symbol(n) && immutable(n)) {
      const declaration = facts.definition(id(n));
      if (!declaration || operator(declaration) !== 'Declare') return false;
      const value = initializer(declaration);
      if (value === undefined) return false;
      n = value;
    }
    return (
      typeof n === 'object' &&
      'num' in n &&
      /[.eE]/.test(String(n.num)) &&
      machineValue(n) !== null
    );
  }

  // An exact simplification can erase a division that the machine still
  // evaluates. Prove integrality on the emitted source, including callers
  // of a typed parameter. A recursive obligation cannot prove itself.
  const integers = new Map<number, boolean>();
  function integerExpression(n: Node): boolean {
    if (integerLiteral(n)) return true;
    if (symbol(n) && immutable(n)) {
      const index = id(n);
      if (integers.has(index)) return integers.get(index)!;
      integers.set(index, false);
      const result = integerBinding(index);
      integers.set(index, result);
      return result;
    }
    switch (op(n)) {
      case 'Length':
        return true;
      case 'Add':
      case 'Subtract':
      case 'Negate':
        return operands(n).every(integerExpression);
      default:
        return false;
    }
  }
  function integerBinding(index: number): boolean {
    const declaration = facts.definition(index);
    if (declaration && operator(declaration) === 'Declare') {
      const value = initializer(declaration);
      return value !== undefined && integerExpression(value);
    }
    for (const name of facts.matched(index)) {
      const parent = facts.parents.get(name);
      if (!parent || operands(parent)[0] !== name) continue;
      const arg = operands(parent)[1];
      if (arg === undefined) continue;
      if (bindings[index].form === 'loop' && op(parent) === 'Element') {
        // Membership tests in the body also read as Element(index, range).
        // Only a clause after the body introduces the loop variable.
        const loop = facts.parents.get(parent);
        if (
          !loop ||
          (op(loop) !== 'Loop' && op(loop) !== 'Comprehension') ||
          !operands(loop).slice(1).includes(parent)
        )
          continue;
        return op(arg) === 'Range' && operands(arg).every(integerExpression);
      }
      if (
        bindings[index].form !== 'parameter' ||
        operator(parent) !== 'Typed' ||
        stringValue(arg) !== 'integer'
      )
        continue;
      const fn = facts.parents.get(parent);
      const def = fn && facts.parents.get(fn);
      if (!fn || !def || operator(def) !== 'DefineFunction') return false;
      const position = operands(fn).indexOf(parent) - 1;
      const target = operands(def)[0];
      const uses = facts.completeUses(target);
      if (position < 0 || !uses?.length || facts.definition(id(target)) !== def)
        return false;
      return uses.every((call) => {
        const args = operands(call);
        return (
          operator(call) === symbol(target) &&
          args.length === operands(fn).length - 1 &&
          !args.some((x) => operator(x) === 'Spread') &&
          integerExpression(args[position])
        );
      });
    }
    return false;
  }

  // A lazy substitution can sample only a passive read. An untyped
  // parameter projection still needs the formula boundary's scalar check.
  function passiveRule(n: Node) {
    if (machineValue(n) !== null) return true;
    const args = operands(n);
    const value =
      op(n) === 'At' &&
      args.length === 2 &&
      Number.isSafeInteger(machineValue(args[1]))
        ? args[0]
        : n;
    if (!symbol(value) || !immutable(value)) return false;
    const kind = bindings[id(value)].kind;
    if (value === n && collection(value)) return false;
    return kind === 'program'
      ? shape(value) === 'real'
      : kind === 'local' || kind === 'external';
  }
  return {
    ...facts,
    bindings,
    id,
    op,
    key,
    immutable,
    explicit,
    equationSides,
    scalarInput,
    parameterSources,
    checked,
    realListArgument,
    numericList,
    integerExpression,
    decimalExponent,
    collection,
    shape,
    passiveRule,
  };
}
