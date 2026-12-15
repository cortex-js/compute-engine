import type {
  Type,
  TypeParameter,
  TypeReference,
  TypeResolver,
  TypeString,
  TypeVariance,
} from './types.js';

import { isValidType, referencesWithoutDefinition } from './primitive.js';
import { Parser } from './parser.js';
import { buildTypeFromAST } from './type-builder.js';
import {
  collectShapedCellUses,
  shapedCellCheckCount,
  shapedCellUseCount,
} from './reference.js';
import {
  TypeVariableError,
  aliasDefinitionAt,
  freeTypeVariables,
  isReservedTypeName,
  validateDeclaredType,
} from './instantiate.js';
import { CACHE_STATS, recordCache } from '../cache-stats.js';
import { cacheOff } from '../cache-switches.js';

// Note: the authoritative BNF grammar for the type syntax lives with the
// parser implementation in `./parser.ts`.

/**
 * Memoization cache for resolver-less `parseType()` calls.
 *
 * `parseType()` is called with identical literal strings in per-evaluation
 * hot paths (e.g. `parseType('indexed_collection<integer>')` in collection
 * handlers, template-string types in operator definitions, and `isSubtype()`
 * parsing string operands on every call), so caching by the source string is
 * highly effective.
 *
 * Cached `Type` objects are deep-frozen: they are shared across all callers,
 * so they must be immutable. A call with a `typeResolver` is served from here
 * when its string does not need the resolver; a string that names a declared
 * type goes in {@link RESOLVED_TYPE_CACHE} instead.
 */
const TYPE_CACHE = new Map<TypeString, Type>();
const TYPE_CACHE_MAX_SIZE = 2048;

/**
 * Memoization cache for the type strings that NAME a declared type
 * (`(integer_partition) -> number` after
 * `ce.declareType('integer_partition', …)`): their parse needs a resolver, so
 * {@link TYPE_CACHE} cannot hold them.
 *
 * Each entry records every name the parse resolved and the value the resolver
 * returned for it. Such a parse reads nothing else from the resolver (see the
 * conditions in {@link cacheResolvedResult}), so its result is a function of the
 * string and of those values: an entry is served only after the CURRENT
 * resolver returns the same value (by identity) for each recorded name, and
 * each such record is still not generic. The check needs no version counter
 * and works across resolver objects: the engine wraps its resolver in
 * short-lived objects (a `Self`-aware resolver per protocol member, for
 * example) that answer the same for every other name, and those share the
 * entry. A name that resolves differently (another engine's record, a name
 * removed by a rollback, a redeclaration as a generic type) fails the check,
 * and the string is parsed again.
 *
 * The entries are held by the FIRST record the parse resolved (its ANCHOR), in
 * a `WeakMap`: an entry holds its engine's records, and must not keep a
 * discarded engine's type registry alive. This also lets two engines that
 * declare the same type name keep one entry each. The names a string resolves
 * depend only on the string, so {@link RESOLVED_NAMES} maps a string to them
 * (it holds no engine state); a lookup resolves the first name with the
 * current resolver to find the anchor.
 */
type ResolvedEntry = {
  type: Type;
  deps: ReadonlyArray<readonly [name: string, value: unknown]>;
  /** The parse accepted a cell type of a list with dimensions that can hold
   * a reference (`noteShapedCellCheck`). */
  shapedCells: boolean;
};
const RESOLVED_TYPE_CACHE = new WeakMap<
  object,
  Map<TypeString, ResolvedEntry>
>();
/** The names, in parse order, that a string in {@link RESOLVED_TYPE_CACHE}
 * resolves. Bounded like {@link TYPE_CACHE}. */
const RESOLVED_NAMES = new Map<TypeString, readonly string[]>();

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const value of Object.values(obj)) deepFreeze(value);
  return obj;
}

/** Like {@link deepFreeze}, but leaves every type REFERENCE record (and what it
 * holds) mutable. A record is owned by its engine's type registry, which
 * fills and replaces its fields in place (a forward reference is fulfilled,
 * a type is redeclared): freezing it would break that registry. */
function freezeAroundReferences<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Object.isFrozen(obj)) return obj;
  if ((obj as { kind?: unknown }).kind === 'reference') return obj;
  Object.freeze(obj);
  for (const value of Object.values(obj)) freezeAroundReferences(value);
  return obj;
}

