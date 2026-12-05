import type { Expression, Scope } from '../global-types.js';
import { activationValuesOf } from './ambient-chain.js';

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
 */
const EXACT_ARGUMENT_SOURCES = new WeakMap<
  Scope,
  Map<object, { source: Expression; bound: unknown }>
>();

/** Record `source` as the written argument behind the parameter `def` in
 * the call frame `frame`, whose activation holds the value bound to `def`. */
export function setExactArgumentSource(
  frame: Scope,
  def: object,
  source: Expression
): void {
  const values = activationValuesOf(frame);
  if (values === undefined || !values.has(def)) return;
  let sources = EXACT_ARGUMENT_SOURCES.get(frame);
  if (sources === undefined)
    EXACT_ARGUMENT_SOURCES.set(frame, (sources = new Map()));
  sources.set(def, { source, bound: values.get(def) });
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
 * assigned the parameter a value other than the one it was bound to. */
export function exactArgumentSourceOf(
  def: object | undefined,
  from: Scope | null | undefined
): Expression | undefined {
  if (def === undefined) return undefined;
  for (let s = from; s != null; s = s.parent) {
    const values = activationValuesOf(s);
    if (values?.has(def)) {
      const entry = EXACT_ARGUMENT_SOURCES.get(s)?.get(def);
      return entry !== undefined && values.get(def) === entry.bound
        ? entry.source
        : undefined;
    }
  }
  return undefined;
}
