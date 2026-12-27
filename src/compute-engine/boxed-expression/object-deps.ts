/**
 * The **per-object version dependency channel**: how a cache entry remembers
 * which mutable objects its value was derived from, and how it finds out that
 * one of them has changed.
 *
 * An object's fields can change in place, but a field READ is a pure load —
 * stores write already-evaluated values, so reading one runs no code and
 * evaluates nothing. That is what makes the object's version counter a
 * SUFFICIENT dependency: a cached result that read `p.age` is valid exactly
 * while `p._version` is still what it was at read time. Nothing else about
 * `p` needs recording, and stores to unrelated objects invalidate nothing.
 * (Spec: `docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "A store writes the
 * evaluated value" and "Changing a field is an effect".)
 *
 * ## The collector protocol
 *
 * Collection is **stack-scoped**, not a single ambient slot. Every
 * cache-backed computation that can read fields pushes a collector for its
 * dynamic extent, and every field read reports to EVERY collector on the
 * stack, not just the innermost one: an outer entry's dependency set must
 * include everything its callees read, or the outer entry outlives the inner
 * one's invalidation.
 *
 * A cache **hit** performs no reads at all, so the hit path has to put back
 * what the computation would have collected: {@link mergeObjectDeps} folds the
 * hit entry's own (already validated) dependencies into every enclosing
 * collector. Without that step an outer computation that hits an inner entry
 * commits with an empty dependency set and then serves stale data after a
 * store — the one hole this protocol exists to close, and the reason each
 * wired cache family carries a nested hit → store → re-hit test.
 *
 * A computation that does not settle — a cycle-guard fail-closed answer, a
 * rollback-frame abort, a thrown evaluation — commits neither its value nor
 * its dependencies: the collector is popped and discarded, mirroring the
 * refusal the lazy-collection memo already applies to cycle-tainted results.
 *
 * ## Entry representation
 *
 * `Array<[DepRef, number]>` — the object read, and its version at read
 * time. The reference to an object of the host is **weak** because a
 * dependency edge must not keep such an object alive (ruling B12: "the
 * engine must not secretly keep objects alive"). The token of a read of a
 * unit environment, an object of the engine, is held strongly
 * ({@link DepRef}). A weak reference that has since been collected
 * invalidates the entry conservatively, since there is no longer any way to
 * check its version. Duplicate reads of one object coalesce to the LOWEST
 * version seen (equivalently: first read wins — any later bump already
 * invalidates).
 *
 * The dependency edge is only half of B12/B3. The other half is a payload
 * rule enforced at each cache's commit point rather than here: **a cache
 * payload that transitively contains an object is not memoized at all**
 * (`containsObject()` in `object-walk.ts`), because a weak dependency edge
 * says nothing about a cached VALUE that itself holds the object strongly.
 *
 * ## The cache inventory (ruling B3)
 *
 * The acceptance criterion for objects is an invariant over EVERY cache, not
 * over the ones that happened to come to mind: *no cache serves a value
 * derived from an object field without validating that object's version.*
 *
 * A field store reports an `object-store` state event, and that event advances
 * no engine axis — not `any`, not `semantic`, not `world`, not `callable`
 * (ruled 2026-08-15; the `object-store` row of `axisMaskOf` in
 * `engine-configuration-lifecycle.ts` carries the argument, and
 * `docs/TYPE-SYSTEM.md` the fork it
 * settles). So a cache that only checks a generation is blind to mutation by
 * construction, and "we forgot one" is indistinguishable from "the engine
 * returns stale answers". Widening the mask would not have rescued a forgotten
 * family either: an object is `isConstant`, so a field-reading node can take a
 * generation-INDEPENDENT cache key that no axis bump reaches — the
 * lazy-collection evaluate memo still selects one
 * (`BoxedFunction._lazyCollectionMemoKey`). This channel is load-bearing, not
 * a refinement.
 *
 * The disposition of each family is recorded at its own site; this is the
 * index. Each wired family carries an adversarial evaluate → store →
 * re-evaluate test (`test/compute-engine/evaluation/object-caching.test.ts`), which is the
 * inventory's only empirical proof; `CE_OBJECT_STORE_BUMPS_ANY` makes every
 * store advance `any` so that a suspected staleness bug in the field can be
 * bisected to a missing family in one run.
 *
 * RECORDING DEPENDENCIES (they can be object-derived, and they validate):
 * - `cachedValue()` (`cache.ts`) and therefore every slot that goes through
 *   it: `BoxedFunction._sgn`, `._type` (including its bypassing fast path,
 *   which repeats the two duties inline), `._eagerSource`.
 * - The lazy-collection evaluate memo, `BoxedFunction._value`.
 * - The collection element memo (`collection-element-memo.ts`) and the
 *   collection-facet memo (`BoxedFunction._facetMemo`).
 *
 * EXCLUDED, each for a stated reason:
 * - `BoxedFunction._effects` and the operator-definition/dispatcher effect
 *   derivers: effects are derived from declarations and bodies without
 *   evaluating anything, so they cannot reach a field read.
 * - Simplify has no cache at all; the rule caches (`rules.ts`,
 *   `rule-index.ts`) and the match plan cache (`match-dispatch.ts`) hold
 *   structural classifications, never evaluated values.
 * - Serialization and display memoize nothing for objects, by construction —
 *   `.json`, `toString` and AsciiMath each walk the live slots afresh, because
 *   a frozen serialization of a mutable value goes stale at the next store.
 * - Compiled artifacts (`map-auto-compile.ts`, and the compiled probes
 *   elsewhere): objects have no compiled representation, so a body that reads
 *   or constructs one fails to compile and no artifact exists to cache.
 * - `EngineCacheStore` (`engine-cache.ts`), the one engine-global strong
 *   retainer: nothing routed through it is ever built from a user value.
 * - `cachedValueAsync()`: no callers, and an `await` breaks the collector's
 *   extent — see its own note. `BoxedFunction`'s async lazy-collection memo
 *   has the same problem and solves it by sampling {@link objectReadCount}
 *   and refusing to store if any field was read while it ran.
 *
 * @module
 */