/**
 * Options accepted by the type-string entry points.
 *
 * `allowObjectType` admits the `object{name: T, …}` layout form, which is
 * legal ONLY as the definition of a named type (`type Person = object{…}`).
 * The routes that declare a type set it; every other route leaves it off and
 * the parse refuses the form with an `object-type-not-inline` error. The bare
 * `object` primitive is unaffected either way. See
 * `docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Declaring an object type".
 */
export interface ParseTypeOptions {
  allowObjectType?: boolean;
}

export function parseType(
  s: undefined,
  typeResolver?: TypeResolver,
  typeVars?: readonly TypeParameter[],
  options?: ParseTypeOptions
): undefined;
export function parseType(
  s: TypeString | Type,
  typeResolver?: TypeResolver,
  typeVars?: readonly TypeParameter[],
  options?: ParseTypeOptions
): Type;
export function parseType(
  s: TypeString | Type | undefined,
  typeResolver?: TypeResolver,
  typeVars?: readonly TypeParameter[],
  options?: ParseTypeOptions
): Type | undefined;
export function parseType(
  s: TypeString | Type | undefined,
  typeResolver?: TypeResolver,
  typeVars?: readonly TypeParameter[],
  options?: ParseTypeOptions
): Type | undefined {
  if (s === undefined) return undefined;
  // Check if it's a primitive type or already a Type object
  if (isValidType(s)) return s;

  // Parse the type string
  if (typeof s !== 'string') return undefined;

  // A parse that admits the `object{…}` layout is a DECLARATION body, never a
  // hot path, and it reads the same text differently from every other route —
  // so it neither consults nor fills the string-keyed cache, and it skips the
  // resolver-less first attempt (which would refuse the form and throw).
  if (options?.allowObjectType === true)
    return assertObjectTypeNotInline(
      parseTypeUncached(s, typeResolver, typeVars, options).type
    );

  // A PRE-SEEDED parse is uncacheable: identical text means different things
  // under different seeds (`tuple<T, T>` with `T` seeded is an open type; with
  // nothing seeded it is an unknown-type error).
  if (typeVars !== undefined)
    return parseTypeUncached(s, typeResolver, typeVars).type;

  // Sound for resolver-aware calls too: `cacheResult()` admits only strings
  // whose resolver-less parse is resolver-independent; `cacheResult` enforces
  // that condition before inserting it.
  const cached = cacheOff('typeparse') ? undefined : TYPE_CACHE.get(s);
  if (cached !== undefined) {
    if (CACHE_STATS) recordCache('typeParse', 'hit');
    return cached;
  }

  // Two-step resolution: try the RESOLVER-LESS parse first even when a
  // resolver is supplied. A user type name can never shadow built-in type
  // syntax, so with one exception a resolver-less SUCCESS is identical to the
  // resolver-aware result — and cacheable, shared across all engines. This is
  // what lets the standard library's ~2000 signature parses per
  // `new ComputeEngine()` (all resolver-aware, ~300 distinct strings)
  // collapse into cache hits (P-BOX registration accretion).
  //
  // The exception is the `type X` forward-reference spelling
  // (`parser.sawForwardRef`): it parses resolver-less into an UNRESOLVED
  // placeholder instead of throwing, and its resolver-aware parse registers
  // the forward reference as a side effect — so such a result is discarded
  // and the resolver-aware parse runs. A string that NAMES a user type bare
  // throws on the first attempt and falls through the same way, but only
  // once: its resolver-aware result is memoized in RESOLVED_TYPE_CACHE (such
  // strings do occur on repeated routes, such as one `ce.declare` per function
  // with the same signature), and a known string skips the first attempt.
  if (typeResolver !== undefined) {
    const names = cacheOff('typeparse') ? undefined : RESOLVED_NAMES.get(s);
    if (names !== undefined) {
      const entry = currentResolvedEntry(s, names, typeResolver);
      if (entry !== undefined) {
        if (CACHE_STATS) recordCache('typeParse', 'hit');
        return entry.type;
      }
      if (CACHE_STATS) recordCache('typeParse', 'missDependency');
    } else {
      try {
        const r = parseTypeUncached(s, undefined, undefined);
        if (!r.sawForwardRef) return cacheResult(s, r.type);
      } catch {}
    }
    return cacheResolvedResult(s, typeResolver, names === undefined);
  }

  const r = parseTypeUncached(s, undefined, undefined);
  // A forward-reference string never enters the shared cache — not even on
  // this resolver-less path — so a later resolver-aware call cannot hit a
  // placeholder parse.
  if (r.sawForwardRef) return r.type;
  return cacheResult(s, r.type);
}

