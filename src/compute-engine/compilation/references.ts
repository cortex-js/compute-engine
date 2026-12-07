/**
 * The references of a compilation (`compile(expr, { references: true })`,
 * CE-1988, `docs/plans/2026-11-29-ce1988-function-value-bindings.md`,
 * section 5).
 *
 * A `local` reference is a local of a record that a function value keeps
 * (`captureNestedLocals()` of `function-utils.ts`), read through a function
 * value that the compilation reads: the root, or the value of a name that
 * the code calls. The code reads it as an input, and the caller gives its
 * value at each run, from `readReferences(functionValue)`.
 */
import type { Expression, Scope } from '../global-types.js';
import type { BoxedValueDefinition } from '../types-definitions.js';
import type { Type } from '../../common/type/types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isObject,
  isSymbol,
} from '../boxed-expression/type-guards.js';
import {
  activationRecordOf,
  activationValuesOf,
  chainContains,
  functionValueTemplateOf,
  isActivatedDefinition,
} from '../boxed-expression/ambient-chain.js';
import { INTERPRETED_COLOR_SPACES } from './compiler-tables.js';
import { isLibraryLowering } from '../library-shadowing.js';
import { isSubtype, asNumericRange } from '../../common/type/subtype.js';
import { typeToString } from '../../common/type/serialize.js';
import { resolveTypeAlias } from '../../common/type/utils.js';
import { parseType } from '../../common/type/parse.js';

/**
 * Thrown by `run()` of a result with references, before it runs any code,
 * when the inputs object does not give the value of a `local` reference,
 * and by `readReferences()` when a value cannot be read or is not of the
 * type of its reference. `reference` is the name of the reference. The
 * caller compiles again or runs the interpreter.
 */
export class StaleReferenceError extends TypeError {
  readonly reference: string;
  constructor(reference: string, message: string) {
    super(message);
    this.name = 'StaleReferenceError';
    this.reference = reference;
  }
}

/** The body scope of the function literal or function value `f`. */
function bodyScopeOf(f: Expression): Scope | undefined {
  if (!isFunction(f, 'Function')) return undefined;
  return f.op1.localScope ?? f.localScope;
}

/** The function literal or value that `x` is, or that the symbol `x`
 *  holds. */
function functionOf(x: Expression): Expression | undefined {
  if (isFunction(x, 'Function')) return x;
  if (!isSymbol(x)) return undefined;
  const v = x.valueDefinition?.value;
  return v !== undefined && isFunction(v, 'Function') ? v : undefined;
}

/**
 * An object that is the same for every function value made from one
 * function literal, to key a `WeakMap`: the body scope of the literal that
 * the value stands for (`functionValueTemplateOf()`), or the body scope of a
 * literal that is its own value. For a symbol whose value is a function
 * value or a function literal, the key of that value. `undefined` for any
 * other expression.
 */
export function functionLiteralKey(value: Expression): object | undefined {
  const f = functionOf(value);
  const body = f === undefined ? undefined : bodyScopeOf(f);
  if (body === undefined) return undefined;
  return functionValueTemplateOf(body) ?? body;
}

/** A `local` reference that a compilation found. */
export type LocalReference = {
  readonly name: string;
  readonly definition: BoxedValueDefinition;
  readonly record: Map<object, unknown>;
  readonly lane: ReferenceLane;
  readonly type: Type;
};

/** `list`: a list of real numbers or of tuples of real numbers of one
 *  length (`listReference()`), which the code reads as an array of numbers
 *  or an array of arrays of numbers. `tuple`: a tuple of real numbers
 *  (`tupleReference()`), which the code reads as an array of numbers. */
export type ReferenceLane =
  'real' | 'integer' | 'boolean' | 'color' | 'list' | 'tuple';

/** The lane that the code reads a value of the type `t` as, when it is a
 *  scalar reference lane. A list is a reference only with its value
 *  (`listReference()`). */
export function referenceLane(t: Type): ReferenceLane | undefined {
  if (t === 'never' || t === 'nothing') return undefined;
  if (isSubtype(t, 'boolean')) return 'boolean';
  if (isSubtype(t, 'integer')) return 'integer';
  if (isSubtype(t, 'real')) return 'real';
  if (isSubtype(t, 'color')) return 'color';
  return undefined;
}

