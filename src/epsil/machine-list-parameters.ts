/** The expressions whose type says one value where the program computes a list.
 * The type of a parameter that the program writes with no type comes from the
 * body of its function, or is not known: `ys + 1` makes `ys` a number, and the
 * type of `ys > 3` is a boolean. The operator also maps over a list, so with
 * `f(1..110)` both are lists. */
import type { Type } from '../common/type/types.js';
import { collectionElementType } from '../common/type/utils.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { initializer, type MachineFacts } from './machine-facts.js';
import type { MachinePipes } from './machine-pipes.js';
import type { EpsilSiteBinding } from './program-sites.js';

type Plan = {
  facts: MachineFacts;
  bindings: readonly (EpsilSiteBinding & { mutable: boolean })[];
  layouts: ReadonlyMap<string, unknown>;
  pipes: MachinePipes;
  /** The type that the engine gives to an expression. */
  typeOf: (n: Node) => Type | undefined;
  /** Whether no value of a type holds a list. */
  isScalar: (type: Type | undefined) => boolean;
  /** Whether an operator of the library maps over a list operand. */
  mapsCells: (n: Node, head: string) => boolean;
  /** What each call of its function gives to a parameter. */
  received: (index: number) => { node: Node }[] | undefined;
};

/** A call of functions of the program. With `ofElements`, each argument is a
 * list and the function receives its elements one at a time. */
type Call = {
  functions: readonly Node[];
  args: readonly Node[];
  ofElements?: boolean;
};

// The function of these receives one element of each source.
const CALLS_WITH_ELEMENTS = new Set(
  `Map Filter FlatMap TakeWhile DropWhile`.split(' ')
);

// The value of these is an operand, a part of one, or a collection that holds
// one. Any other operator that does not map over a list has the type that its
// definition gives, as `length(ys)` does.
const GIVES_OPERANDS = new Set(
  `Typed Coalesce KeyValuePair NamedArgument List Tuple Dictionary Set
  At Field First Last Second Find MaxBy MinBy RandomChoice
  Reverse Take Drop Rest Most RotateLeft Slice Filter TakeWhile DropWhile Dedup
  Map Tabulate Zip Append Join Sort Unique ListFrom Insert DeleteAt ReplaceAt
  Partition Chunk ChunkBy SlidingWindow`.split(/\s+/)
);

/** The test that tells whether the type of an expression comes from a parameter
 * that receives a list and does not have the type of a list. */