/** Memoize a resolver-independent parse in {@link TYPE_CACHE}. */
function cacheResult(s: TypeString, type: Type): Type {
  // Bounded by CLEARING the map on overflow — a policy with a known sharp
  // edge, kept deliberately because the alternatives measured no better.
  //
  // The cap rests on the assumption that "the working set of distinct type
  // strings is small". That holds for a hand-written program, but not for one
  // whose types carry LENGTHS: every distinct vector size is its own type
  // string (`vector<integer^303>`, `^304`, …), so a document indexing or
  // slicing many differently-sized collections generates a working set that
  // can exceed the cap. Past that
  // point, clearing dropped 100% of the entries on every overflow, so the hit
  // rate collapsed to ~0 instead of degrading — measured at a 40–100× jump in
  // per-parse cost the moment the working set crossed the cap, flat above it,
  // with the time going to re-parsing and re-`deepFreeze`ing (and the garbage
  // that creates). A sharp cliff at an input size that looks arbitrary,
  // because what matters is where the WHOLE program's working set crosses the
  // cap — not any property of the expression that tipped it over.
  //
  // MEASURED, and eviction POLICY is not the lever: replacing the clear with
  // FIFO eviction of the oldest entry was tried and made it slightly WORSE
  // (5.8 vs 4.3 µs/parse over-cap). A program that re-parses a working set
  // larger than the cache in a repeating order is the worst case for any
  // eviction policy — by the time a string comes round again it has been
  // evicted either way. Fixing this means reducing the NUMBER of distinct
  // type strings (a length-parameterized type could cache by structure with
  // the length as a parameter) or sizing the cache to the working set; it is
  // not a matter of choosing a better victim.
  //
  // ALSO MEASURED (2026-08-15): no known real workload engages the cliff.
  // The document that motivated the investigation (Tycho's lizeqlnn5e
  // witness at full production size, after the item-186 memo fix) mints 329
  // distinct type strings total, exactly one of them length-carrying, with
  // ZERO overflow clears — the length-heavy pressure existed only in a
  // synthetic probe that added hundreds of distinct-size collections. So the
  // structural levers above stay unbuilt until a workload shows otherwise;
  // the `typeParse` class under `CE_CACHE_STATS` reports hits, stores, and
  // overflow clears, so "is a program thrashing this cache?" is answerable
  // from a run flag (`evictClear` > 0 is the re-open trigger).
  if (TYPE_CACHE.size >= TYPE_CACHE_MAX_SIZE) {
    if (CACHE_STATS) recordCache('typeParse', 'evictClear');
    TYPE_CACHE.clear();
  }
  if (CACHE_STATS) recordCache('typeParse', 'missCold');
  TYPE_CACHE.set(s, deepFreeze(type));
  return type;
}

/** True if a type reference RECORD (as opposed to the bare name some
 * syntax-check resolvers return). */
function isReferenceRecord(value: unknown): value is TypeReference {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'reference'
  );
}

/** The entry for `s` that `typeResolver` can be served, if any: the one held
 * by the record its first name resolves to now, provided `typeResolver` still
 * resolves every name of the entry as it did when the entry was stored (so the
 * stored parse is the parse it would give now). */
function currentResolvedEntry(
  s: TypeString,
  names: readonly string[],
  typeResolver: TypeResolver
): ResolvedEntry | undefined {
  try {
    const anchor = typeResolver.resolve(names[0]);
    if (typeof anchor !== 'object' || anchor === null) return undefined;
    const entry = RESOLVED_TYPE_CACHE.get(anchor)?.get(s);
    if (entry === undefined) return undefined;
    for (const [name, value] of entry.deps) {
      if (typeResolver.resolve(name) !== value) return undefined;
      // A record redeclared as GENERIC makes a bare use of its name an arity
      // error, and the record is the same object: check it as well.
      if (isReferenceRecord(value) && value.typeParams !== undefined)
        return undefined;
      // A record that reaches a reference with no definition (a rollback can
      // remove a definition after the entry was stored): the parse may have
      // to record a use of a cell type (`recordShapedCellUse`), which a hit
      // would skip. Only a parse that checked such a cell type can record one.
      if (
        entry.shapedCells &&
        isReferenceRecord(value) &&
        referencesWithoutDefinition(value, aliasDefinitionAt).length > 0
      )
        return undefined;
    }
    return entry;
  } catch {
    return undefined;
  }
}