/** The type of the list of the elements `element`, or of tuples of `arity`
 *  such elements when `arity` is not 0. */
function listType(element: 'integer' | 'real', arity: number): Type {
  return parseType(
    arity === 0
      ? `list<${element}>`
      : `list<tuple<${Array(arity).fill(element).join(', ')}>>`
  );
}

/**
 * The type of a `list` reference (CE-2100) for a local or a variable of the
 * type `declared` whose value is `value`, or `undefined`: `value` is a
 * `List` of one or more real numbers, or of tuples of one length of real
 * numbers, and `declared` is a list type. The type is
 * `list<integer>` (or of tuples of integers) when `declared` holds only
 * integers, otherwise `list<real>` (or of tuples of reals); it has no
 * length, so a later value of another length is read too. A list of
 * another shape (a list of lists, an empty list, a list of strings) is not
 * a reference.
 */
export function listReference(
  declared: Type,
  value: Expression | undefined
): Type | undefined {
  if (!isFunction(value, 'List') || value.nops === 0) return undefined;
  if (!isSubtype(declared, 'list')) return undefined;
  const real = (x: Expression) =>
    isSubtype(x.type.type, 'real') && isConstantValue(x);
  let arity: number;
  if (value.ops.every(real)) arity = 0;
  else {
    const first = value.ops[0];
    arity = isFunction(first, 'Tuple') ? first.nops : 0;
    if (
      arity === 0 ||
      !value.ops.every(
        (x) => isFunction(x, 'Tuple') && x.nops === arity && x.ops.every(real)
      )
    )
      return undefined;
  }
  // The value has the structure above, so every value of `declared` that
  // the interpreter can hold later is a list of reals or a value that the
  // check of `readReferences()` refuses; a coordinate declared `integer`
  // beside one declared `number` (`list<tuple<number, integer>>`) is read
  // as a real, which holds the same numbers.
  const integers = listType('integer', arity);
  return isSubtype(declared, integers) ? integers : listType('real', arity);
}

/**
 * The type of a `tuple` reference (CE-2066) for a local of the type
 * `declared` whose value is `value`, or `undefined`: `value` is a `Tuple` of
 * two or more real numbers (a point, `let p = (cos(t), sin(t))`), and
 * `declared` is a tuple type. The type is the tuple of that length of
 * `integer` when `declared` holds only integers, otherwise of `real`. A
 * tuple of another value (a string, a list, a tuple) is not a reference.
 */
export function tupleReference(
  declared: Type,
  value: Expression | undefined
): Type | undefined {
  if (!isFunction(value, 'Tuple') || value.nops < 2) return undefined;
  if (!isSubtype(declared, 'tuple') || namesAnElement(declared))
    return undefined;
  if (
    !value.ops.every(
      (x) => isSubtype(x.type.type, 'real') && isConstantValue(x)
    )
  )
    return undefined;
  const of = (element: 'integer' | 'real') =>
    parseType(`tuple<${Array(value.nops).fill(element).join(', ')}>`);
  return isSubtype(declared, of('integer')) ? of('integer') : of('real');
}

/** Whether the tuple type `t`, or a member of the union `t`, names an
 *  element (`tuple<x: real, y: real>`): the type of a reference names
 *  none, so the code would not read a field by its name. */
function namesAnElement(t: Type): boolean {
  const u = resolveTypeAlias(t);
  if (typeof u !== 'object') return false;
  if (u.kind === 'tuple') return u.elements.some((e) => e.name !== undefined);
  if (u.kind === 'union') return u.types.some(namesAnElement);
  return false;
}

/** The element lane and the length of the type of a `tuple` reference
 *  (`tupleReference()`). */
export function tupleReferenceShape(t: Type): {
  element: 'integer' | 'real';
  arity: number;
} {
  const elements =
    typeof t === 'object' && t.kind === 'tuple' ? t.elements : [];
  return {
    element: elements[0]?.type === 'integer' ? 'integer' : 'real',
    arity: elements.length,
  };
}

/** Whether the engine's value `v` has the structure of the `list`
 *  reference of the type `t`: a `List` of `Tuple`s of its tuple length, or
 *  a `List` of no `Tuple` and no `List` for a list of numbers. An empty
 *  `List` has every structure. The read of the value as arrays
 *  (`readAssigned()`) gives the same arrays for a tuple and for a list, so
 *  this test comes first. */
