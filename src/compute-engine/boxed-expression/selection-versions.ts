import type { Scope } from '../global-types.js';
import { activationRecordOf, isActivatedDefinition } from './ambient-chain.js';

// A selection can suspend between reading the old list and committing its
// copy. The normal cache version is shared between activations and ignores
// an assignment of the identical object. Neither is correct for conflicts.
const watched = new WeakMap<object, WeakMap<object, object>>();

/** One token per observed binding and activation, shared by concurrent
 * readers until the next write. No activation is retained. */
export function selectionUnchanged(
  def: object,
  scope: Scope | undefined
): () => boolean {
  const slot = isActivatedDefinition(def)
    ? (activationRecordOf(def, scope) ?? def)
    : def;
  let versions = watched.get(def);
  if (!versions) watched.set(def, (versions = new WeakMap()));
  const token = versions.get(slot) ?? {};
  versions.set(slot, token);
  return () => versions.get(slot) === token;
}

export function noteSelectionWrite(def: object, activation?: object): void {
  watched.get(def)?.delete(activation ?? def);
}
