import type { Expression } from '../global-types.js';
import { isActivatedDefinition } from './ambient-chain.js';
import { isTransitivelyPure } from './transitive-purity.js';
import {
  isDictionary,
  isExpression,
  isFunction,
  isNumber,
  isSymbol,
} from './type-guards.js';

type Entry = {
  source: Expression;
  reads: ReadonlyArray<VariableRead> | undefined;
  /** The exact value of `source`, once `exactValueOfNumber()` computed it, and
   * the precision of the engine at that time. */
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

type NumberEntry = Entry & {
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