export function listValueMatches(t: Type, v: Expression | undefined): boolean {
  if (!isFunction(v, 'List')) return false;
  const { arity } = listReferenceShape(t);
  return v.ops.every((x) =>
    arity === 0
      ? !isFunction(x, 'Tuple') && !isFunction(x, 'List')
      : isFunction(x, 'Tuple') && x.nops === arity
  );
}

/** The element lane and the tuple length (0 for a list of numbers) of the
 *  type of a `list` reference (`listReference()`). */
export function listReferenceShape(t: Type): {
  element: 'integer' | 'real';
  arity: number;
} {
  const elements = typeof t === 'object' && t.kind === 'list' ? t.elements : t;
  if (typeof elements === 'object' && elements.kind === 'tuple')
    return {
      element: elements.elements[0]?.type === 'integer' ? 'integer' : 'real',
      arity: elements.elements.length,
    };
  return { element: elements === 'integer' ? 'integer' : 'real', arity: 0 };
}

// The operators that write the variable of their first operand.
const WRITES = new Set([
  'Assign',
  'AddTo',
  'SubtractFrom',
  'MultiplyBy',
  'DivideBy',
  'Increment',
  'Decrement',
]);

/** The children of the node `x` that the walks of this file visit: the
 *  operands of a function, the values of a dictionary (the value of a
 *  `Declare`, a record literal), the slots of an object. */
function children(x: Expression): readonly Expression[] {
  if (isFunction(x)) return x.ops;
  if (isDictionary(x)) return [...x.values];
  if (isObject(x)) return [...x._slots.values()];
  return [];
}

/** An occurrence, in the text of a function, of a local that a record on
 *  the chain of the scopes of its body holds. */
type LocalRead = {
  readonly symbol: string;
  readonly definition: BoxedValueDefinition;
  readonly record: Map<object, unknown>;
};

/** The locals of records that the text of the function `f` reads (its
 *  body, and the function literals written in it), and the names that the
 *  text writes. */
function localsReadBy(f: Expression): {
  reads: LocalRead[];
  writes: Set<string>;
} {
  const reads: LocalRead[] = [];
  const writes = new Set<string>();
  const from = bodyScopeOf(f);
  if (from === undefined || !isFunction(f)) return { reads, writes };
  const walked = new Set<Expression>();
  const walk = (x: Expression): void => {
    if (walked.has(x) || isNumber(x)) return;
    walked.add(x);
    if (isFunction(x) && WRITES.has(x.operator) && isSymbol(x.ops[0]))
      writes.add(x.ops[0].symbol);
    if (isSymbol(x) || isFunction(x)) {
      // A symbol, or the head of a call (a function value held by a local).
      const def = x.valueDefinition;
      if (def !== undefined && isActivatedDefinition(def)) {
        const record = activationRecordOf(def, from);
        if (record !== undefined)
          reads.push({
            symbol: isSymbol(x) ? x.symbol : x.operator,
            definition: def,
            record,
          });
      }
    }
    for (const y of children(x)) walk(y);
  };
  walk(f.ops[0]);
  return { reads, writes };
}

/** Whether the chain of the scopes from `from` reaches `record` through
 *  the body scope of a function value (`functionValueTemplateOf()`), `from`
 *  included: the record is one that the function value keeps. */
function throughFunctionValue(
  from: Scope | undefined,
  record: Map<object, unknown>
): boolean {
  let kept = false;
  for (let s: Scope | null | undefined = from; s; s = s.parent) {
    if (functionValueTemplateOf(s) !== undefined) kept = true;
    if (activationValuesOf(s) === record) return kept;
  }
  return false;
}

/**
 * The key (`functionLiteralKey()`) of the function value through whose body
 * scope the function `f` (or the value of the symbol `f`) reaches the
 * records that it reads: the literal of the first body scope of a function
 * value on the chain of the scopes of the body of `f`. For a function value
 * it is the key of its own literal; for a copy boxed in the body scope of a
 * function value, the key of that value. `undefined` when the chain holds
 * no function value.
 */
export function chainKeyOf(f: Expression): object | undefined {
  const g = functionOf(f);
  for (let s = (g && bodyScopeOf(g)) ?? null; s; s = s.parent) {
    const template = functionValueTemplateOf(s);
    if (template !== undefined) return template;
  }
  return undefined;
}

