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
import { INDEXED_COLLECTION_SHAPE_TYPE } from '../common/type/primitive.js';
import { isSubtype } from '../common/type/subtype.js';
import type { Type } from '../common/type/types.js';
import {
  functionResult,
  resolveTypeAlias,
  signatureArms,
  unfoldAliasOnDescent,
  type AliasDescent,
} from '../common/type/utils.js';
import { mapsEveryOperand } from '../compute-engine/boxed-expression/definition-guards.js';

import { canonicalLibraryName } from './library-names.js';
import { isNameVisibleAt, type BindingGroup } from './occurrences.js';

//
// Which variables of a program can only be a factor, and which ones give a
// meaning to a subscript.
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

/**
 * What a subscript reads in a value, from the outside in: `['list', 'tuple']`
 * for a list of points, `['function']` for a function. A subscript on the
 * value removes the first level. The levels are those that are proved: the
 * empty array says nothing about the value.
 */
type Shape = readonly ('list' | 'tuple' | 'string' | 'function')[];

/** The levels that all of `shapes` have. */
function commonShape(shapes: readonly Shape[]): Shape {
  if (shapes.length === 0) return [];
  const [first, ...others] = shapes;
  const end = first.findIndex((level, i) => others.some((x) => x[i] !== level));
  return end < 0 ? first : first.slice(0, end);
}

/** The shape of the values of the type `t`. A function type is not a
 * `'function'` level: the type gives no definition to the name. */
function shapeOfType(t: Type | undefined, descent?: AliasDescent): Shape {
  if (t === undefined) return [];
  // An alias can hold itself: `type alias tree = list<tree>`.
  const unfolded = unfoldAliasOnDescent(t, descent);
  if (unfolded === undefined) return [];
  const { type, seen } = unfolded;
  if (type === 'never') return [];
  if (typeof type === 'object') {
    if (type.kind === 'union')
      return commonShape(type.types.map((x) => shapeOfType(x, seen)));
    if (type.kind === 'tuple')
      return [
        'tuple',
        ...commonShape(type.elements.map((x) => shapeOfType(x.type, seen))),
      ];
    if (type.kind === 'list')
      return [
        ...(type.dimensions ?? [0]).map(() => 'list' as const),
        ...shapeOfType(type.elements, seen),
      ];
  }
  if (type === 'tuple') return ['tuple'];
  if (isSubtype(type, 'string')) return ['string'];
  return isSubtype(type, INDEXED_COLLECTION_SHAPE_TYPE) ? ['list'] : [];
}

/** The library operators that give a list for a list, and whose result type is
 * wider or depends on the overload. */
const LIST_OF_LIST: ReadonlySet<string> = new Set([
  'Append',
  'Drop',
  'Filter',
  'Join',
  'ReplaceAt',
  'Rest',
  'Reverse',
  'Sort',
  'Take',
  'Unique',
]);

/** The arithmetic operators that give a tuple for a tuple, as they give a list
 * for a list. */
const ARITHMETIC: ReadonlySet<string> = new Set([
  'Add',
  'Divide',
  'InvisibleOperator',
  'Multiply',
  'Negate',
  'Subtract',
]);

/**
 * What the program writes at one declaration or assignment of a name: a type
 * annotation, or a value (`undefined` for a `let` with neither).
 *
 * `path` leads from the value to the name, when the name gets a part of it: the
 * position of a name in a tuple of names (from 0), and `undefined` for any
 * element, as for the variable of a loop. `isUpdate` is set when the value is
 * not the new value of the name: `x += 1` and `x[1] = 9` keep a list a list.
 */
type Source = (
  | { type: string; initial?: MathJsonExpression }
  | { value: MathJsonExpression | undefined }
) & { isDeclaration?: boolean; path?: Path; isUpdate?: boolean };

type Path = readonly (number | undefined)[];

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

/** What the program proves about its names. */
export type VariableFacts = {
  /** Whether the name `name`, read at the source offset `offset`, is a variable
   * that is proved to be a factor. */
  isFactor(name: string, offset: number): boolean;
  /** What a subscript on the value of the binding `group` is: an index of a
   * list, a tuple or a string, or the argument of a function. `undefined` when
   * the program does not prove one of them. */
  subscriptOf(group: BindingGroup): 'index' | 'argument' | undefined;
  /** The largest number of arguments for which a call of the function `group`
   * is proved to give a function: `Infinity` when its result is a function, and
   * 1 for `P(n, x)`, because `P(2)` is a function of `x`. */
  curriedArguments(group: BindingGroup): number;
};