/**
 * Parse `s` with `typeResolver` and, when the result depends on the resolver
 * only through the values of the names it resolves, memoize it in
 * {@link RESOLVED_TYPE_CACHE}. `cold` is true when `s` had no entry for any
 * resolver (for the cache statistics).
 *
 * That is the case when the parse:
 * - registers no forward reference (`type X`), which is a side effect on the
 *   registry;
 * - has no `where` clause, whose validation asks the resolver's conformance
 *   oracle, which reads the protocol registry;
 * - resolves no GENERIC record: an application of a generic alias is expanded
 *   from the record's current body, and its arguments are checked against the
 *   current bounds;
 * - gets the same value each time it resolves a name (the parser and the type
 *   builder both resolve each name). A resolver that returns a new object at
 *   each call (the permissive resolver of the Epsil serializer) could never
 *   match a stored entry;
 * - resolves its first name to an object, which holds the entry.
 *
 * Every other resolved name contributes the value the resolver returned for it
 * (the engine's record object, unchanged), so the result is the same for any
 * resolver that returns the same values.
 */
function cacheResolvedResult(
  s: TypeString,
  typeResolver: TypeResolver,
  cold: boolean
): Type {
  const deps = new Map<string, unknown>();
  let forwarded = false;
  let unstable = false;
  const recording: TypeResolver = {
    get names() {
      return typeResolver.names;
    },
    resolve: (name) => {
      const value = typeResolver.resolve(name);
      if (deps.has(name) && deps.get(name) !== value) unstable = true;
      deps.set(name, value);
      return value;
    },
    forward: (name) => {
      forwarded = true;
      return typeResolver.forward(name);
    },
  };
  // The conformance oracle is optional, and its ABSENCE is meaningful (a
  // `where … is P` clause is then rejected), so copy it only if present.
  if (typeResolver.conformsTo !== undefined)
    recording.conformsTo = typeResolver.conformsTo;
  if (typeResolver.protocolKey !== undefined)
    recording.protocolKey = typeResolver.protocolKey;

  const usesBefore = shapedCellUseCount();
  const checksBefore = shapedCellCheckCount();
  const r = parseTypeUncached(s, recording, undefined);
  const anchor = deps.values().next().value;
  if (
    forwarded ||
    // The parse recorded a use of a reference with no definition as a cell
    // type (`recordShapedCellUse`). A cache hit would not record it again,
    // after a rollback that removed it.
    shapedCellUseCount() !== usesBefore ||
    unstable ||
    r.sawForwardRef ||
    r.sawWhereClause ||
    typeof anchor !== 'object' ||
    anchor === null ||
    [...deps.values()].some(
      (value) => isReferenceRecord(value) && value.typeParams !== undefined
    )
  ) {
    if (CACHE_STATS) recordCache('typeParse', 'declineStore');
    return r.type;
  }

  // Same bound and overflow policy as `TYPE_CACHE` (see `cacheResult()`), for
  // the name table and for the entries held by one record.
  if (RESOLVED_NAMES.size >= TYPE_CACHE_MAX_SIZE) {
    if (CACHE_STATS) recordCache('typeParse', 'evictClear');
    RESOLVED_NAMES.clear();
  }
  RESOLVED_NAMES.set(s, [...deps.keys()]);
  let held = RESOLVED_TYPE_CACHE.get(anchor);
  if (held === undefined) {
    held = new Map();
    RESOLVED_TYPE_CACHE.set(anchor, held);
  } else if (held.size >= TYPE_CACHE_MAX_SIZE) {
    if (CACHE_STATS) recordCache('typeParse', 'evictClear');
    held.clear();
  }
  if (CACHE_STATS && cold) recordCache('typeParse', 'missCold');
  held.set(s, {
    type: freezeAroundReferences(r.type),
    deps: [...deps],
    shapedCells: shapedCellCheckCount() !== checksBefore,
  });
  return r.type;
}