/** The text of `x`: its nodes, through `children()`, without the values of
 *  names. */
function textNodes(
  x: Expression,
  out = new Set<Expression>()
): Set<Expression> {
  if (out.has(x) || isNumber(x)) return out;
  out.add(x);
  for (const y of children(x)) textNodes(y, out);
  return out;
}

/** What `localReferences()` finds: the references, and the primary
 *  function value, whose text reads them (`undefined` when no function
 *  reads a local of a record). */
export type FoundReferences = {
  readonly references: LocalReference[];
  readonly primary: Expression | undefined;
  /** The key of the literal of the function value through whose body scope
   *  the primary reads its records (`chainKeyOf()`). */
  readonly key: object | undefined;
};

/**
 * The `local` references that a compilation of `expr` reads, or the reason
 * of a decline (section 5.1 of the design note, CE-1988).
 *
 * A reference is read only in the text of the primary function value: the
 * root, when it is a function whose text reads a local of a record on the
 * chain of the scopes of its body (`activationRecordOf()`), otherwise the
 * one function value that is the value of a name that the text of `expr`
 * reads and whose text reads such a local. The text of a function is its
 * body and the function literals written in it (`children()`).
 *
 * The compilation declines when two such function values read locals, when
 * a function that the compilation reaches other than through the text of
 * the primary reads a local of a record (the value of another name, the
 * body of a named function, through the graph that the option `inputs`
 * follows, `reachedInputDefinitions()` of `vars-inputs.ts`), when the
 * primary reads a local of a record that is not of a reference lane
 * (`referenceLane()`: a list, a string, a function value), when two
 * references have one name, and when the text writes a reference.
 *
 * The search only finds the references: the lowering declines each free
 * name whose definition is a local of a record and not a reference
 * (`referencesInForce()`), so a node that the search misses gives a
 * decline, never a value in the code.
 */