/**
 * What a dependency records of an object: its version counter. An object
 * (`ObjectInterface._version`) is one; so are the environment of a binding
 * unit and the current lexical scope of an engine (`binding-unit.ts`), whose
 * versions move at a write in the environment and at a change of scope. The
 * type is structural so that this module imports no engine module.
 */
export type VersionedObject = {
  readonly _version: number;
  /** True for an object whose version is what a read finds in the current
   * context, not a counter: the read of an entry of a unit environment
   * (`UnitReadToken`, `binding-unit.ts`). See {@link stampObjectDepsAtEnd}. */
  readonly _readAgainAtEnd?: boolean;
  /** For such a read, its version in the environment of the occurrence, without
   * the operation in progress. See {@link stampObjectDepsOutsideOperation}. */
  readonly _versionOutsideOperation?: number;
  /** The reference that a dependency on the object keeps, when the object
   * gives one: a dependency on it then allocates none. A token of
   * `binding-unit.ts` is its own reference ({@link DepRef}), held strongly. */
  readonly _ref?: DepRef;
};

/**
 * The reference that a dependency keeps to the object it read: a `WeakRef`
 * for an object of the host, or the object itself, whose `deref()` returns
 * it, for a token of a read of a unit environment (`UnitReadToken`,
 * `binding-unit.ts`).
 *
 * A token is made at each read of a new occurrence, and its version is
 * checked at each reuse of a cached value. The creation of a `WeakRef` and
 * each `deref()` that returns its target add the target to the kept list of
 * the agent (`AddToKeptObjects`, ECMA-262), which is emptied only at the end
 * of the job. A `WeakRef` per token would keep every token of a long
 * synchronous computation, with its environment and its key, until that
 * computation returns.
 *
 * Held strongly, a token lives as long as the record that read it. A record
 * lives on the expression or the definition whose value it caches, and the
 * reads that it records are reads of the occurrences of that holder: the
 * holder already reaches their environments and their keys. A record that
 * `mergeObjectDeps()` copies into an enclosing computation can also hold the
 * token of an intermediate expression, and keeps that environment and that
 * key as long as the record lives. The key can be a value definition, whose
 * value can hold a value of the host: the test
 * `unit-read-token-lifetime.test.ts` checks that the values of a popped
 * scope are still collected.
 */