function parseTypeUncached(
  s: TypeString,
  typeResolver: TypeResolver | undefined,
  typeVars: readonly TypeParameter[] | undefined,
  options?: ParseTypeOptions
): { type: Type; sawForwardRef: boolean; sawWhereClause: boolean } {
  try {
    // A parse that fails records no use of a cell type
    // (`recordShapedCellUse`).
    return collectShapedCellUses([], () => {
      const parser = new Parser(s, {
        typeResolver,
        typeVars,
        allowObjectType: options?.allowObjectType,
      });
      const ast = parser.parseType();
      const type = buildTypeFromAST(ast, typeResolver, typeVars);

      // Polytypes are validated where they are boxed (§7.2). Gated on the
      // parse having seen a `where` clause: a variable can only be introduced
      // by one, so a type string without a clause pays nothing.
      if (parser.sawWhereClause) validateDeclaredType(type, typeResolver);

      return {
        type,
        sawForwardRef: parser.sawForwardRef,
        sawWhereClause: parser.sawWhereClause,
      };
    });
  } catch (error) {
    const wrapped = new Error(
      `Failed to parse type \`${s}\`: ${
        error instanceof Error ? error.message : String(error)
      }`
    ) as Error & { code?: string; rawMessage?: string };
    // Keep the structured code of a type-variable violation reachable on the
    // re-thrown error (the code is in the message either way).
    if (error instanceof TypeVariableError) {
      wrapped.code = error.code;
      wrapped.rawMessage = error.message;
    }
    // The type PARSER also codes some failures (`errorAtToken`'s `code`
    // argument), and a caller that reports diagnostics needs the code to
    // survive the wrap exactly as a type-variable violation's does.
    wrapped.code ??= (error as { code?: string }).code;
    // …and the BARE message, so a caller that reports the failure does not have
    // to quote the whole type string back at the author. `rawMessage` is the
    // type parser's own convention (set by `errorAtToken`).
    wrapped.rawMessage ??= (error as { rawMessage?: string }).rawMessage;
    throw wrapped;
  }
}

/**
 * Parse a type from the *start* of `source`, returning the parsed {@link Type}
 * and the offset in `source` just past the consumed type (the delimiter or
 * whitespace that ended the type is *not* consumed).
 *
 * Unlike {@link parseType}, this does **not** require the whole string to be a
 * type: `source` may be followed by arbitrary trailing content (e.g.
 * `"real = 5"`, `"list<integer>, y"`). This is the entry point used by the
 * Epsil parser for type annotations (`x: real = 5`), where the type occupies
 * a prefix of the remaining source.
 *
 * The parser's `input`-scanning "did you mean `list<…>`" heuristics are scoped
 * to the consumed range, so trailing (non-type) source never leaks into a type
 * error or suggestion.
 *
 * On an invalid type this throws (as {@link parseType} does). The thrown
 * `Error` additionally carries a `position` property (the offset within
 * `source` of the offending token) and a `rawMessage` property (the bare error
 * message), so callers can offset-shift the diagnostic.
 *
 * This path deliberately does **not** touch the `parseType` `TYPE_CACHE`.
 *
 * `options.allowWhere` controls whether a trailing `where` clause may attach
 * to the type (default `false`): pass `true` only where the annotation is the
 * WHOLE type (a standalone `let f: <type> = …` annotation, a type-declaration
 * body). In embedded contexts — a return type after `->`, a comma-delimited
 * parameter or pattern annotation, a clause bound — the clause belongs to an
 * enclosing construct (or its `,`-separated list would swallow the next list
 * element), so the parse stops before the `where` and the caller's grammar
 * reports it. A PARENTHESIZED clause is always admitted.
 *
 * `options.blockFollows` (default `false`) tells the parse that the caller
 * will parse a `{ … }` block immediately after the type (with at most a
 * `where` clause in between), which is what an Epsil `function` declaration's
 * return type is followed by. It disambiguates the `{` after a bare
 * `record`/`object` return type from the function body's brace — see
 * `startsFieldList` in `parser.ts`. Pass it only where the caller's grammar
 * REQUIRES the block.
 */
