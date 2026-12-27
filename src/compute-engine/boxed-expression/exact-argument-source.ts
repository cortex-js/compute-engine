import type { Expression, Scope } from '../global-types.js';
import { activationValuesOf, isActivatedDefinition } from './ambient-chain.js';
import { isTransitivelyPure } from './transitive-purity.js';
import {
  isDictionary,
  isExpression,
  isFunction,
  isNumber,
  isSymbol,
} from './type-guards.js';

/**
 * The written argument behind the activation of a user function's
 * parameter, for the exact re-read of a jump.
 *
 * `.N()` promises a correct result, and a function whose result jumps at a
 * point (`Floor`, `Round`, `Sign`, a comparison) reads the exact value of
 * an exact operand when the float of the operand is near the jump
 * (`exactRealValueOf`, `constraint-subject.ts`): the float of
 * `(25! − 1)/24!` is 25, and its floor is 24. Inside a user function the
 * operand is a parameter, bound to the approximation the caller computed,
 * and the exact value is that of the ARGUMENT the caller wrote. So the
 * application records that argument on the activation (`invoke` in
 * `function-utils.ts`, from `ApplyOptions.exactSources`), and the re-read
 * evaluates it, exactly, only when a jump needs it. The argument is
 * recorded only when it is pure and resolves the same from inside the
 * function (`exactArgumentSources`), so the re-read repeats no effect and
 * reads no parameter of the caller by name.
 *
 * Recorded on the call frame, for the static definition of the parameter:
 * the frame is the activation that holds the value of the parameter in the
 * call (`activationRecordOf()`, `ambient-chain.ts`), so a discarded frame
 * takes its entry with it.
 *
 * The entry holds the value the parameter was bound to, and it stands for
 * the parameter only while the activation still holds that value: after
 * `x := x − 10` in the body, the argument is not the value of `x`, and
 * `Floor(x)` reads the value `x` holds. An assignment stores a new value
 * object in the activation (`BoxedValueDefinition.value`), so the test is
 * one comparison of identity. An assignment that computes the new value
 * from recorded entries records the computed expression in its turn
 * (`setExactValueSource`), and so does a recursive call whose argument
 * computes from them (`exactArgumentSources`).
 *
 * A source can read a global variable (`a/200`), which the body can assign
 * before the re-read. The entry holds the value of each variable that the
 * source reads, also through the values of its variables, and stands for the
 * parameter only while each of them still holds that value: with `a := 1` in
 * the body, the argument `a/200` evaluated again is not the argument that the
 * caller passed.
 */
const EXACT_ARGUMENT_SOURCES = new WeakMap<Scope, Map<object, Entry>>();

type Entry = {
  source: Expression;
  bound: unknown;
  reads: ReadonlyArray<VariableRead> | undefined;
  /** The exact value of `source`, once `exactArgumentValueOf()` computed it,
   * and the precision of the engine at that time. */
  exact?: { value: Expression; precision: number };
};

type VariableRead = [def: { readonly value: unknown }, value: unknown];

/**
 * The variables that an evaluation of `source` reads, each with the value
 * that it holds now, and the user functions that it calls, each with its
 * definition, which an assignment replaces. `undefined` when there are none.
 *
 * The walk of `isTransitivelyPure()` finds them, also in the body of a user
 * function (`h(0)` for `h := z ↦ a + z`) and in the value of a variable. A
 * parameter or a local of a user function is not one of them: `source` reads
 * no variable of the caller's frame (`exactArgumentSources()`), and the ones
 * of a function that it calls get their values in that call.
 *
 * With `withLocals`, the parameters and the locals are included, for a
 * `source` that can read a variable of the frame in which it is written.
 */
function variableReads(
  source: Expression,
  withLocals = false
): ReadonlyArray<VariableRead> | undefined {
  if (!isFunction(source) && !isSymbol(source) && !isDictionary(source))
    return undefined;
  const visited = new Set<unknown>();
  isTransitivelyPure(source, visited);
  const reads = new Map<VariableRead[0], unknown>();
  const functions = new Set<unknown>();
  for (const e of visited) {
    if (!isExpression(e) || !(isSymbol(e) || isFunction(e))) continue;
    const called = e.operatorDefinition;
    if (called?.isUserFunctionDefinition && !functions.has(called)) {
      functions.add(called);
      const read = {
        get value() {
          return e.operatorDefinition;
        },
      };
      reads.set(read, called);
    }
    let def = e.valueDefinition;
    // A symbol that a lazy operator holds has no definition yet: `Expand(x)`
    if (def === undefined && isSymbol(e) && !e.isCanonical) {
      const held = e.engine.lookupDefinition(e.symbol);
      if (held !== undefined && 'value' in held) def = held.value;
    }
    if (def === undefined || def.isConstant) continue;
    if (!withLocals && isActivatedDefinition(def)) continue;
    reads.set(def, def.value);
  }
  return reads.size === 0 ? undefined : [...reads];
}