export function localReferences(
  expr: Expression
): FoundReferences | { decline: string } {
  // The function literals and values that the compilation reaches.
  const sources: Expression[] = [];
  const seen = new Set<object>();
  const visit = (x: Expression | undefined): void => {
    if (x === undefined || seen.has(x) || isNumber(x)) return;
    seen.add(x);
    if (isFunction(x, 'Function')) sources.push(x);
    if (isSymbol(x) || isFunction(x)) {
      const def = x.valueDefinition;
      if (def !== undefined && !seen.has(def)) {
        seen.add(def);
        const v = def.value;
        if (v !== undefined && (!def.isConstant || isFunction(v, 'Function')))
          visit(v);
      }
    }
    if (isFunction(x)) {
      const op = x.operatorDefinition;
      if (op !== undefined && !seen.has(op)) {
        seen.add(op);
        visit(op._lambdaLiteral);
      }
    }
    for (const y of children(x)) visit(y);
  };
  visit(expr);

  const reading = new Map<Expression, ReturnType<typeof localsReadBy>>();
  const readsOf = (f: Expression) => {
    let r = reading.get(f);
    if (r === undefined) reading.set(f, (r = localsReadBy(f)));
    return r;
  };

  // The primary function value.
  let primary: Expression | undefined;
  if (isFunction(expr, 'Function') && readsOf(expr).reads.length > 0)
    primary = expr;
  else {
    const candidates = new Set<Expression>();
    for (const x of textNodes(expr)) {
      if (!isSymbol(x) && !isFunction(x)) continue;
      const v = x.valueDefinition?.value;
      if (isFunction(v, 'Function') && readsOf(v).reads.length > 0)
        candidates.add(v);
    }
    if (candidates.size > 1)
      return {
        decline: `${candidates.size} function values read locals of function values (one function value is read at a run)`,
      };
    primary = [...candidates][0];
  }

  // Every function reached other than through the text of the primary
  // reads no local of a record.
  const others = (): { decline: string } | undefined => {
    const text = primary === undefined ? new Set() : textNodes(primary);
    for (const f of sources) {
      if (text.has(f)) continue;
      const other = readsOf(f).reads[0];
      if (other !== undefined)
        return {
          decline: `the local \`${other.symbol}\` of a function value is read in a function that is not the function value of the compilation (the value of another name, the body of a named function)`,
        };
    }
    return undefined;
  };
  if (primary === undefined)
    return others() ?? { references: [], primary, key: undefined };

  const { reads, writes } = readsOf(primary);
  // The primary reaches each record through the body scope of a function
  // value: it is a function value, or a copy boxed in the body scope of
  // one. `readReferences(fv)` reads each local from the chain of `fv`, and
  // accepts only a function value of that literal (`key`). A primary that
  // reaches a record another way reads a local of the call in progress (a
  // loop that the host boxed during an interpreted call and that names a
  // local of that call): the function value of a later call can keep
  // another record.
  const direct = reads.find(
    (r) => !throughFunctionValue(bodyScopeOf(primary), r.record)
  );
  if (direct !== undefined)
    return {
      decline: `the local \`${direct.symbol}\` of a call in progress is read in the text of the compilation, not through a function value`,
    };
  const key = chainKeyOf(primary);
  const found = new Map<BoxedValueDefinition, LocalReference>();
  for (const { symbol, definition: def, record } of reads) {
    if (found.has(def)) continue;
    const value = record.get(def) as Expression | undefined;
    if (isFunction(value, 'Function'))
      return {
        decline: `the function value of the compilation calls \`${symbol}\`, a function value held by a local of a record: its body is not put in the code`,
      };
    let type = def.type.type;
    let lane = referenceLane(type);
    // A local of a wider type that holds a real number (`let turn = t / 10`
    // is a `number`) is a `real` reference: a later value that is not a
    // real fails the check of `readReferences()`.
    if (
      lane === undefined &&
      isSubtype('real', type) &&
      value !== undefined &&
      isSubtype(value.type.type, 'real')
    )
      [lane, type] = ['real', 'real'];
    // A list of real numbers or of tuples of real numbers (CE-2100).
    const list = lane === undefined ? listReference(type, value) : undefined;
    if (list !== undefined) [lane, type] = ['list', list];
    // A tuple of real numbers, a point (CE-2066).
    const tuple = lane === undefined ? tupleReference(type, value) : undefined;
    if (tuple !== undefined) [lane, type] = ['tuple', tuple];
    if (lane === undefined)
      return {
        decline: `the function reads the local \`${symbol}\` of type \`${typeToString(def.type.type)}\`, which is not of the type \`real\`, \`integer\`, \`boolean\` or \`color\` of a reference, nor a tuple or a list of real numbers or of tuples of real numbers`,
      };
    found.set(def, { name: symbol, definition: def, record, lane, type });
  }
  const refs = [...found.values()];
  const byName = new Set<string>();
  for (const r of refs) {
    if (byName.has(r.name))
      return {
        decline: `two references named \`${r.name}\` have two definitions`,
      };
    byName.add(r.name);
  }
  const write = refs.find((r) => writes.has(r.name));
  if (write !== undefined)
    return {
      decline: `the code writes the local \`${write.name}\` of a function value (a reference is read only; apply the function value on the interpreter)`,
    };
  return others() ?? { references: refs, primary, key };
}

/** A `variable` reference: a variable of the engine whose value the code
 *  reads at each run from its definition. */
export type VariableReference = {
  readonly name: string;
  readonly definition: BoxedValueDefinition;
  /** The scope that binds the name to the definition. */
  readonly scope: Scope;
  readonly lane: ReferenceLane;
  readonly type: Type;
};

/**
 * The `variable` references among `names`, the names whose value a
 * compilation put in its code (its `symbolDeps`), looked up from the scope
 * `from` that the compilation read them in: a variable of the engine that
 * is not a constant, whose value no record holds, whose scope is on the
 * chain of `caller` (the scope that `compile()` was called from), and that
 * has a value of a reference lane which depends on no other name
 * (`isLiteralReferenceValue()`). Its type is its declared type; a
 * numeric type inferred from the value, and a wider type that holds a real
 * number (`number`), is `real`: the next value can be any real number.
 */