export function parseTypePrefix(
  source: string,
  typeResolver?: TypeResolver,
  typeVars?: readonly TypeParameter[],
  options?: {
    allowWhere?: boolean;
    blockFollows?: boolean;
  } & ParseTypeOptions
): { type: Type; end: number } {
  // A parse that fails records no use of a cell type (`recordShapedCellUse`).
  return collectShapedCellUses([], () => {
    const parser = new Parser(source, {
      typeResolver,
      allowTrailing: true,
      allowWhere: options?.allowWhere ?? false,
      allowObjectType: options?.allowObjectType,
      blockFollows: options?.blockFollows ?? false,
      typeVars,
    });
    const ast = parser.parseTypePrefix();
    const type = buildTypeFromAST(ast, typeResolver, typeVars);
    if (parser.sawWhereClause) validateDeclaredType(type, typeResolver);
    if (options?.allowObjectType === true) assertObjectTypeNotInline(type);
    return { type, end: parser.endOffset };
  });
}

/**
 * The second half of the "an object type is legal only as the definition of a
 * named type" rule, for the routes that admit the layout form at all.
 *
 * The parser refuses `object{…}` outright everywhere else; here the form is
 * admitted, so what is left to check is its POSITION: only a body that IS the
 * layout declares an object type. A body that merely CONTAINS one
 * (`type T = list<object{a: integer}>`, `type T = object{…} | integer`) names
 * a layout no constructor is ever minted for and no value can inhabit, which
 * is inline by the same rule.
 *
 * The walk stops at a type REFERENCE: a layout reached through one belongs to
 * that reference's own declaration, which was checked when it was declared
 * (and following it could cycle).
 */
export function assertObjectTypeNotInline(type: Type): Type {
  // The body IS a layout: legal, provided no FIELD spells another one. A
  // field holding `object{…}` names a second, unnamed object type — inline by
  // the same rule; it must be declared and referred to by name.
  const inline =
    typeof type === 'object' && type.kind === 'object'
      ? Object.values(type.elements).some(containsObjectLayout)
      : containsObjectLayout(type);
  if (!inline) return type;

  const err = new Error(
    'object-type-not-inline: an `object{…}` type may only be the definition of a named type. Object types are nominal: declare one with `type Person = object{…}` (not `type alias`), then refer to `Person` here'
  ) as Error & { code?: string; rawMessage?: string };
  err.code = 'object-type-not-inline';
  err.rawMessage =
    'An `object{…}` type may only be the definition of a named type';
  throw err;
}

/** Does `t` contain an `object{…}` layout anywhere (not following type
 * references)? See {@link assertObjectTypeNotInline}. */
function containsObjectLayout(t: Type): boolean {
  if (typeof t === 'string') return false;
  switch (t.kind) {
    case 'object':
      return true;
    case 'record':
      return Object.values(t.elements).some(containsObjectLayout);
    case 'union':
    case 'intersection':
      return t.types.some(containsObjectLayout);
    case 'negation':
      return containsObjectLayout(t.type);
    case 'list':
    case 'set':
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable':
    case 'array':
      return containsObjectLayout(t.elements);
    case 'dictionary':
      return containsObjectLayout(t.values);
    case 'tuple':
      return t.elements.some((e) => containsObjectLayout(e.type));
    case 'signature':
      return (
        containsObjectLayout(t.result) ||
        (t.args?.some((a) => containsObjectLayout(a.type)) ?? false) ||
        (t.optArgs?.some((a) => containsObjectLayout(a.type)) ?? false) ||
        (t.variadicArg !== undefined &&
          containsObjectLayout(t.variadicArg.type))
      );
    case 'reference':
      return t.args?.some(containsObjectLayout) ?? false;
    case 'value':
    case 'numeric':
    case 'symbol':
    case 'expression':
    case 'variable':
      return false;
    default: {
      // Every kind has an arm: a new kind fails the type check here.
      const _exhaustive: never = t;
      void _exhaustive;
      return false;
    }
  }
}

//
// ── The shared type-parameter CLAUSE parser ──────────────────────────────────
//

/** A structured failure of {@link parseTypeParameterClause}: a machine code, a
 * human message, and the offset WITHIN the clause text where it was found.
 *
 * Structured rather than thrown because each consumer surfaces it differently:
 * the Epsil parser turns it into a ranged diagnostic, the `DeclareType`
 * operator into an error VALUE, the host `ce.declareType()` into a throw. */