export type DepRef = { deref(): VersionedObject | undefined };

/** One recorded read: a reference to the object ({@link DepRef}), and its
 * version at read time. For an object read again at the end of the
 * computation (`VersionedObject._readAgainAtEnd`), in a record that asks for
 * it ({@link stampObjectDepsAtEnd}), the third item is its version then. */
export type ObjectDep = [
  ref: DepRef,
  version: number,
  end?: number,
  /** True for a read that found what the computation itself wrote before it
   * (see {@link OwnWrites}): not a condition of the validity of the entry. */
  own?: boolean,
  /** The version of the read outside the operation, in a record that asks for
   * it ({@link stampObjectDepsOutsideOperation}). `NaN` when the pieces of the
   * computation found several. */
  outside?: number,
];

/**
 * True when a read of `obj` finds now a state that the computation of the
 * collector wrote itself (`WalkUnitWrites`, `binding-unit.ts`).
 *
 * Such a read depends on nothing outside the computation: the write before
 * it follows from the reads before the write, which are recorded. The
 * computation, run again from the state of these reads, makes the same write
 * and finds the same state. Recorded as a condition, it would make the entry
 * outdated as soon as the written state is gone: the environment of an
 * operation, and the types written in it, end with the operation.
 */
export type OwnWrites = (obj: VersionedObject) => boolean;

/** The dependency set of one cache entry. An entry with no object reads
 * carries `undefined` rather than an empty array, so the overwhelmingly
 * common case costs one property and no allocation. */
export type ObjectDeps = ObjectDep[];

/**
 * The collector stack — outermost first. Module-level rather than
 * engine-level on purpose: the stack tracks a DYNAMIC EXTENT of the host call
 * stack, which is per-process, and an evaluation nested inside another
 * engine's evaluation must still report outward. Entries are plain arrays of
 * weak references, so the stack retains nothing between computations (it is
 * empty whenever no cache-backed computation is running).
 */
const _collectors: ObjectDeps[] = [];

/** For each open collector, the entry of each live object in it, made at
 * the first read that the collector records. The maps hold the objects
 * only while their collector is open. */
const _collectorIndexes: (Map<VersionedObject, ObjectDep> | undefined)[] = [];

/** For each open collector, the test of the reads that find a write of its
 * own computation, when the caller gave one. */
const _collectorOwnWrites: (OwnWrites | undefined)[] = [];

/**
 * How many field reads have happened in this process, ever. Monotonic, and
 * only ever compared before/after a computation — the same shape as
 * `cycleDetectionCount()` in `cycle-guard.ts`, and used for the same purpose:
 * a computation that CANNOT bracket a collector around itself (an `async` one,
 * whose extent is broken by every `await`) samples this counter instead and
 * refuses to cache its result if it moved. That is fail-closed — an unrelated
 * interleaved read also suppresses the entry — never a wrong entry.
 */
let _objectReads = 0;

/** See {@link _objectReads}. */
export function objectReadCount(): number {
  return _objectReads;
}

/**
 * Set the count of field reads back to `count`, a value of
 * {@link objectReadCount} sampled earlier in the same synchronous step: the
 * reads made since then are not counted. The caller states why no value that a
 * cache keeps depends on them. An open collector still has them.
 */
export function takeBackObjectReads(count: number): void {
  _objectReads = count;
}

