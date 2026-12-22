import type { ComputeEngine } from '../compute-engine.js';
import type { MathJsonExpression } from '../math-json/types.js';
import {
  isNumberExpression,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { parseType } from '../common/type/parse.js';
import { isSubtype } from '../common/type/subtype.js';
import type { Type } from '../common/type/types.js';
import { functionResult, resolveTypeAlias } from '../common/type/utils.js';

import { canonicalLibraryName } from './library-names.js';
import { isNameVisibleAt, type BindingGroup } from './occurrences.js';

//
// Which variables of a program can only be a factor.
//
// The program is not run and not typed here: the answer comes from the
// annotations, the initializers and the assignments that the program writes,
// and from the result types of the library. A name is a factor only when they
// prove it, so a parameter with no type, or a value read from it, is not one.
//

/**
 * What is proved about a value:
 *
 * - `FACTOR`: it is a number, a quantity, or a collection of them;
 * - `DATA`: it is not a function and holds no function (a string, a boolean, a
 *   record with a string and a number);
 * - `UNPROVED`: it can be a function, or hold one.
 *
 * The rank of a collection is the lowest rank of its elements, so an element
 * has at least the rank of its collection.
 */
type Rank = 0 | 1 | 2;
const UNPROVED = 0;
const DATA = 1;
const FACTOR = 2;

function lowest<T>(xs: readonly T[], rank: (x: T) => Rank): Rank {
  let result: Rank = FACTOR;
  for (const x of xs) {
    const r = rank(x);
    if (r === UNPROVED) return UNPROVED;
    if (r < result) result = r;
  }
  return result;
}

/** The rank of the values of the type `t`. A type that is not listed here
 * proves nothing: a bare `list` or `array` can hold functions. */
function rankOfType(t: Type | undefined): Rank {
  if (t === undefined) return UNPROVED;
  const type = resolveTypeAlias(t);
  if (typeof type === 'string') {
    if (type === 'quantity') return FACTOR;
    if (type === 'boolean' || type === 'string' || type === 'character')
      return DATA;
    return type !== 'never' && isSubtype(type, 'number') ? FACTOR : UNPROVED;
  }
  switch (type.kind) {
    case 'value':
      return typeof type.value === 'number' ? FACTOR : DATA;
    case 'numeric':
      return FACTOR;
    case 'union':
      return lowest(type.types, rankOfType);
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
      return rankOfType(type.elements);
    case 'tuple':
      return lowest(type.elements, (element) => rankOfType(element.type));
    case 'record':
      return lowest(Object.values(type.elements), rankOfType);
    case 'dictionary':
      return rankOfType(type.values);
    default:
      return UNPROVED;
  }
}

/** The library operators whose result has at least the lowest rank of their
 * operands, and whose signature does not say so. */
const RANK_OF_OPERANDS: ReadonlySet<string> = new Set([
  'Delimiter',
  'Dictionary',
  'First',
  'InvisibleOperator',
  'Last',
  'List',
  'ListFrom',
  'Mean',
  'Median',
  'Set',
  'Tuple',
]);

/** The library operators that give a factor for every operand, and whose
 * result type is wider. */
const GIVES_FACTOR: ReadonlySet<string> = new Set(['Add', 'UnitConvert']);

/** What the program writes at one declaration or assignment of a name: a type
 * annotation, or a value (`undefined` for a `let` with neither). */
type Source = { type: string } | { value: MathJsonExpression | undefined };

/** The `value` of the attributes of a `Declare` node. */
function initializer(node: MathJsonExpression): MathJsonExpression | undefined {
  for (const attributes of operands(node).slice(1))
    if (operator(attributes) === 'Dictionary')
      for (const pair of operands(attributes))
        if (symbol(operand(pair, 1)) === 'value')
          return operand(pair, 2) ?? undefined;
  return undefined;
}

/** The element `x` of `A[1] := x`, which is `["Assign", "A", ["ReplaceAt", "A",
 * 1, x]]`: the other elements of `A` come from its other assignments. */
function assignedElement(
  target: MathJsonExpression,
  value: MathJsonExpression | undefined
): MathJsonExpression | undefined {
  if (value === undefined || operator(value) !== 'ReplaceAt') return undefined;
  const name = symbol(target);
  if (name === null || symbol(operand(value, 1)) !== name) return undefined;
  return operands(value).at(-1);
}

function startOf(node: MathJsonExpression | null): number | undefined {
  return (node as { sourceOffsets?: [number, number] } | null)
    ?.sourceOffsets?.[0];
}

/**
 * The function that tells whether the name `name`, read at the source offset
 * `offset` of the program `ast`, is a variable that is proved to be a factor.
 * `groups` are the bindings of `ast` (`documentBindings()` with the rules of
 * the engine).
 */
export function factorVariables(
  ce: ComputeEngine,
  ast: MathJsonExpression,
  groups: readonly BindingGroup[]
): (name: string, offset: number) => boolean {
  // The sources of each written name, by the offset of the name.
  const sources = new Map<number, Source>();
  const functions = new Map<number, MathJsonExpression>();

  /** Record `source` for each name of the target `target`. */
  const record = (target: MathJsonExpression | null, source: Source): void => {
    const head = operator(target);
    if (head === 'Typed') {
      const type = stringValue(operand(target, 2));
      record(operand(target, 1), type === null ? source : { type });
    } else if (head === 'Tuple')
      // Each part has at least the rank of the tuple.
      for (const op of operands(target)) record(op, source);
    else {
      const start = startOf(target);
      if (symbol(target) !== null && start !== undefined)
        sources.set(start, source);
    }
  };

  const visit = (node: MathJsonExpression): void => {
    const head = operator(node);
    if (head === '') return;
    const ops = operands(node);
    const [target] = ops;
    if (head === 'Declare') {
      const type = stringValue(ops[1]);
      record(target, type === null ? { value: initializer(node) } : { type });
    } else if (head === 'Assign' || head === 'AddTo' || head === 'Element')
      // The variable of a loop is an element of the collection.
      record(target, { value: assignedElement(target, ops[1]) ?? ops[1] });
    else if (head === 'Typed') record(node, { value: undefined });
    else if (head === 'DefineFunction') {
      const start = startOf(target);
      if (start !== undefined && ops[1] !== undefined)
        functions.set(start, ops[1]);
    }
    for (const op of ops) visit(op);
  };
  visit(ast);

  const groupAt = new Map<string, BindingGroup>();
  for (const group of groups)
    for (const { start } of group.occurrences)
      groupAt.set(`${start}:${group.name}`, group);

  /** The binding that `name` reads at the offset `at`, when it has one. */
  const bindingOf = (name: string, at: number): BindingGroup | undefined => {
    const group =
      groupAt.get(`${at}:${name}`) ?? bindingsAt(groups, name, at)[0];
    return group?.kind === 'free' ? undefined : group;
  };

  // The rank of the value of each binding, and of the result of each binding
  // that is called. A rank is `UNPROVED` while it is computed, so a value that
  // depends on itself proves nothing.
  const values = new Map<BindingGroup, Rank>();
  const results = new Map<BindingGroup, Rank>();
  const memoized = (
    memo: Map<BindingGroup, Rank>,
    group: BindingGroup,
    compute: () => Rank
  ): Rank => {
    const known = memo.get(group);
    if (known !== undefined) return known;
    memo.set(group, UNPROVED);
    const rank = compute();
    memo.set(group, rank);
    return rank;
  };

  /** What the program writes at each declaration and assignment of `group`.
   * The source is `undefined` for a binding form that is not examined: a
   * parameter with no type, the name of a `match` pattern, of an import or of
   * a binder of the library, and a `function` definition. */
  const writesOf = (
    group: BindingGroup
  ): { start: number; source: Source | undefined }[] =>
    group.occurrences
      .filter(({ role }) => role !== 'read')
      .map(({ start }) => ({ start, source: sources.get(start) }));

  const rankOfValue = (group: BindingGroup): Rank =>
    memoized(values, group, () => {
      const writes = writesOf(group);
      // An annotation holds for each value that the name gets.
      for (const { source } of writes)
        if (source !== undefined && 'type' in source)
          return rankOfAnnotation(ce, source.type);
      // `let A` declares a name that a later assignment gives a value.
      const given = writes.filter(
        ({ source }) =>
          source === undefined || 'type' in source || source.value !== undefined
      );
      if (given.length === 0) return UNPROVED;
      return lowest(given, ({ start, source }) =>
        source === undefined || 'type' in source || source.value === undefined
          ? UNPROVED
          : rankOf(source.value, start)
      );
    });

  /** The rank of the result of a call of `group`. */
  const rankOfResult = (group: BindingGroup): Rank =>
    memoized(results, group, () => {
      // A name that `function` defines can also be assigned: each of the
      // functions that it gets counts.
      const literals = writesOf(group).map(({ start, source }) => ({
        start,
        literal:
          functions.get(start) ??
          (source && 'value' in source ? source.value : undefined),
      }));
      if (literals.length === 0) return UNPROVED;
      return lowest(literals, ({ start, literal }) => {
        if (!literal || operator(literal) !== 'Function') return UNPROVED;
        let body = operand(literal, 1);
        if (operator(body) === 'Typed') {
          const type = stringValue(operand(body, 2));
          if (type !== null) return rankOfAnnotation(ce, type);
          body = operand(body, 1);
        }
        return body === null || hasReturn(body)
          ? UNPROVED
          : rankOf(body, startOf(body) ?? start);
      });
    });

  /** The rank of a call of `head`, written at the offset `at`. */
  const rankOfCall = (
    head: string,
    ops: readonly MathJsonExpression[],
    at: number
  ): Rank => {
    const group = bindingOf(head, at);
    if (group !== undefined) {
      // In an island, the call of a factor is a product that is not read yet:
      // `$A(3)$` after `let A = 2`.
      if (group.kind !== 'function' && rankOfValue(group) === FACTOR)
        return lowest(ops, (op) => rankOf(op, at));
      return rankOfResult(group);
    }
    return rankOfLibraryCall(libraryName(ce, head), ops, at);
  };

  const rankOfLibraryCall = (
    name: string,
    ops: readonly MathJsonExpression[],
    at: number
  ): Rank => {
    if (GIVES_FACTOR.has(name)) return FACTOR;
    if (RANK_OF_OPERANDS.has(name))
      return ops.length === 0 ? UNPROVED : lowest(ops, (op) => rankOf(op, at));
    const def = ce.lookupDefinition(name);
    return def !== undefined && 'operator' in def
      ? rankOfType(functionResult(def.operator.signature.type))
      : UNPROVED;
  };

  /** The rank of the value of `node`. `offset` is the source offset of the
   * nearest node around it that has one: a node of an island has none. */
  const rankOf = (node: MathJsonExpression, offset: number): Rank => {
    if (isNumberExpression(node)) return FACTOR;
    const at = startOf(node) ?? offset;
    const name = symbol(node);
    if (name !== null) {
      const group = bindingOf(name, at);
      if (group !== undefined) return rankOfValue(group);
      const def = ce.lookupDefinition(libraryName(ce, name));
      return def !== undefined && 'value' in def
        ? rankOfType(def.value.type.type)
        : UNPROVED;
    }
    const head = operator(node);
    if (head === '') return stringValue(node) !== null ? DATA : UNPROVED;
    if (typeof head !== 'string') return UNPROVED;
    const ops = operands(node);
    // The value of a block is the value of its last statement.
    if (head === 'Block') return lowest(ops.slice(-1), (op) => rankOf(op, at));
    // The condition does not go in the value.
    if (head === 'If') return lowest(ops.slice(1), (op) => rankOf(op, at));
    // The key of an entry, the name of a field and an index do not either.
    if (head === 'KeyValuePair')
      return lowest(ops.slice(1), (op) => rankOf(op, at));
    if (head === 'Field' || head === 'At')
      return lowest(ops.slice(0, 1), (op) => rankOf(op, at));
    if (head === 'Pipe' && ops.length === 2) {
      // `x |> f` is `f(x)`.
      const stage = symbol(ops[1]);
      return stage === null
        ? UNPROVED
        : rankOfCall(stage, [ops[0]], startOf(ops[1]) ?? at);
    }
    // `2 m` and `std::sqrt(2)` are calls of a name of the library.
    if (head === 'Apply' && operator(ops[0]) === 'Module')
      return rankOfLibraryCall(
        libraryName(ce, symbol(operand(ops[0], 1)) ?? ''),
        ops.slice(1),
        at
      );
    return rankOfCall(head, ops, at);
  };

  return (name, offset) => {
    // The initializer of a statement reads the name outside the statement
    // (`let A = $A(3)$`), except in a function literal, which reads the name
    // that the statement declares. Both bindings must then be factors.
    for (const group of bindingsAt(groups, name, offset)) {
      if (rankOfValue(group) !== FACTOR) return false;
      const [from, to] = group.declaration ?? [0, 0];
      if (group.kind !== 'variable' || offset < from || offset >= to)
        return true;
    }
    return false;
  };
}

/** The bindings of `name` that are visible at `offset`, the innermost first. */
export function bindingsAt(
  groups: readonly BindingGroup[],
  name: string,
  offset: number
): BindingGroup[] {
  return groups
    .filter((group) => group.name === name)
    .filter((group) => isNameVisibleAt([group], name, offset))
    .sort((a, b) => a.scope[1] - a.scope[0] - (b.scope[1] - b.scope[0]));
}

/** The name that `name`, which the program does not bind, has in the engine:
 * `sin` is the operator `Sin`. */
function libraryName(ce: ComputeEngine, name: string): string {
  if (ce.lookupDefinition(name) !== undefined) return name;
  return canonicalLibraryName(name) ?? name;
}

/** The rank of the values of the type written `text`. A type that does not
 * parse, and a type that the program declares, prove nothing. */
function rankOfAnnotation(ce: ComputeEngine, text: string): Rank {
  try {
    return rankOfType(parseType(text.trim(), ce._typeResolver));
  } catch {
    return UNPROVED;
  }
}

function hasReturn(node: MathJsonExpression): boolean {
  return operator(node) === 'Return' || operands(node).some(hasReturn);
}