export interface TypeParameterClauseError {
  code:
    | 'name-expected'
    | 'duplicate-name'
    | 'reserved-name'
    | 'bound-error'
    | 'separator-expected'
    | 'empty-clause';
  message: string;
  position: number;
}

/**
 * Parse the TEXT of a type-parameter clause — `"T"`, `"T, U: number"` — into
 * {@link TypeParameter}s.
 *
 * The one clause reader shared by every route that carries a clause as text:
 * the `typeParams` attrs entry of a `DeclareType` statement (A1), the host
 * `ce.declareType(…, { typeParams })` option (A2), and — indirectly — the
 * Epsil `type alias Pair<T> = …` statement, whose own character scanner adds
 * source ranges and hands the text on. The input is the clause CONTENTS: the
 * enclosing `<`/`>` are not part of it.
 *
 * The whole text must be consumed (a trailing `,` or a stray `>` is an error).
 * Names are checked for duplicates and against {@link isReservedTypeName}.
 * ALL names are collected first, THEN bounds are parsed with every clause
 * name in scope (the seed-all-names-then-parse-all-bounds rule shared with
 * the trailing `where` clause, which makes the clause order-independent). A
 * bound referencing a clause variable therefore PARSES — and then fails the
 * ground-bound check with a clear message, since v1 bounds must be ground.
 *
 * A parameter may carry a leading VARIANCE marker — `out T`, `in T`,
 * `inout T` — the declaration-level variance of a parameterized nominal type
 * (parameterized-nominal design §3.1). The words are CONTEXTUAL: one is read
 * as a marker only when another name follows it, so a parameter legally named
 * `in` still parses as a name. Rejecting a marker where it is meaningless (a
 * transparent alias) is the CALLER's job — this reader is shared.
 */
/** A variance marker followed by (the start of) a parameter name. `inout` is
 * listed first so it is preferred over its `in` prefix. */
const VARIANCE_MARKER = /^(inout|in|out)\s+(?=[a-zA-Z_])/;