export function variableReferences(
  from: Scope | null | undefined,
  names: Iterable<string>,
  excluded: ReadonlySet<string>,
  caller: Scope | null | undefined
): VariableReference[] {
  const result: VariableReference[] = [];
  for (const name of names) {
    if (excluded.has(name)) continue;
    for (let s = from; s; s = s.parent) {
      const binding = s.bindings.get(name);
      if (binding === undefined) continue;
      if (!('value' in binding)) break;
      const def = binding.value;
      const v = def.value;
      // The scope of the variable is on the chain of the scope that
      // `compile()` was called from: `run()` reads the reference only while
      // its scope is on the chain of the current scope (`stillBound()`), so
      // a variable of a scope that the caller is not in (a scope that a
      // host enters for the time of an evaluation) keeps the rule of before.
      if (
        def.isConstant ||
        isActivatedDefinition(def) ||
        v === undefined ||
        !isLiteralReferenceValue(v) ||
        !chainContains(caller, s)
      )
        break;
      let type = def.type.type;
      let lane = referenceLane(type);
      const real = isSubtype(v.type.type, 'real');
      if (lane === undefined && isSubtype('real', type) && real)
        [lane, type] = ['real', 'real'];
      if (def.inferredType && (lane === 'integer' || lane === 'real'))
        [lane, type] = ['real', 'real'];
      // A list of real numbers or of tuples of real numbers (CE-2100); of
      // an inferred type, of reals, as for a number.
      const list =
        lane === undefined
          ? listReference(def.inferredType ? 'list' : type, v)
          : undefined;
      if (list !== undefined) [lane, type] = ['list', list];
      if (lane !== undefined)
        result.push({ name, definition: def, scope: s, lane, type });
      break;
    }
  }
  return result;
}

/**
 * Whether `v`, the value of a variable, depends on no other name: a number,
 * `True` or `False`, or a colour constructor of the library whose operands
 * are numbers (`Rgb(1, 0, 0)`, `Hsv(0, 1, 0.5)`). A variable that holds a
 * formula (`gain = 2 * x`, `f(2)`) is not a reference: the interpreter
 * evaluates the formula where the code reads the variable, with the inputs
 * of the run, and a value read once before the run would not.
 */
export function isLiteralReferenceValue(v: Expression): boolean {
  if (isNumber(v)) return true;
  if (isSymbol(v)) return v.symbol === 'True' || v.symbol === 'False';
  // A list of exact values or of tuples of them (CE-2100).
  if (isFunction(v, 'List'))
    return v.ops.every(
      (x) =>
        isConstantValue(x) ||
        (isFunction(x, 'Tuple') && x.ops.every(isConstantValue))
    );
  return (
    isFunction(v) &&
    Object.hasOwn(INTERPRETED_COLOR_SPACES, v.operator) &&
    isLibraryLowering(v) &&
    v.ops.every((x) => isNumber(x))
  );
}

/** Whether `x` depends on no name and has the same value wherever it is
 *  read: a number, or a pure operator of the library applied to such values
 *  (`32 + 20cos(4/125)`, the exact value that the interpreter keeps for an
 *  element of a list). A symbol (a constant that holds a formula) and an
 *  impure operator (`Random()`) are not. */
function isConstantValue(x: Expression): boolean {
  if (isNumber(x)) return true;
  return (
    isFunction(x) &&
    x.isPure &&
    isLibraryLowering(x) &&
    x.ops.every(isConstantValue)
  );
}

/** Whether the `variable` reference `v` is still the variable that the
 *  interpreter reads from the scope `current`: its scope still binds its
 *  name to its definition (a variable declared again has another
 *  definition, and the first keeps its value), and that scope is on the
 *  chain of `current` (a scope that a host pushed for one call and popped
 *  keeps its bindings, but no evaluation reads them any more). */
export function stillBound(
  v: VariableReference,
  current: Scope | null | undefined
): boolean {
  const binding = v.scope.bindings.get(v.name);
  return (
    binding !== undefined &&
    'value' in binding &&
    binding.value === v.definition &&
    chainContains(current, v.scope)
  );
}

/** The definitions that the records on the chain of the scopes of the body
 *  of the function value `f` hold, but those whose value is a function
 *  (`activationValuesOf()`): the locals that the compilation of a reference
 *  hides (`withShieldedValues()`), whether or not it reads them. */
export function chainLocals(f: Expression): Set<BoxedValueDefinition> {
  const result = new Set<BoxedValueDefinition>();
  for (let s = bodyScopeOf(f) ?? null; s; s = s.parent) {
    const values = activationValuesOf(s);
    if (values === undefined) continue;
    for (const [def, v] of values)
      if (!isFunction(v as Expression | undefined, 'Function'))
        result.add(def as BoxedValueDefinition);
  }
  return result;
}