/**
 * Has any object been constructed in this process at all?
 *
 * The payload rule ("a cache payload that transitively contains an object is
 * not memoized") is enforced with a structural walk of the payload at every
 * cache commit point, and that walk is O(size of the payload) — a memoized
 * 10,000-element collection would be re-walked on every fill. In a session
 * that has never constructed an object the answer is `false` by construction,
 * so this flag turns the whole walk into one boolean check for the
 * overwhelming majority of workloads. It is process-wide and one-way: it never
 * goes back to `false`, so it can never mask a real containment.
 */
let _objectsExist = false;

/** The engines that have constructed at least one object. Per-ENGINE, unlike
 * {@link _objectsExist}, and the two are not interchangeable:
 *
 * - {@link anyObjectExists} gates pure OPTIMIZATIONS (skipping a containment
 *   walk, skipping a foreign-engine scan). Being process-wide only makes
 *   those conservative once any object exists anywhere — never wrong.
 * - {@link engineHasObjects} gates a BEHAVIOUR: `cachedValue`'s refusal to
 *   commit a computation that consumed a provisional re-entrant answer.
 *   Process-wide leakage there is a real defect, not conservatism: one
 *   object built in one engine permanently stopped re-entrant nodes from
 *   caching in EVERY engine in the process, including engines that never
 *   see an object. Found 2026-08-14 by bisecting an intermittent numeric
 *   disagreement in `definition-order.test.ts` down to "shares a jest
 *   worker with a suite that constructs an object"; the same leak degrades
 *   a real session permanently after its first object.
 *
 * A `WeakSet` so an engine is not retained by this module (ruling B12). */
const _enginesWithObjects = new WeakSet<object>();

/** Called once per constructed object, from `BoxedObject`'s constructor. */
export function noteObjectConstructed(engine: object): void {
  _objectsExist = true;
  _enginesWithObjects.add(engine);
}

/** See {@link _objectsExist} — process-wide, for optimization gates only. */
export function anyObjectExists(): boolean {
  return _objectsExist;
}

/** Has THIS engine ever constructed an object? The gate for anything whose
 * behaviour (not merely its cost) depends on objects being in play. */
export function engineHasObjects(engine: object): boolean {
  return _enginesWithObjects.has(engine);
}

/** Open a collector for the computation that is about to run. Every caller
 * MUST pair this with exactly one {@link endObjectDeps}, in a `finally`.
 * With `ownWrites`, a read that finds a write of the computation itself is
 * not a condition of the validity of its entry ({@link OwnWrites}). */
export function beginObjectDeps(ownWrites?: OwnWrites): void {
  _collectors.push([]);
  _collectorOwnWrites.push(ownWrites);
  _collectorIndexes.push(undefined);
}

/**
 * Close the innermost collector and return what it gathered, or `undefined`
 * when nothing was read. A caller that is ABORTING (the computation did not
 * settle) calls this too and simply discards the result — the pop is what
 * matters, and discarding is how "a provisional or failed computation commits
 * no dependencies" is spelled.
 */
export function endObjectDeps(): ObjectDeps | undefined {
  const deps = _collectors.pop();
  _collectorIndexes.pop();
  _collectorOwnWrites.pop();
  return deps === undefined || deps.length === 0 ? undefined : deps;
}

/**
 * For a record whose dependencies are read after its computation (the
 * record of a derivative, `withDerivativeMemo()` in `library/calculus.ts`):
 * give each object of `deps` that is read again at the end
 * (`VersionedObject._readAgainAtEnd`) its version now, as the third item of
 * its dependency. The record is then valid when the read finds the version
 * of its first read or this one ({@link objectDepsValid}).
 *
 * The read of an entry of a unit environment can find an entry that the
 * computation itself wrote after its first read (a requirement in the
 * environment of the operation), and a later read through a symbol of the
 * result finds that entry after the operation ended. The computation, run
 * again from the state of the first read, makes the same writes and leaves
 * this state. A cache whose value must be the one that a new computation
 * gives from the current state does not call this function: it keeps the
 * first version only.
 *
 * `ownWrites` is the test that the collector had. A read of a write of the
 * computation (`own`) gets its version now only when that is a write of the
 * computation too: at the end of a trial, the read can find again what
 * something else wrote, and that is not a state that the computation made.
 */