/**
 * What the program `ast` proves about the names that it binds. `groups` are the
 * bindings of `ast` (`documentBindings()` with the rules of the engine).
 */
export function variableFacts(
  ce: ComputeEngine,
  ast: MathJsonExpression,
  groups: readonly BindingGroup[]
): VariableFacts {
  // The sources of each written name, by the offset of the name.
  const sources = new Map<number, Source>();
  const functions = new Map<number, MathJsonExpression>();

  /** Record `source` for each name of the target `target`. */
  const record = (target: MathJsonExpression | null, source: Source): void => {
    const head = operator(target);
    if (head === 'Typed') {
      const type = stringValue(operand(target, 2));
      record(operand(target, 1), type === null ? source : { type });
    } else if (head === 'Tuple') {
      // Each part has at least the rank of the tuple.
      const parts = operands(target);
      const hasRest = parts.some((op) => operator(op) === 'Spread');
      parts.forEach((op, i) =>
        record(op, {
          ...source,
          path: [...(source.path ?? []), hasRest ? undefined : i],
        })
      );
    } else {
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
      const value = initializer(node);
      record(
        target,
        type === null
          ? { value, isDeclaration: value !== undefined }
          : { type, initial: value }
      );
    } else if (head === 'Assign' || head === 'AddTo') {
      const element = assignedElement(target, ops[1]);
      const isUpdate = head === 'AddTo' || element !== undefined;
      record(target, { value: element ?? ops[1], isUpdate });
    } else if (head === 'Element')
      // The variable of a loop is an element of the collection.
      record(target, { value: ops[1], path: [undefined] });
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
  // The same for the shapes. The empty shape is the one that is not proved.
  const shapes = new Map<BindingGroup, Shape>();
  const resultShapes = new Map<BindingGroup, Shape>();
  const memoized = <T>(
    memo: Map<BindingGroup, T>,
    group: BindingGroup,
    unproved: T,
    compute: () => T
  ): T => {
    const known = memo.get(group);
    if (known !== undefined) return known;
    memo.set(group, unproved);
    const result = compute();
    memo.set(group, result);
    return result;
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
    memoized(values, group, UNPROVED, () => {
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

  /** The functions that `group` gets, each with its offset. A name that
   * `function` defines can also be assigned: each of its functions counts. */
  const literalsOf = (
    group: BindingGroup
  ): { start: number; literal: MathJsonExpression | undefined }[] =>
    writesOf(group).map(({ start, source }) => ({
      start,
      literal:
        functions.get(start) ??
        (source && 'value' in source ? source.value : undefined),
    }));

  /** The rank of the result of a call of `group`. */
  const rankOfResult = (group: BindingGroup): Rank =>
    memoized(results, group, UNPROVED, () => {
      const literals = literalsOf(group);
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

  const shapeOfValue = (group: BindingGroup): Shape =>
    memoized(shapes, group, [], () => {
      if (group.kind === 'function') return ['function'];
      const writes = writesOf(group);
      for (const { start, source } of writes)
        if (source !== undefined && 'type' in source) {
          const type = typeOfAnnotation(ce, source.type);
          const shape = shapeOfType(type).slice(source.path?.length);
          if (shape.length > 0 || source.initial === undefined) return shape;
          // The type of a function has no definition: its literal gives one.
          const initial = shapeOfPart(source.initial, start, source.path);
          return initial[0] === 'function' && isFunctionType(type)
            ? initial
            : [];
        }
      // The first value of a variable gives its type, which every later value
      // must have. With no first value, each of the values counts.
      const declarations = writes.filter((x) => x.source?.isDeclaration);
      const given = declarations.length > 0 ? declarations : writes;
      return commonShape(
        given
          .filter(
            ({ source }) =>
              source === undefined ||
              (source.isUpdate !== true &&
                'value' in source &&
                source.value !== undefined)
          )
          .map(({ start, source }) =>
            source !== undefined && 'value' in source && source.value
              ? shapeOfPart(source.value, start, source.path)
              : []
          )
      );
    });

  /** The shape of the result of a call of `group`. */
  const shapeOfResult = (group: BindingGroup): Shape =>
    memoized(resultShapes, group, [], () =>
      commonShape(
        literalsOf(group).map(({ start, literal }) => {
          if (!literal || operator(literal) !== 'Function') return [];
          const body = operand(literal, 1);
          if (operator(body) === 'Typed') {
            const type = stringValue(operand(body, 2));
            if (type !== null) return shapeOfType(typeOfAnnotation(ce, type));
          }
          return body === null || hasReturn(body)
            ? []
            : shapeOf(body, startOf(body) ?? start);
        })
      )
    );

  const shapeOfLibraryCall = (
    name: string,
    ops: readonly MathJsonExpression[],
    at: number
  ): Shape => {
    const operandShapes = () => ops.map((op) => shapeOf(op, at));
    if (name === 'List' || name === 'Tuple')
      return [
        name === 'List' ? 'list' : 'tuple',
        ...commonShape(operandShapes()),
      ];
    if (name === 'Delimiter') return ops[0] ? shapeOf(ops[0], at) : [];
    if (name === 'Comprehension')
      return ['list', ...(ops[0] ? shapeOf(ops[0], at) : [])];
    if (name === 'First' || name === 'Last')
      return ops[0] ? shapeOf(ops[0], at).slice(1) : [];
    if (LIST_OF_LIST.has(name)) {
      const lists = name === 'Join' ? ops : ops.slice(0, 1);
      return commonShape(lists.map((op) => shapeOf(op, at)))[0] === 'list'
        ? ['list']
        : [];
    }
    const def = ce.lookupDefinition(name);
    const operatorDef =
      def !== undefined && 'operator' in def ? def.operator : undefined;
    // An equality compares two lists whole, and an arithmetic operator can
    // remove a level (a matrix by a vector): only the first level is proved.
    if (
      ARITHMETIC.has(name) ||
      (mapsEveryOperand(operatorDef) &&
        !operatorDef?.broadcastExemptions.includes('whole-collection-compare'))
    ) {
      const levels = operandShapes().map((shape) => shape[0]);
      if (levels.includes('list')) return ['list'];
      return ARITHMETIC.has(name) && levels.includes('tuple') ? ['tuple'] : [];
    }
    return operatorDef === undefined
      ? []
      : shapeOfType(functionResult(operatorDef.signature.type));
  };

  const shapeOfCall = (
    head: string,
    ops: readonly MathJsonExpression[],
    at: number
  ): Shape => {
    const group = bindingOf(head, at);
    return group !== undefined
      ? shapeOfResult(group)
      : shapeOfLibraryCall(libraryName(ce, head), ops, at);
  };

  /** Whether `node` is a number, or a variable that gets only numbers. A factor
   * can also be a list of numbers. */
  const isOneNumber = (node: MathJsonExpression, at: number): boolean => {
    if (isNumberExpression(node)) return true;
    const name = symbol(node);
    const group = name === null ? undefined : bindingOf(name, at);
    if (group === undefined) return false;
    const writes = writesOf(group).map(({ source }) => source);
    if (writes.length === 0 || writes.some((source) => source?.path))
      return false;
    for (const source of writes)
      if (source !== undefined && 'type' in source) {
        const type = typeOfAnnotation(ce, source.type);
        return type !== undefined && isSubtype(type, 'number');
      }
    return writes.every(
      (source) =>
        source !== undefined &&
        'value' in source &&
        source.value !== undefined &&
        isNumberExpression(source.value)
    );
  };

  /** The shape of the value of `node`. `offset` is as for `rankOf()`. */
  const shapeOf = (node: MathJsonExpression, offset: number): Shape => {
    if (isNumberExpression(node)) return [];
    const at = startOf(node) ?? offset;
    const name = symbol(node);
    if (name !== null) {
      const group = bindingOf(name, at);
      if (group !== undefined) return shapeOfValue(group);
      const def = ce.lookupDefinition(libraryName(ce, name));
      return def !== undefined && 'value' in def
        ? shapeOfType(def.value.type.type)
        : [];
    }
    const head = operator(node);
    if (head === '') return stringValue(node) !== null ? ['string'] : [];
    if (typeof head !== 'string') return [];
    const ops = operands(node);
    if (head === 'Function') return ['function'];
    if (head === 'Block')
      return commonShape(ops.slice(-1).map((op) => shapeOf(op, at)));
    // An `If` with no `else` can give no value.
    if (head === 'If')
      return ops.length < 3
        ? []
        : commonShape(ops.slice(1).map((op) => shapeOf(op, at)));
    if (head === 'At' && ops[0] !== undefined) {
      let shape = shapeOf(ops[0], at);
      // A list or a range of indexes selects a list: `x[1..2]`.
      const selected: ('list' | 'tuple')[] = [];
      let isCertain = true;
      for (const index of ops.slice(1)) {
        const [level] = shape;
        if (level === undefined) break;
        if (shapeOf(index, at)[0] === 'list') {
          if (level !== 'list' && level !== 'tuple') return [];
          selected.push(level);
        } else if (!isOneNumber(index, at)) isCertain = false;
        shape = shape.slice(1);
      }
      const result = [...selected, ...shape];
      // An index with no known value can be a list, and the result is then a
      // list of functions and not a function.
      return !isCertain && result[0] === 'function' ? [] : result;
    }
    if (head === 'Pipe' && ops.length === 2) {
      const stage = symbol(ops[1]);
      return stage === null
        ? []
        : shapeOfCall(stage, [ops[0]], startOf(ops[1]) ?? at);
    }
    return shapeOfCall(head, ops, at);
  };

  /** The shape of the part of `node` that `path` gives (see `Source`). */
  const shapeOfPart = (
    node: MathJsonExpression,
    offset: number,
    path: Path = []
  ): Shape => {
    const [position, ...rest] = path;
    if (
      path.length > 0 &&
      operator(node) === (position === undefined ? 'List' : 'Tuple')
    ) {
      const parts = operands(node);
      if (!parts.some((part) => operator(part) === 'Spread'))
        return commonShape(
          (position === undefined
            ? parts
            : parts.slice(position, position + 1)
          ).map((part) => shapeOfPart(part, startOf(node) ?? offset, rest))
        );
    }
    return shapeOf(node, offset).slice(path.length);
  };

  const isFactor = (name: string, offset: number): boolean => {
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

  return {
    isFactor,
    subscriptOf: (group) => {
      const [level] = shapeOfValue(group);
      if (level === undefined) return undefined;
      return level === 'function' ? 'argument' : 'index';
    },
    curriedArguments: (group) => {
      for (const { source } of writesOf(group))
        if (source !== undefined && 'type' in source)
          return curriedArgumentsOf(typeOfAnnotation(ce, source.type));
      if (shapeOfResult(group)[0] === 'function') return Infinity;
      const counts = literalsOf(group).map(({ literal }) =>
        literal && operator(literal) === 'Function'
          ? operands(literal)
              .slice(1)
              .filter((x) => !['Optional', 'Spread'].includes(operator(x)))
              .length - 1
          : 0
      );
      return counts.length === 0 ? 0 : Math.max(0, Math.min(...counts));
    },
  };
}

/** `VariableFacts.curriedArguments()` for a function of the type `type`. */
export function curriedArgumentsOf(type: Type | undefined): number {
  const arms = signatureArms(type) ?? [];
  if (arms.length === 0) return 0;
  return Math.min(
    ...arms.map(({ args, result }) =>
      isFunctionType(result) ? Infinity : Math.max(0, (args?.length ?? 0) - 1)
    )
  );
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

/** The type written `text`. It is `undefined`, which proves nothing, for a type
 * that does not parse and for a type that the program declares. */
function typeOfAnnotation(ce: ComputeEngine, text: string): Type | undefined {
  try {
    return parseType(text.trim(), ce._typeResolver);
  } catch {
    return undefined;
  }
}

/** The rank of the values of the type written `text`. */
function rankOfAnnotation(ce: ComputeEngine, text: string): Rank {
  return rankOfType(typeOfAnnotation(ce, text));
}

function isFunctionType(type: Type | undefined): boolean {
  return type !== undefined && isSubtype(type, 'function');
}

function hasReturn(node: MathJsonExpression): boolean {
  return operator(node) === 'Return' || operands(node).some(hasReturn);
}
