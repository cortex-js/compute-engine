/**
 * The derivations of an effect set in progress, for the memos that keep
 * one (`_makeLiteralEffectsDeriver()`, `boxed-operator-definition.ts`;
 * `makeDispatcherDeriver()`, `engine-protocols.ts`).
 *
 * The effect computations that can recurse answer a request for a
 * computation that is still in progress with a partial answer, to break the
 * cycle: a derivation gives its last set, a protocol accessor or a
 * qualified protocol call gives no effect, a scan of the called parameters
 * gives none. A derivation that started after the computation in progress
 * read that answer, directly or through the result of another computation:
 * its result depends on what was in progress when it ran. A derivation that
 * started before it does not depend on the partial answer in this way: a
 * new derivation of it starts the same computations, and they read the same
 * partial answers.
 *
 * The partial answer of a derivation is its last set, which does not change
 * until the derivation ends. So a result that read only partial answers of
 * derivations is exact as long as the youngest of them is in progress, and
 * a memo can serve it until then (`EffectsDerivation.cut`). A memo does not
 * keep a result that read the partial answer of another computation.
 */

/** A derivation in progress. */
export type EffectsDerivation = {
  /** The order of its start among the computations that can give a
   * partial answer (`startEffectsComputation()`). */
  readonly start: number;
  /** The partial answers that it read of computations that started before
   * it: `undefined` for none, the youngest of those computations when each
   * one is a derivation, `'lasting'` otherwise. */
  cut: EffectsDerivation | 'lasting' | undefined;
  /** True when the derivation has ended. */
  ended: boolean;
};

let lastStart = 0;

/** The derivations in progress, innermost last: their starts increase. */
const derivations: EffectsDerivation[] = [];

/** The start of a computation that can give a partial answer while it is in
 * progress: pass it to {@link notePartialEffects} when it gives one. */
export function startEffectsComputation(): number {
  lastStart += 1;
  return lastStart;
}

/** The number of derivations started: a test reads it to count work
 * (CE-3192). */
let derivationCount = 0;

/** See {@link derivationCount}. @internal */
export function effectsDerivationCount(): number {
  return derivationCount;
}

/** Start a derivation. End it with {@link endEffectsDerivation}, in a
 * `finally`. A memo of another effect computation (the effects of a
 * qualified protocol call or of a protocol accessor) starts one with
 * `counted` false, to learn in `cut` whether its result read a partial
 * answer of an older computation. */
export function beginEffectsDerivation(counted = true): EffectsDerivation {
  if (counted) derivationCount += 1;
  const derivation: EffectsDerivation = {
    start: startEffectsComputation(),
    cut: undefined,
    ended: false,
  };
  derivations.push(derivation);
  return derivation;
}

/** End `derivation`, and every derivation that started after it and is
 * still in progress (none, when each one ends in a `finally`). */
export function endEffectsDerivation(derivation: EffectsDerivation): void {
  const at = derivations.lastIndexOf(derivation);
  if (at < 0) return;
  for (let k = at; k < derivations.length; k++) derivations[k].ended = true;
  derivations.length = at;
}

/** A computation in progress gave a partial answer: `from` is the
 * derivation, or the start of another computation. Every derivation that
 * started after it read the answer. */
export function notePartialEffects(from: EffectsDerivation | number): void {
  const start = typeof from === 'number' ? from : from.start;
  for (let k = derivations.length - 1; k >= 0; k--) {
    const derivation = derivations[k];
    if (derivation.start <= start) return;
    const cut = derivation.cut;
    if (typeof from === 'number') derivation.cut = 'lasting';
    else if (cut === undefined || (cut !== 'lasting' && cut.start < start))
      derivation.cut = from;
  }
}