export function stampObjectDepsAtEnd(
  deps: ObjectDeps | undefined,
  ownWrites?: OwnWrites
): void {
  if (deps === undefined) return;
  for (const dep of deps) {
    const obj = dep[0].deref();
    if (obj?._readAgainAtEnd !== true) continue;
    if (dep[3] === true && ownWrites?.(obj) !== true) continue;
    dep[2] = obj._version;
  }
}

/**
 * For the record of the elements of an impure collection: give each read of an
 * entry of a unit environment its version in the environment of the occurrence,
 * without the operation in progress. The record is then also valid while that
 * version stays the same ({@link objectDepsValid}).
 *
 * An operation can write a type before the elements are computed. When `L` and
 * `M` map one function that integrates over `x`, the walk of `L` in
 * `[Sum(L), Sum(M)]` requires that `x` is a number, and the elements of `M` are
 * computed with that type. The next operation reads `L` from its memo and
 * writes no type. The elements of `M` must stay valid there, because one
 * collection has one set of random draws (`docs/RANDOMNESS-MODEL.md`, "One
 * instance, one draw set"). A list and its numeric form
 * (`lazyMapNumericApproximation()`) share a function in this way. For the same
 * reason, a type that another part of the reader requires of the name (`x + 1`
 * in `[Sum(M), x + 1]`) is not a condition.
 *
 * An element can then have the form that it has with the type written by
 * another operation. A pure collection does not use this: its elements are
 * computed again, with the types of the operation that reads them.
 */
export function stampObjectDepsOutsideOperation(
  deps: ObjectDeps | undefined
): void {
  if (deps === undefined) return;
  for (const dep of deps) {
    if (dep[3] === true) continue;
    dep[4] = dep[0].deref()?._versionOutsideOperation;
  }
}

/**
 * Report a field read of `obj`, whose version was `version` at the moment of
 * the read, to every collector currently open from the index `fromCollector`
 * on: a collector opened before `obj` was made does not record it (the
 * environment of a function literal being boxed, `ParameterRecord`).
 *
 * This is called from `BoxedObject._field()`, the engine's hottest object
 * path, so the no-collector case — no cache-backed computation is running, by
 * far the common case — is one counter increment and a single length check,
 * with no allocation and no iteration.
 */
export function recordObjectRead(
  obj: VersionedObject,
  version: number,
  fromCollector = 0
): void {
  _objectReads += 1;
  if (_collectors.length === 0) return;
  for (let i = fromCollector; i < _collectors.length; i++)
    collect(i, obj, version);
}

/** Add one read to the open collector of index `i`, as {@link addDep} adds
 * it to a dependency set: a repeat read of an object keeps the lowest
 * version seen, or the version of the first read for an object read again
 * at the end. */
function collect(i: number, obj: VersionedObject, version: number): void {
  let index = _collectorIndexes[i];
  if (index === undefined) _collectorIndexes[i] = index = new Map();
  const dep = index.get(obj);
  if (dep !== undefined) {
    if (dep[3] === true && _collectorOwnWrites[i]?.(obj) !== true) {
      // This read finds something else than a write of the computation: it is
      // the first one that the entry depends on.
      dep[1] = version;
      dep[3] = undefined;
    } else if (version < dep[1] && obj._readAgainAtEnd !== true)
      dep[1] = version;
    return;
  }
  const added: ObjectDep = [obj._ref ?? new WeakRef(obj), version];
  if (_collectorOwnWrites[i]?.(obj) === true) added[3] = true;
  _collectors[i].push(added);
  index.set(obj, added);
}

/**
 * True when no collector is open. A caller whose record of a read needs a
 * lookup of the object to report (`readUnitEntry()`, `binding-unit.ts`)
 * tests this first, counts the read ({@link countObjectRead}) and skips the
 * lookup.
 */