export function listParameters({
  facts,
  bindings,
  layouts,
  pipes,
  typeOf,
  isScalar,
  mapsCells,
  received,
}: Plan): (n: Node) => boolean {
  const { parents, references } = facts;
  // The parameters with no written type, and the ones that can get a list.
  const untyped = new Set<number>();
  const lists = new Set<number>();
  // The variables and the functions whose types come from such a parameter.
  const names = new Set<number>();
  const functions = new Set<Node>();
  let known = new Map<Node, boolean>();

  /** The functions that a name can hold. */
  function functionsOf(
    index: number | undefined,
    seen: Set<number> = new Set()
  ): readonly Node[] {
    if (index === undefined || seen.has(index)) return [];
    seen.add(index);
    const { form, kind, mutable } = bindings[index];
    if (kind === 'library' || mutable) return [];
    if (form === 'parameter')
      return (received(index) ?? []).flatMap((x) => functionsIn(x.node, seen));
    const definition = facts.definition(index);
    if (!definition) return [];
    const value =
      form === 'function' ? operands(definition)[1] : initializer(definition);
    return value === undefined ? [] : functionsIn(value, seen);
  }

  function functionsIn(n: Node, seen?: Set<number>): readonly Node[] {
    if (operator(n) === 'Function') return [n];
    return operator(n) ? [] : functionsOf(references.get(n), seen);
  }

  function isKnown(type: Type | undefined): boolean {
    return type !== undefined && type !== 'unknown' && type !== 'any';
  }

  function isLibrary(n: Node): boolean {
    const index = references.get(n);
    return index === undefined || bindings[index].kind === 'library';
  }

  function isLoose(n: Node): boolean {
    if (!lists.size) return false;
    n = pipes.pipedValue(n);
    let result = known.get(n);
    if (result === undefined) {
      result = computeLoose(n);
      known.set(n, result);
    }
    return result;
  }

  function computeLoose(n: Node): boolean {
    const head = operator(n);
    const args = operands(n);
    if (!head) {
      const index = references.get(n);
      if (index === undefined) return false;
      if (names.has(index)) return true;
      if (lists.has(index)) {
        const type = typeOf(n);
        return !isKnown(type) || isScalar(type);
      }
      return functionsOf(index).some((f) => functions.has(f));
    }
    if (layouts.has(head)) return args.some(isLoose);
    if (!isLibrary(n))
      return functionsOf(references.get(n)).some((f) => functions.has(f));
    switch (head) {
      case 'Function':
      case 'Comprehension':
      case 'ParallelComprehension':
        return isLoose(args[0]);
      case 'Block':
        return args.length > 0 && isLoose(args.at(-1)!);
      case 'If':
        return args.slice(1).some(isLoose);
      case 'Match':
        return args.slice(1).some((x) => isLoose(operands(x).at(-1)!));
      case 'Pipe': {
        const [input, stage] = args;
        const name = operator(stage) || symbol(stage);
        if (!name || operator(stage) === 'Function' || !isLibrary(stage))
          return isLoose(stage);
        return (
          (GIVES_OPERANDS.has(name) || mapsCells(n, name)) &&
          [input, ...operands(stage)].some(isLoose)
        );
      }
    }
    return (
      (GIVES_OPERANDS.has(head) || mapsCells(n, head)) && args.some(isLoose)
    );
  }

  function canBeList(n: Node): boolean {
    if (machineValue(n) !== null || stringValue(n) !== null) return false;
    if (isLoose(n)) return true;
    const type = typeOf(n);
    if (isScalar(type)) return false;
    const index = operator(n) ? undefined : references.get(n);
    return index !== undefined && untyped.has(index) ? lists.has(index) : true;
  }

  /** Whether an element of the value of `n` can be a list. */
  function canHoldList(n: Node): boolean {
    if (isLoose(n)) return true;
    const type = typeOf(n);
    return !isScalar(type) && !isScalar(type && collectionElementType(type));
  }

  /** The call that `map(f, xs)` makes for each element. */
  function addElementCall(head: string, args: readonly Node[]): void {
    if (!CALLS_WITH_ELEMENTS.has(head)) return;
    const position = head === 'Map' ? 0 : 1;
    if (args[position] === undefined) return;
    calls.push({
      functions: functionsIn(args[position]),
      args: args.filter((_, i) => i !== position),
      ofElements: true,
    });
  }

  const calls: Call[] = [];
  for (const n of parents.keys()) {
    const head = operator(n);
    if (head === 'Function') {
      for (const param of operands(n).slice(1)) {
        const name =
          operator(param) === 'Optional' ? operands(param)[0] : param;
        const index = operator(name) ? undefined : references.get(name);
        if (index !== undefined) untyped.add(index);
      }
    } else if (head === 'Pipe') {
      const [input, stage] = operands(n);
      if (!operator(stage) || operator(stage) === 'Function') {
        const route = pipes.routes.get(n);
        if (route)
          calls.push({
            functions: functionsIn(stage),
            args: [input],
            ofElements: route !== 'whole',
          });
      } else if (isLibrary(stage)) {
        const rest = [...operands(stage)];
        const hole = rest.findIndex((x) => symbol(x) === '_');
        const name = operator(stage);
        if (hole >= 0) rest[hole] = input;
        else if (name === 'Map') rest.push(input);
        else rest.unshift(input);
        addElementCall(name, rest);
      } else {
        const args = pipes.stageArguments(n);
        if (args)
          calls.push({ functions: functionsOf(references.get(stage)), args });
      }
    } else if (head) {
      // The call in a stage has no piped value: its pipe adds the call.
      const parent = parents.get(n);
      if (parent && operator(parent) === 'Pipe' && operands(parent)[1] === n)
        continue;
      const args = operands(n);
      if (isLibrary(n)) addElementCall(head, args);
      else calls.push({ functions: functionsOf(references.get(n)), args });
    }
  }

  /** Record the parameters that a call gives a list to. */
  function readCall({ functions, args, ofElements }: Call): void {
    const spread = args.findIndex((x) => operator(x) === 'Spread');
    for (const f of functions)
      for (const [i, param] of operands(f).slice(1).entries()) {
        const optional = operator(param) === 'Optional';
        const [name, initial] = optional ? operands(param) : [param];
        const index = references.get(name);
        if (index === undefined || !untyped.has(index)) continue;
        // The number of elements of a spread is not known.
        const isSpread = spread >= 0 && i >= spread;
        const given = isSpread ? args.slice(spread) : args.slice(i, i + 1);
        if (initial !== undefined && canBeList(initial)) lists.add(index);
        for (const x of given) {
          const isPart = ofElements || operator(x) === 'Spread';
          const value = ['NamedArgument', 'Spread'].includes(operator(x))
            ? operands(x).at(-1)!
            : x;
          if (isPart ? canHoldList(value) : canBeList(value)) lists.add(index);
        }
      }
  }

  /** Record the names that get a value whose type is not reliable. */
  function bind(target: Node): void {
    const head = operator(target);
    if (head === 'Tuple') operands(target).forEach(bind);
    else if (['Typed', 'At', 'Optional'].includes(head))
      bind(operands(target)[0]);
    else {
      const index = head ? undefined : references.get(target);
      if (index !== undefined && bindings[index].kind !== 'library')
        names.add(index);
    }
  }

  function readNode(n: Node): void {
    const args = operands(n);
    switch (operator(n)) {
      case 'Function':
        if (isLoose(args[0])) functions.add(n);
        break;
      case 'Declare': {
        const value = initializer(n);
        if (value !== undefined && isLoose(value)) bind(args[0]);
        break;
      }
      case 'Assign':
      case 'AddTo':
      case 'Element':
        if (args.length > 1 && isLoose(args[1])) bind(args[0]);
        break;
    }
  }

  // A call in one function can give a list to a parameter of another.
  for (let size = -1; size !== lists.size + names.size + functions.size;) {
    size = lists.size + names.size + functions.size;
    known = new Map();
    calls.forEach(readCall);
    if (!lists.size) break;
    for (const n of parents.keys()) readNode(n);
  }
  known = new Map();
  return isLoose;
}