/** True when each variable of `reads` still holds the value it had when the
 * reads were recorded, and each user function has the same definition. */
function readsAreUnchanged(
  reads: ReadonlyArray<VariableRead> | undefined
): boolean {
  return (
    reads === undefined || reads.every(([def, value]) => def.value === value)
  );
}

/**
 * The exact expression behind a number literal that `.N()` computed, for a
 * comparison that a broadcast makes with each element of a list.
 *
 * The operand paired with each element is evaluated once, and its value goes
 * in every cell. The comparison of a cell reads the exact value of an operand
 * only when the two numbers are too near each other to decide, or when no
 * enclosure shows that the number is near the constant that it comes from
 * (`exactPairAtNearTie()` in `library/relational-operator.ts`), so the literal
 * in the cells keeps the expression that it was computed from. The exact
 * evaluation then runs at most once for all the cells.
 *
 * The key is a literal made for this purpose (`numberWithExactSource()`), so
 * a number that another expression shares has no entry.
 */
const NUMBER_SOURCES = new WeakMap<Expression, NumberEntry>();

type NumberEntry = Omit<Entry, 'bound'> & {
  /** True when `source` reads no variable and calls no function of the
   * program. A cell of a lazy list can be read after a variable or a function
   * changed, or after the call that made the list has ended: only such a
   * source then has the same value for certain. */
  isFixed: boolean;
  constant: Expression | undefined;
};

// An import of the class that has this method would be circular.
type Unshareable = { _unshared(): Expression };

/** A copy of the number literal `value` that records `source`, the expression
 * that it is the numeric value of. `constant` is this expression as written,
 * when it reads no variable. */
export function numberWithExactSource(
  value: Expression,
  source: Expression,
  { isFixed, constant }: Pick<NumberEntry, 'isFixed' | 'constant'>
): Expression {
  const copy = (value as Expression & Unshareable)._unshared();
  NUMBER_SOURCES.set(copy, {
    source,
    reads: isFixed ? undefined : variableReads(source, true),
    isFixed,
    constant,
  });
  return copy;
}

/** True when `x` is a literal made by `numberWithExactSource()`. */
export function hasExactSource(x: Expression): boolean {
  return NUMBER_SOURCES.has(x);
}

/** The constant expression that the literal `x` is the numeric value of
 * (`numberWithExactSource()`), or `undefined`. */
export function constantOfNumber(x: Expression): Expression | undefined {
  return NUMBER_SOURCES.get(x)?.constant;
}

/** The expression that the literal `x` records (`numberWithExactSource()`),
 * or `undefined` when there is none, or when a variable or a function that it
 * reads has changed. */
export function sourceOfNumber(x: Expression): Expression | undefined {
  const entry = NUMBER_SOURCES.get(x);
  return entry !== undefined && readsAreUnchanged(entry.reads)
    ? entry.source
    : undefined;
}

/**
 * The exact value of the expression that the literal `x` records
 * (`numberWithExactSource()`), computed at the first read, or `undefined` when
 * it is not known.
 *
 * When the expression is not fixed, each variable that it reads must still
 * have the same value, and each user function the same definition. The exact
 * value must also be near the number (`nearJumpTolerance()`), because a host
 * function can give another value.
 */
export function exactValueOfNumber(x: Expression): Expression | undefined {
  const entry = NUMBER_SOURCES.get(x);
  if (entry === undefined || !readsAreUnchanged(entry.reads)) return undefined;
  const value = exactValueOfEntry(entry);
  if (entry.isFixed) return value;
  const n = value.N();
  if (!isNumber(n) || !isNumber(x)) return undefined;
  // The tolerance of `nearJumpTolerance()`, whose import would be circular
  const relativeTolerance = Math.max(x.engine.tolerance, 1e-10);
  // The double of a number such as `10⁴⁰⁰` is `Infinity`: the distance is
  // computed at the working precision.
  if (!Number.isFinite(n.re) || !Number.isFinite(x.re)) {
    const distance = n.sub(x).div(x).N();
    return isNumber(distance) && Math.abs(distance.re) <= relativeTolerance
      ? value
      : undefined;
  }
  const tolerance = relativeTolerance * Math.max(1, Math.abs(x.re));
  return Math.abs(n.re - x.re) <= tolerance ? value : undefined;
}

