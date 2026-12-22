/**
 * The bindings of a scope that can hold many names: the system scope, the
 * global scope, a scope pushed by `ce.pushScope()` and a scope made by
 * `ce.createScope()`.
 *
 * It is a `Map` that also keeps the set of its names that the standard
 * library binds too ({@link namesAlsoIn}). Only such a name can shadow a
 * library name, and the symbolic code asks for the shadowed names at each
 * derivative, integral, limit and series, so that question must not read
 * every name of the program.
 *
 * The set is kept up to date in `set()`, `delete()` and `clear()`, because
 * the engine writes the map of a scope directly in many places.
 *
 * This module imports nothing, so that every layer can use it.
 */
export class ScopeBindings<Binding> extends Map<string, Binding> {
  /** The number of times that a name that was not bound was added. While it
   * is the same, this map binds no name that it did not bind before. */
  private _additions = 0;

  /** The map that `_shared` was computed from, and its `_additions` then */
  private _other: ScopeBindings<unknown> | undefined;
  private _otherAdditions = 0;

  /** The names of this map that `_other` binds too */
  private _shared: Set<string> | undefined;

  set(name: string, binding: Binding): this {
    const size = this.size;
    super.set(name, binding);
    if (this.size !== size) {
      this._additions += 1;
      if (this._other?.has(name)) this._shared!.add(name);
    }
    return this;
  }

  delete(name: string): boolean {
    this._shared?.delete(name);
    return super.delete(name);
  }

  clear(): void {
    this._shared?.clear();
    super.clear();
  }

  /**
   * The names of this map that `other`, the bindings of the system scope,
   * binds too. The first call reads every name of this map. A later call
   * with the same `other` reads none, unless a name was added to `other`
   * since. A name that was removed from `other` can still be in the result.
   */
  namesAlsoIn(other: ScopeBindings<unknown>): ReadonlySet<string> {
    if (
      this._shared === undefined ||
      this._other !== other ||
      this._otherAdditions !== other._additions
    ) {
      const shared = new Set<string>();
      for (const name of this.keys()) if (other.has(name)) shared.add(name);
      this._shared = shared;
      this._other = other;
      this._otherAdditions = other._additions;
    }
    return this._shared;
  }
}