export function noObjectDepsCollector(): boolean {
  return _collectors.length === 0;
}

/** Count one read with no object to report: what {@link recordObjectRead}
 * does when no collector is open. */
export function countObjectRead(): void {
  _objectReads += 1;
}

/**
 * Fold the dependencies of a cache entry that was just SERVED into every
 * enclosing collector.
 *
 * A hit reads nothing, so without this the enclosing computation would commit
 * as if the hit value had no dependencies, and would keep serving it after a
 * store invalidated the entry it came from. Callers must validate the entry
 * (see {@link objectDepsValid}) before serving it and before merging.
 */
export function mergeObjectDeps(deps: ObjectDeps | undefined): void {
  if (deps === undefined || _collectors.length === 0) return;
  for (const dep of deps) {
    const [ref, version, end, own, outside] = dep;
    // The reads before the write of the computation stand for this one.
    if (own === true) continue;
    const obj = ref.deref();
    if (obj === undefined) {
      // A dead reference cannot be matched against anything, so it is pushed
      // through verbatim: it must go on invalidating every entry that
      // inherits it, exactly as it invalidates the entry it came from.
      for (const c of _collectors) c.push([ref, version]);
      continue;
    }
    // An entry with two versions (`stampObjectDepsAtEnd()`) was served
    // because the read finds one of them now: that version is what the
    // enclosing computation read. The same applies to an entry with a version
    // outside the operation. An entry with one version was served because the
    // read finds that version (the caller validated it).
    const read =
      end !== undefined || outside !== undefined ? obj._version : version;
    for (let i = 0; i < _collectors.length; i++) collect(i, obj, read);
  }
}

/**
 * Fold `more` into `into`, coalescing repeats the same way a collector does,
 * and return the combined set (`undefined` when both sides are empty).
 *
 * For a computation whose extent is CHOPPED INTO PIECES — a generator that
 * yields between element pulls, so that a single collector cannot span it —
 * one collector is opened per piece and the pieces are accumulated here. The
 * pieces belong to one cache entry, so the union is exactly the entry's
 * dependency set.
 *
 * A piece can be stamped at its end (`stampObjectDepsAtEnd()`). When a later
 * piece reads the object at the version that the pieces before it read or
 * left, the union has the version that the later piece left. When it reads
 * another version, something else wrote the object between the two pieces:
 * they were computed from two states, so the union is valid for none.
 *
 * A read that found a write of the computation itself (`own`) stays one in the
 * union, unless a piece reads the object as something else left it: that read
 * is then the one that the union depends on.
 *
 * The version outside the operation (`stampObjectDepsOutsideOperation()`) is
 * kept only when the pieces found the same one. The union is then valid through
 * it, also when the reader wrote a type between two pieces: the elements of an
 * impure collection are its set of draws, whatever types they were computed with.
 */
export function accumulateObjectDeps(
  into: ObjectDeps | undefined,
  more: ObjectDeps | undefined
): ObjectDeps | undefined {
  if (more === undefined) return into;
  if (into === undefined) return more;
  for (const [ref, version, end, own, outside] of more) {
    const obj = ref.deref();
    if (obj === undefined) {
      into.push([ref, version]);
      continue;
    }
    const size = into.length;
    const dep = addDep(into, obj, version);
    if (into.length > size) {
      dep[3] = own;
      dep[4] = outside;
    } else if (own === true) {
      // Adds no condition: only the state that the piece wrote and left. A
      // union that is valid for no state of the operation (`NaN`, below) stays so.
      if (end !== undefined && !Number.isNaN(dep[1])) dep[2] = end;
      continue;
    } else if (dep[3] === true) {
      // The first read that is not of a write of the computation, as in
      // `collect()`.
      dep[1] = version;
      dep[2] = end;
      dep[3] = undefined;
      dep[4] = outside;
      continue;
    } else if (dep[4] !== outside) dep[4] = NaN;
    if (end === undefined) continue;
    if (into.length > size) dep[2] = end;
    else if (dep[2] !== undefined) {
      if (version === dep[1] || version === dep[2]) dep[2] = end;
      else dep[1] = dep[2] = NaN;
    }
  }
  return into;
}

