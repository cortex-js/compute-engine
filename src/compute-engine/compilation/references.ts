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
  functionValueTemplateOf,
  isActivatedDefinition,
} from '../boxed-expression/ambient-chain.js';
import { isSubtype, asNumericRange } from '../../common/type/subtype.js';
import { typeToString } from '../../common/type/serialize.js';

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

export type ReferenceLane = 'real' | 'integer' | 'boolean' | 'color';

/** The lane that the code reads a value of the type `t` as, when it is a
 *  reference lane. */
export function referenceLane(t: Type): ReferenceLane | undefined {
  if (t === 'never' || t === 'nothing') return undefined;
  if (isSubtype(t, 'boolean')) return 'boolean';
  if (isSubtype(t, 'integer')) return 'integer';
  if (isSubtype(t, 'real')) return 'real';
  if (isSubtype(t, 'color')) return 'color';
  return undefined;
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

/**
 * The `local` references that a compilation of `expr` reads, or the reason
 * of a decline (section 5.1 of the design note). The function values read
 * are the function literals and values that the compilation reaches from
 * `expr`, through the graph that the option `inputs` follows
 * (`reachedInputDefinitions()` of `vars-inputs.ts`): the operands, the
 * value of each name, the body of each user function called, the values of
 * a dictionary and the slots of an object. A local of such a function is a
 * name whose definition a record on the chain of the scopes of its body
 * holds (`activationRecordOf()`). A local whose type has no reference lane
 * (`referenceLane()`) is not a reference: it keeps the rule of a
 * compilation without the option, but when `expr` is the function that
 * reads it (the root form), the compilation declines: its value would be
 * put in the code, and no name of `symbolDeps` tells a host that reuses the
 * code with another function value of the literal.
 */
export function localReferences(
  expr: Expression
): LocalReference[] | { decline: string } {
  const sources: Expression[] = [];
  const seen = new Set<object>();
  // The definitions that the occurrences of each name read, bound or free,
  // in `expr` and in the function values reached (`null`: no definition).
  const definitionsOf = new Map<string, Set<object | null>>();
  const visit = (x: Expression | undefined): void => {
    if (x === undefined || seen.has(x) || isNumber(x)) return;
    seen.add(x);
    if (isFunction(x, 'Function')) sources.push(x);
    if (isSymbol(x)) {
      let defs = definitionsOf.get(x.symbol);
      if (defs === undefined) definitionsOf.set(x.symbol, (defs = new Set()));
      defs.add(x.valueDefinition ?? null);
    }
    if (isDictionary(x)) for (const v of x.values) visit(v);
    if (isObject(x)) for (const v of x._slots.values()) visit(v);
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
      for (const y of x.ops) visit(y);
    }
  };
  visit(expr);

  const found = new Map<BoxedValueDefinition, LocalReference>();
  // The names that the function values write: the target of a write is
  // not always bound to the definition of the local (a held name).
  const written = new Set<string>();
  // A local read in two records (two function values of one literal, made
  // by two runs), and a local of the root form with no reference lane.
  let twoRecords: string | undefined;
  let unread: string | undefined;
  for (const f of sources) {
    const from = bodyScopeOf(f);
    if (from === undefined) continue;
    const root = f === expr;
    const walked = new Set<Expression>();
    const walk = (x: Expression): void => {
      if (walked.has(x)) return;
      walked.add(x);
      if (isFunction(x)) {
        const target = x.ops[0];
        if (WRITES.has(x.operator) && isSymbol(target))
          written.add(target.symbol);
        for (const op of x.ops) walk(op);
        return;
      }
      if (!isSymbol(x) || !x.isCanonical) return;
      const def = x.valueDefinition;
      if (def === undefined || !isActivatedDefinition(def)) return;
      const record = activationRecordOf(def, from);
      if (record === undefined) return;
      const known = found.get(def);
      if (known !== undefined) {
        if (known.record !== record) twoRecords ??= x.symbol;
        return;
      }
      let type = def.type.type;
      let lane = referenceLane(type);
      // A local of a wider type that holds a real number (`let turn = t / 10`
      // is a `number`) is a `real` reference: a later value that is not a
      // real fails the check of `readReferences()`.
      if (lane === undefined && isSubtype('real', type)) {
        const v = record.get(def) as Expression | undefined;
        if (v !== undefined && isSubtype(v.type.type, 'real'))
          [lane, type] = ['real', 'real'];
      }
      if (lane === undefined) {
        if (root)
          unread ??= `${x.symbol} of type ${typeToString(def.type.type)}`;
        return;
      }
      found.set(def, { name: x.symbol, definition: def, record, lane, type });
    };
    if (isFunction(f)) walk(f.ops[0]);
  }

  if (twoRecords !== undefined)
    return {
      decline: `the local ${twoRecords} is read in two records of function values (two values of one function literal)`,
    };
  if (unread !== undefined)
    return {
      decline: `the function reads the local ${unread}, which is not of the type real, integer, boolean or color of a reference`,
    };
  const refs = [...found.values()];
  const byName = new Map<string, LocalReference>();
  for (const r of refs) {
    const other = byName.get(r.name);
    if (other !== undefined)
      return {
        decline: `two references named ${r.name} have two definitions`,
      };
    byName.set(r.name, r);
  }
  // `readReferences()` reads every local from the chain of the scopes of
  // one function value. The locals of one function value can be in several
  // records (a local of a block and one of a block inside it, a variable of
  // a loop); those of two function values with two chains cannot be read
  // from one of them.
  const oneChain = sources.some((f) => {
    const from = bodyScopeOf(f);
    return (
      from !== undefined &&
      refs.every((r) => activationRecordOf(r.definition, from) === r.record)
    );
  });
  if (refs.length > 0 && !oneChain)
    return {
      decline: `the locals ${refs.map((r) => r.name).join(', ')} belong to the records of more than one function value (one function value is read at a run)`,
    };
  const write = refs.find((r) => written.has(r.name));
  if (write !== undefined)
    return {
      decline: `the code writes the local ${write.name} of a function value (a reference is read only; apply the function value on the interpreter)`,
    };
  // A reference is an input of the code read by its name: another
  // occurrence of the name that reads another variable would read it too.
  const shadowed = refs.find((r) =>
    [...(definitionsOf.get(r.name) ?? [])].some((d) => d !== r.definition)
  );
  if (shadowed !== undefined)
    return {
      decline: `the name ${shadowed.name} is the local of a function value and another variable`,
    };
  return refs;
}