/** Whether `v`, the value of the local of `ref` as the code reads it
 *  (`readAssigned()` of `print-js.ts`), is of the type of the reference: a
 *  boolean, a colour object, a finite number (an integer for `integer`)
 *  within the range of a ranged type, an array of such numbers for a
 *  `tuple` of its length, or for a `list` (of arrays of them for a list of
 *  tuples). */
export function checkedReferenceValue(
  ref: { readonly lane: ReferenceLane; readonly typeOf: Type },
  v: unknown
): boolean {
  if (ref.lane === 'boolean') return typeof v === 'boolean';
  if (ref.lane === 'color') return typeof v === 'object' && v !== null;
  if (ref.lane === 'list') {
    // An array of numbers, or of arrays of `arity` numbers (CE-2100).
    const { element, arity } = listReferenceShape(ref.typeOf);
    const number = (y: unknown) =>
      typeof y === 'number' &&
      Number.isFinite(y) &&
      (element === 'real' || Number.isInteger(y));
    return (
      Array.isArray(v) &&
      v.every((y) =>
        arity === 0
          ? number(y)
          : Array.isArray(y) && y.length === arity && y.every(number)
      )
    );
  }
  if (ref.lane === 'tuple') {
    // An array of `arity` numbers (CE-2066).
    const { element, arity } = tupleReferenceShape(ref.typeOf);
    return (
      Array.isArray(v) &&
      v.length === arity &&
      v.every(
        (y) =>
          typeof y === 'number' &&
          Number.isFinite(y) &&
          (element === 'real' || Number.isInteger(y))
      )
    );
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (ref.lane === 'integer' && !Number.isInteger(v)) return false;
  // A type alias (`type UnitInterval = real<0..1>`) is unfolded first.
  const range = asNumericRange(resolveTypeAlias(ref.typeOf));
  if (range === null) return true;
  if (range.lower !== undefined)
    if (range.lowerOpen === true ? !(v > range.lower) : !(v >= range.lower))
      return false;
  if (range.upper !== undefined)
    if (range.upperOpen === true ? !(v < range.upper) : !(v <= range.upper))
      return false;
  return true;
}

/** The type string of a reference. */
export const referenceTypeString = (t: Type): string => typeToString(t);

/** The records on the chain of the body scope of the function value `fv`
 *  (or of the value of the symbol `fv`) that hold `def`, or `undefined`. */
export function recordOfFunctionValue(
  fv: Expression,
  def: object
): Map<object, unknown> | undefined {
  const f = functionOf(fv);
  const body = f === undefined ? undefined : bodyScopeOf(f);
  return body === undefined ? undefined : activationRecordOf(def, body);
}

/** The `local` references of the compilation in progress
 *  (`withReferenceDefinitions()`): the type of each, by its definition, and
 *  their names; `undefined` when the option `references` is not in force. */
let referenceContext:
  { types: ReadonlyMap<object, Type>; names: ReadonlySet<string> } | undefined;

/** The type of the `local` reference whose definition is `def` in the
 *  compilation in progress, or `undefined` when `def` is not one. The
 *  lowering reads such a name as an input of that type, by its definition,
 *  at the entry and in the body of a function that the code calls, and
 *  does not read its value. */
export function referenceTypeOf(def: object | undefined): Type | undefined {
  return def === undefined ? undefined : referenceContext?.types.get(def);
}

/** The names of the `local` references when the option `references` is in
 *  force, or `undefined`. With the option, the lowering declines a free
 *  name whose definition is a local of a record (`isActivatedDefinition()`)
 *  and not a reference, and a free name that has the name of a reference
 *  and another definition. */
export function referencesInForce(): ReadonlySet<string> | undefined {
  return referenceContext?.names;
}

/** Run `fn` (one compilation with the option `references`) with the
 *  definitions `defs` of its `local` references, each with its type, in
 *  force (`referenceTypeOf()`, `referencesInForce()`); `defs` can be
 *  empty. */
export function withReferenceDefinitions<T>(
  defs: ReadonlyMap<object, Type>,
  names: ReadonlySet<string>,
  fn: () => T
): T {
  const saved = referenceContext;
  referenceContext = { types: defs, names };
  try {
    return fn();
  } finally {
    referenceContext = saved;
  }
}