/**
 * Is a cache entry with these dependencies still valid?
 *
 * Every recorded reference must still deref AND still carry the version that
 * was stamped (or its version at the end of the computation, in a record
 * that keeps it: see {@link stampObjectDepsAtEnd}; or its version outside the
 * operation: see {@link stampObjectDepsOutsideOperation}). A reference that has
 * been collected fails conservatively: the object is gone, so its version cannot be compared, and the safe answer is
 * "recompute". An entry with no dependencies (`undefined`) is unconstrained by
 * this channel and answers `true` — its own generation guard still applies.
 */
export function objectDepsValid(deps: ObjectDeps | undefined): boolean {
  if (deps === undefined) return true;
  for (const dep of deps) {
    if (dep[3] === true) continue;
    const obj = dep[0].deref();
    if (obj === undefined) return false;
    const now = obj._version;
    // The other items are read only when the first version does not match.
    if (
      now !== dep[1] &&
      now !== dep[2] &&
      (dep[4] === undefined || obj._versionOutsideOperation !== dep[4])
    )
      return false;
  }
  return true;
}

/** How many collectors are currently open. Read when the environment of a
 * function literal being boxed is made (`ParameterRecord`), and by the tests
 * of the push/pop pairing (a leaked collector would silently over-attribute
 * every later computation's reads).
 * @internal */
export function objectDepCollectorDepth(): number {
  return _collectors.length;
}

/** Add one `(object, version)` read to a single collector, coalescing a
 * repeat read of the same object to the LOWEST version seen. For an object
 * read again at the end (`VersionedObject._readAgainAtEnd`), whose version
 * is not a counter, the record keeps the version of the first read.
 * A set of a few entries is scanned. A larger one has an index
 * (`depIndexes`): each distinct name
 * that a computation reads is an object of its own (`binding-unit.ts`), and
 * a scan per read made the type of a product of 2 000 distinct symbols
 * quadratic. Returns the entry of `obj`. */
function addDep(
  deps: ObjectDeps,
  obj: VersionedObject,
  version: number
): ObjectDep {
  // A set below the threshold has no index: the lookup is made only for a
  // large set, so a small set costs what it cost before the index.
  let index =
    deps.length < DEP_INDEX_THRESHOLD ? undefined : depIndexes.get(deps);
  if (index === undefined) {
    for (const dep of deps) {
      if (dep[0].deref() === obj) {
        if (version < dep[1] && obj._readAgainAtEnd !== true) dep[1] = version;
        return dep;
      }
    }
    const added: ObjectDep = [obj._ref ?? new WeakRef(obj), version];
    deps.push(added);
    if (deps.length >= DEP_INDEX_THRESHOLD) {
      index = new WeakMap();
      for (const dep of deps) {
        const o = dep[0].deref();
        if (o !== undefined && !index.has(o)) index.set(o, dep);
      }
      depIndexes.set(deps, index);
    }
    return added;
  }
  const dep = index.get(obj);
  if (dep !== undefined) {
    if (version < dep[1] && obj._readAgainAtEnd !== true) dep[1] = version;
    return dep;
  }
  const added: ObjectDep = [obj._ref ?? new WeakRef(obj), version];
  deps.push(added);
  index.set(obj, added);
  return added;
}

/** The size of a dependency set from which {@link addDep} keeps an index. */
const DEP_INDEX_THRESHOLD = 32;

/** For a dependency set of {@link DEP_INDEX_THRESHOLD} entries or more, the
 * entry of each live object in it. Both maps are weak: the index keeps
 * neither the set nor an object alive (ruling B12). Only {@link addDep} adds
 * a live object to a set, so the index holds each of them; an entry whose
 * object was collected is pushed as is and never matched. */
const depIndexes = new WeakMap<
  ObjectDeps,
  WeakMap<VersionedObject, ObjectDep>
>();