function exactValueOfEntry(entry: Pick<Entry, 'source' | 'exact'>): Expression {
  const precision = entry.source.engine.precision;
  if (entry.exact?.precision !== precision)
    entry.exact = { value: entry.source.evaluate(), precision };
  return entry.exact.value;
}

/** Record `source` as the written argument behind the parameter `def` in
 * the call frame `frame`, whose activation holds the value bound to `def`.
 *
 * The activation then holds a copy of a number. An engine shares the literals
 * of some numbers, such as 0, and `entryOf()` sees an assignment by identity:
 * with `u` bound to the 0 of `e^{-800}`, `u := 0` stored the same literal. */
export function setExactArgumentSource(
  frame: Scope,
  def: object,
  source: Expression
): void {
  const values = activationValuesOf(frame);
  if (values === undefined || !values.has(def)) return;
  const value = values.get(def) as (Expression & Unshareable) | undefined;
  if (value !== undefined && isNumber(value))
    values.set(def, value._unshared());
  let sources = EXACT_ARGUMENT_SOURCES.get(frame);
  if (sources === undefined)
    EXACT_ARGUMENT_SOURCES.set(frame, (sources = new Map()));
  sources.set(def, {
    source,
    bound: values.get(def),
    reads: variableReads(source),
  });
}

/**
 * Record `source` as the exact expression behind the value that the
 * parameter or local `def` holds now, in the first activation on the
 * scopes from `from` that holds `def`; nothing when no activation holds
 * it (a global). The entry stands for `def` while `def` holds that value.
 * An assignment in the body records the value it wrote, computed from
 * recorded arguments (`exactSourceOfComputed` in `function-utils.ts`):
 * after `x := x − 10`, the entry of `x` is the argument minus 10.
 */
export function setExactValueSource(
  def: object,
  from: Scope | null | undefined,
  source: Expression
): void {
  for (let s = from; s != null; s = s.parent) {
    const values = activationValuesOf(s);
    if (values?.has(def)) {
      setExactArgumentSource(s, def, source);
      return;
    }
  }
}

/**
 * True when an activation on the scopes from `from` records an entry.
 *
 * A call records its written arguments under `.N()`. A call with no
 * numeric request records them too when the caller has entries: a body
 * that can iterate runs exactly, and the argument `x − 1` of its recursive
 * call is an entry computed from the caller's (`exactSourceOfComputed` in
 * `function-utils.ts`). A call frame's parent is the scope of the
 * definition, so the walk is short.
 */
export function hasExactSourceEntries(from: Scope | null | undefined): boolean {
  for (let s = from; s != null; s = s.parent)
    if (EXACT_ARGUMENT_SOURCES.has(s)) return true;
  return false;
}

/** The written argument behind the parameter `def` in the call frame that
 * the scope `from` is in, or `undefined`. `undefined` too when the body has
 * assigned the parameter a value other than the one it was bound to, or has
 * assigned a variable that the argument reads. */
export function exactArgumentSourceOf(
  def: object | undefined,
  from: Scope | null | undefined
): Expression | undefined {
  return entryOf(def, from)?.source;
}

/** The exact value of `exactArgumentSourceOf()`, or `undefined` when there is
 * no source. It is computed at the first read and kept in the entry: a
 * function that reads its argument in a loop evaluates it once. */
export function exactArgumentValueOf(
  def: object | undefined,
  from: Scope | null | undefined
): Expression | undefined {
  const entry = entryOf(def, from);
  return entry === undefined ? undefined : exactValueOfEntry(entry);
}

function entryOf(
  def: object | undefined,
  from: Scope | null | undefined
): Entry | undefined {
  if (def === undefined) return undefined;
  for (let s = from; s != null; s = s.parent) {
    const values = activationValuesOf(s);
    if (values?.has(def)) {
      const entry = EXACT_ARGUMENT_SOURCES.get(s)?.get(def);
      return entry !== undefined &&
        values.get(def) === entry.bound &&
        readsAreUnchanged(entry.reads)
        ? entry
        : undefined;
    }
  }
  return undefined;
}