export function parseTypeParameterClause(
  text: string,
  typeResolver?: TypeResolver
): { params: TypeParameter[] } | { error: TypeParameterClauseError } {
  const err = (
    code: TypeParameterClauseError['code'],
    message: string,
    position: number
  ): { error: TypeParameterClauseError } => ({
    error: { code, message, position },
  });

  let pos = 0;
  const skipSpace = (): void => {
    while (pos < text.length && /\s/.test(text[pos])) pos += 1;
  };

  skipSpace();
  if (pos >= text.length)
    return err('empty-clause', 'Expected at least one type parameter', pos);

  // ── Pass 1: structure. Collect every entry's name (and the raw extent of
  // its bound, via a bracket-depth scan) WITHOUT parsing any bound, so that
  // all names can be seeded before any bound is parsed.
  interface ClauseEntry {
    name: string;
    variance?: TypeVariance;
    boundText?: string;
    boundPos?: number;
  }
  const entries: ClauseEntry[] = [];
  const seen = new Set<string>();
  for (;;) {
    skipSpace();
    // The contextual variance marker: only when a NAME follows it.
    let variance: TypeVariance | undefined;
    const vm = VARIANCE_MARKER.exec(text.slice(pos));
    if (vm !== null) {
      variance = vm[1] as TypeVariance;
      pos += vm[0].length;
    }
    const m = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(text.slice(pos));
    if (m === null)
      return err('name-expected', 'Expected a type parameter name', pos);
    const name = m[0];
    const namePos = pos;
    pos += name.length;

    if (isReservedTypeName(name))
      return err(
        'reserved-name',
        `The type name \`${name}\` is reserved`,
        namePos
      );
    // `Set` is prototype-free-safe: a parameter legally named `__proto__` or
    // `toString` is an ordinary member here.
    if (seen.has(name))
      return err(
        'duplicate-name',
        `The type variable \`${name}\` is declared more than once`,
        namePos
      );
    seen.add(name);

    const entry: ClauseEntry = { name };
    if (variance !== undefined) entry.variance = variance;

    skipSpace();
    if (text[pos] === ':') {
      pos += 1;
      const boundPos = pos;
      // Scan — not parse — to the end of the bound: the next `,` at bracket
      // depth 0, or the end of the clause. Bounds are types, so brackets may
      // nest commas of their own.
      pos = scanToClauseComma(text, pos);
      entry.boundText = text.slice(boundPos, pos);
      entry.boundPos = boundPos;
    }
    entries.push(entry);

    skipSpace();
    if (pos >= text.length) break;
    if (text[pos] !== ',')
      return err(
        'separator-expected',
        'Expected `,` between type parameters',
        pos
      );
    pos += 1;
    skipSpace();
    if (pos >= text.length)
      return err('name-expected', 'Expected a type parameter name', pos);
  }

  // ── Pass 2: bounds, with EVERY clause name in scope (the clause is
  // order-independent: a bound may reference a variable declared later). A
  // bound that does reference one parses — and is rejected right below by
  // the v1 ground-bound rule, with a message that names the variable.
  const seededNames: TypeParameter[] = entries.map((e) => ({ name: e.name }));
  const params: TypeParameter[] = [];
  for (const entry of entries) {
    const param: TypeParameter = { name: entry.name };
    if (entry.variance !== undefined) param.variance = entry.variance;
    if (entry.boundText !== undefined) {
      const boundPos = entry.boundPos!;
      let bound: Type;
      let consumed: number;
      try {
        const r = parseTypePrefix(entry.boundText, typeResolver, seededNames);
        bound = r.type;
        consumed = r.end;
      } catch (e) {
        const detail = e as { position?: number; rawMessage?: string };
        return err(
          'bound-error',
          detail.rawMessage ?? (e instanceof Error ? e.message : String(e)),
          boundPos + (detail.position ?? 0)
        );
      }
      // The prefix parse must have consumed the whole scanned extent: a
      // leftover (`T: number 5`) is the same separator error the single-pass
      // reader reported.
      if (entry.boundText.slice(consumed).trim().length > 0)
        return err(
          'separator-expected',
          'Expected `,` between type parameters',
          boundPos + consumed
        );
      // v1: a bound is GROUND — no reference to a clause variable (its own
      // name or any other), no F-bounded `T: comparable<T>`.
      if (freeTypeVariables(bound).size > 0)
        return err(
          'bound-error',
          `The bound of the type variable \`${entry.name}\` must be a ground type`,
          boundPos
        );
      param.bound = bound;
    }
    params.push(param);
  }

  return { params };
}

/**
 * Scan from `pos` to the next `,` at bracket depth 0, or to the end of
 * `text`, WITHOUT parsing: the raw extent of one clause entry's bound.
 * Brackets (`()`, `<>`, `[]`, and the `{}` of a record/object field list)
 * nest; `->` is skipped atomically so its `>` does not close a bracket; string
 * literals (`"…"`, `'…'`, `` `…` ``) are skipped with their escapes.
 */
function scanToClauseComma(text: string, pos: number): number {
  let depth = 0;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === ',' && depth === 0) return pos;
    // The open-bound range markers `<..` and `..<` contain a `<` that is
    // NOT a bracket (a range bound is a numeric literal, never a bracketed
    // type): skip them without a depth change, exactly as `->` is skipped.
    // Under the ruled marker spelling `>` is always a genuine bracket.
    // `<..` is the lower marker ONLY after a bound character — the same
    // rule the lexer applies — so the opening bracket of an unbounded-lower
    // range (`real<..3>`) still counts as a bracket (dual-review catch: the
    // unconditional skip left that bracket's `>` to drive the depth
    // negative and hide the next clause comma).
    if (
      ch === '<' &&
      text[pos + 1] === '.' &&
      text[pos + 2] === '.' &&
      pos > 0 &&
      /[0-9.∞o+-]/.test(text[pos - 1])
    )
      pos += 2;
    else if (ch === '.' && text[pos + 1] === '.' && text[pos + 2] === '<')
      pos += 2;
    else if (ch === '(' || ch === '<' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === '>' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === '-' && text[pos + 1] === '>') pos += 1;
    else if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      pos += 1;
      while (pos < text.length && text[pos] !== quote) {
        if (text[pos] === '\\') pos += 1;
        pos += 1;
      }
    }
    pos += 1;
  }
  return pos;
}