/** Whether `v`, the value of the local of `ref` as the code reads it
 *  (`readAssigned()` of `print-js.ts`), is of the type of the reference: a
 *  boolean, a colour object, a finite number (an integer for `integer`)
 *  within the range of a ranged type. */
export function checkedReferenceValue(
  ref: { readonly lane: ReferenceLane; readonly typeOf: Type },
  v: unknown
): boolean {
  if (ref.lane === 'boolean') return typeof v === 'boolean';
  if (ref.lane === 'color') return typeof v === 'object' && v !== null;
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (ref.lane === 'integer' && !Number.isInteger(v)) return false;
  const range = asNumericRange(ref.typeOf);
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

/** The definitions of the `local` references of the compilation in
 *  progress, each with the type that the code reads it as
 *  (`withReferenceDefinitions()`), or `undefined`. */
let referenceDefinitions: ReadonlyMap<object, Type> | undefined;

/** The type of the `local` reference whose definition is `def` in the
 *  compilation in progress, or `undefined` when `def` is not one. The
 *  lowering reads such a name as an input of that type, also in the body
 *  of a function that the code calls, and does not read its value. */
export function referenceTypeOf(def: object | undefined): Type | undefined {
  return def === undefined ? undefined : referenceDefinitions?.get(def);
}

/** Run `fn` (one compilation) with the definitions `defs` of its `local`
 *  references, each with its type, in force (`referenceTypeOf()`). */
export function withReferenceDefinitions<T>(
  defs: ReadonlyMap<object, Type>,
  fn: () => T
): T {
  const saved = referenceDefinitions;
  referenceDefinitions = defs;
  try {
    return fn();
  } finally {
    referenceDefinitions = saved;
  }
}
