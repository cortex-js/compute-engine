import type { IComputeEngine, Expression } from '../global-types.js';
import {
  lookupRecord,
  recordScope,
  rootScope,
  viewNamesOf,
  type ResolvedNames,
  type ScopeHost,
} from '../scoped-registry.js';
import type {
  Type,
  TypeReference,
  TypeResolver,
} from '../../common/type/types.js';
import { parseType } from '../../common/type/parse.js';
import { reduceType } from '../../common/type/reduce.js';
import { typeToString } from '../../common/type/serialize.js';
import {
  isPolymorphicType,
  PRIVATE_TYPE_NAME_PREFIX,
  withPrivateNames,
} from '../../common/type/instantiate.js';
import { declarationOf } from '../../common/type/reference.js';
import {
  isFunction,
  isString,
  isNumber,
  isCharacter,
  isSymbol,
  isDictionary,
} from '../boxed-expression/type-guards.js';
import {
  setTypeTextBindings,
  typeTextBindings,
} from '../boxed-expression/type-value-bindings.js';
import { valueHasType } from '../boxed-expression/value-membership.js';

/**
 * First-class type values (`TypeFrom`, `Subtype` — plan:
 * `docs/TYPE-SYSTEM.md`).
 *
 * A type value SETTLES at construction: its text is parsed, reduced, and
 * re-serialized, and the node becomes `TypeFrom("<reduced canonical text>")`.
 * The stored operand IS the canonical text, so `isSame`/hash are ordinary
 * structural comparison — plain text equality, registry-independent, and
 * immune to later type redeclarations. Semantic operations (`Subtype`, `==`)
 * re-parse that text against the CURRENT registry, so they see a
 * redeclared name's new meaning while the value's identity never moves.
 *
 * A name of the text that the scope which made the value does not read as
 * the record it stands for (a private type of a module, a type that a
 * declaration of the caller shadows) is BOUND: the value carries a table
 * from that name to its record ({@link typeValueBindings}), and every parse
 * of the text reads the table before the scope chain. The table is not part
 * of the text, so it changes neither `isSame` nor the hash, and it adds no
 * name to any scope.
 */

/** The table from the names of the text of the type value `x` to the
 * records they stand for, for the names that need one
 * (`type-value-bindings.ts`); `undefined` for a type value whose names the
 * reading scope resolves, and for anything else. A type value rebuilt from
 * its text alone (a MathJSON round trip, `TypeFrom(StringFrom(t))`) has
 * none, and its names are read in the scope that reads it. */
export function typeValueBindings(x: Expression): ResolvedNames | undefined {
  if (!isFunction(x, 'TypeFrom') || x.nops !== 1) return undefined;
  return typeTextBindings(x.op1) as ResolvedNames | undefined;
}

/** The settled type value of `settled`: `TypeFrom(<canonical text>)`, with
 * its bindings. */
export function typeValue(
  ce: IComputeEngine,
  settled: { canonicalText: string; bindings?: ResolvedNames }
): Expression {
  const text = ce.string(settled.canonicalText);
  if (settled.bindings !== undefined)
    setTypeTextBindings(text, settled.bindings);
  return ce._fn('TypeFrom', [text]);
}

/**
 * The engine resolver with forwarding DISABLED, reading `bindings` first.
 * Parsing a type value must never mutate the type registry, and the
 * resolver's `forward()` registers a placeholder record as a side effect —
 * so inside a type value the forward-reference spelling `type X` is an
 * error, not a registration. Throwing (rather than returning `undefined`,
 * which would yield a dangling unresolved reference node) surfaces the
 * rejection through the parser's ordinary error path, with this message.
 *
 * Each name that `bindings` resolves goes in `used`.
 */
function noForwardResolver(
  resolver: TypeResolver,
  spellings: Map<TypeReference, string>,
  bindings: ResolvedNames | undefined,
  used: Set<string>
): TypeResolver {
  return {
    get names() {
      return resolver.names;
    },
    resolve: (name) => {
      const pinned = bindings?.get(name) as TypeReference | undefined;
      if (pinned !== undefined) used.add(name);
      const r = pinned ?? resolver.resolve(name);
      // A private spelling, the alias of an imported type
      // (`import Point as P`, a record view), and a bound name that is not
      // the name of its record: the text keeps the name that the scope, or
      // the bindings, read, not the name of the record.
      if (
        r !== undefined &&
        (name.startsWith(PRIVATE_TYPE_NAME_PREFIX) ||
          declarationOf(r).name !== name)
      )
        spellings.set(declarationOf(r), name);
      return r;
    },
    forward: () => {
      throw new Error(
        'A forward reference ("type X") is not allowed in a type value'
      );
    },
    conformsTo: resolver.conformsTo
      ? (t, p) => resolver.conformsTo!(t, p)
      : undefined,
    protocolKey: resolver.protocolKey,
  };
}

/**
 * Parse, reduce and re-serialize a type text — the SETTLING step of type
 * value construction. Returns the reduced `Type`, its canonical text and
 * the bindings of the names of the text that `bindings` resolved, or the
 * parse/validation failure as a message for an `invalid-value` error.
 * Settling is idempotent: settling a canonical text with its bindings yields
 * that same text and those same bindings.
 *
 * `bindings` are the bindings of the type value whose text this is
 * ({@link typeValueBindings}): a name they hold names its record, whatever
 * the current scope reads under it.
 *
 * A private spelling of a record ({@link PRIVATE_TYPE_NAME_PREFIX}), the
 * alias of an imported type and a bound name stay in the canonical text: the
 * text is read again through the table of names, the view or the bindings
 * that map it to its record.
 */
export function settleTypeText(
  ce: IComputeEngine,
  text: string,
  bindings?: ResolvedNames
):
  | { canonicalText: string; type: Type; bindings?: ResolvedNames }
  | { error: string } {
  try {
    const spellings = new Map<TypeReference, string>();
    const used = new Set<string>();
    const parsed = parseType(
      text,
      noForwardResolver(ce._typeResolver, spellings, bindings, used)
    );
    const reduced = reduceType(parsed);
    const canonicalText = typeToString(
      spellings.size === 0
        ? reduced
        : withPrivateNames(reduced, spellings, false)
    );
    if (used.size === 0) return { canonicalText, type: reduced };
    // The table of the value is kept when the text uses each of its names.
    if (used.size === bindings!.size)
      return { canonicalText, type: reduced, bindings };
    const kept: ResolvedNames = new Map();
    for (const name of used) kept.set(name, bindings!.get(name)!);
    return { canonicalText, type: reduced, bindings: kept };
  } catch (e) {
    const err = e as { rawMessage?: string };
    return {
      error: err.rawMessage ?? (e instanceof Error ? e.message : String(e)),
    };
  }
}

/** The settled type of the type value `x`: its text parsed with its
 * bindings. `undefined` for anything that is not a settled type value. */
export function settleTypeValue(
  ce: IComputeEngine,
  x: Expression
): ReturnType<typeof settleTypeText> | undefined {
  const text = settledTypeText(x);
  if (text === undefined) return undefined;
  return settleTypeText(ce, text, typeValueBindings(x));
}

/**
 * Whether the settled type values `a` and `b` name one type: each text is
 * read with the bindings of its value, or in the current scope for a name
 * with no binding, and the two types are subtypes of each other. The
 * `Equal` tier of type values (`TypeFrom`'s `eq` handler). `undefined` when
 * one of them is not a settled type value, or does not settle.
 */
export function typeValuesEqual(
  a: Expression,
  b: Expression
): boolean | undefined {
  const ce = a.engine;
  const sa = settleTypeValue(ce, a);
  const sb = settleTypeValue(ce, b);
  if (sa === undefined || 'error' in sa) return undefined;
  if (sb === undefined || 'error' in sb) return undefined;
  const [boxedA, boxedB] = [ce.type(sa.type), ce.type(sb.type)];
  return boxedA.matches(boxedB) && boxedB.matches(boxedA);
}

/** Settle the string `text`, the operand of a `TypeFrom` node, with the
 * bindings that the operand carries. */
export function settleTypeOperand(
  ce: IComputeEngine,
  text: Expression,
  string: string
): ReturnType<typeof settleTypeText> {
  return settleTypeText(
    ce,
    string,
    typeTextBindings(text) as ResolvedNames | undefined
  );
}

/** Whether the current scope reads each bound name of the type value `x`
 * as its record, so that its text alone gives its type here. True for a
 * value with no bindings. */
export function typeValueReadsHere(ce: IComputeEngine, x: Expression): boolean {
  const bindings = typeValueBindings(x);
  if (bindings === undefined) return true;
  for (const [name, record] of bindings)
    if (visibleRecord(ce, name) !== record) return false;
  return true;
}

/** The record that `name` names in the current scope, or `undefined`. */
function visibleRecord(
  ce: IComputeEngine,
  name: string
): TypeReference | undefined {
  try {
    const r = ce._typeResolver.resolve(name);
    return r === undefined ? undefined : declarationOf(r);
  } catch {
    return undefined;
  }
}

/**
 * The settled type value of the type `t`, observed in the current scope
 * (the `Type` operator). Each record that `t` names is written:
 *
 * - by its own name, when the current scope reads that name as the record;
 * - otherwise by the name of a record view that the current scope reads as
 *   the record (`import Point as P` writes `P`), a name without a namespace
 *   first;
 * - otherwise by its own name, or, when another record of `t` already has
 *   that name, by the name and a number (`Point_2`) that the current scope
 *   reads as nothing.
 *
 * The name of each record that the root scope does not declare, and each
 * name other than the name of its record, is bound to the record
 * ({@link typeValueBindings}): the value can be read in another
 * scope than the one that made it (a function of a module returns it), and
 * it names the record it observed there too.
 */
export function typeValueOfType(
  ce: IComputeEngine,
  t: Type
): ReturnType<typeof settleTypeText> {
  // The records of `t`, in the order of their first reference.
  const records: TypeReference[] = [];
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) {
      for (const y of x) walk(y);
      return;
    }
    if (typeof x !== 'object' || x === null) return;
    const proto = Object.getPrototypeOf(x);
    if (proto !== Object.prototype && proto !== null) return;
    if ((x as { kind?: unknown }).kind === 'reference') {
      const record = declarationOf(x as TypeReference);
      if (!records.includes(record)) records.push(record);
      walk((x as TypeReference).args);
      return;
    }
    for (const v of Object.values(x)) walk(v);
  };
  walk(t);

  // The name of each record: the names that the current scope reads first,
  // so that an unread record does not take one of them.
  const names = new Map<TypeReference, string>();
  const taken = new Set<string>();
  const unread: TypeReference[] = [];
  for (const record of records) {
    let name: string | undefined;
    if (visibleRecord(ce, record.name) === record) name = record.name;
    else
      name = viewNamesOf(ce._typeRegistry, record)
        .filter((view) => visibleRecord(ce, view) === record)
        .sort((a, b) => Number(a.includes('::')) - Number(b.includes('::')))[0];
    if (name === undefined) unread.push(record);
    else {
      names.set(record, name);
      taken.add(name);
    }
  }
  for (const record of unread) {
    let name = record.name;
    for (let n = 2; taken.has(name); n += 1) {
      name = `${record.name}_${n}`;
      if (visibleRecord(ce, name) !== undefined) name = record.name;
    }
    names.set(record, name);
    taken.add(name);
  }

  const root = rootScope(ce as unknown as ScopeHost);
  const spellings = new Map<TypeReference, string>();
  const bindings: ResolvedNames = new Map();
  for (const [record, name] of names) {
    if (name !== record.name) spellings.set(record, name);
    const scope = recordScope(record);
    if (
      name !== record.name ||
      unread.includes(record) ||
      (scope !== undefined && scope !== root)
    )
      bindings.set(name, record);
  }
  return settleTypeText(
    ce,
    typeToString(
      spellings.size === 0 ? t : withPrivateNames(t, spellings, false)
    ),
    bindings.size === 0 ? undefined : bindings
  );
}

/** The stored canonical text of a SETTLED type value, or `undefined` for
 * anything else (an unsettled computed construction, a non-type operand). */
export function settledTypeText(x: Expression): string | undefined {
  if (isFunction(x, 'TypeFrom') && x.nops === 1 && isString(x.op1))
    return x.op1.string;
  return undefined;
}

/**
 * A POLYTYPE: a `where`-quantified signature, or an INTERSECTION with at
 * least one such arm (an overload set one of whose arms is generic is itself
 * a polytype, and testing only the top level would let it slip through as an
 * ordinary comparison). Delegates to the type system's own predicate so both
 * cases stay in one place.
 *
 * Polytype VALUES are legal (`Type` on a generic function must observe its
 * static type honestly), but the comparison operators reject them — comparing
 * quantified types engages the existential matching machinery, deferred by
 * the plan's "Polytypes" section
 * (`docs/TYPE-SYSTEM.md`).
 */
export function isPolytype(t: Type): boolean {
  return isPolymorphicType(t);
}

/** The heads of container expressions that ARE their value: a node with one
 * of these operators and value-form operands is itself a value form. `Range`
 * and other lazy collections are deliberately absent — they are values, but
 * their precise types are not derived element-by-element from literal
 * structure, so they take the three-way regime instead (a deliberate
 * conservative reading of ruling R9; see `isValueForm`).
 *
 * `Dictionary` is absent because a dictionary never reaches here as a
 * FUNCTION node: canonicalization turns `["Dictionary", …]` into a boxed
 * dictionary (or throws on a malformed entry list), and every caller of
 * `isValueForm` inspects an already-canonical, already-evaluated expression.
 * Dictionaries are handled by their own branch in `isValueForm`. */
const VALUE_CONTAINER_HEADS: ReadonlySet<string> = new Set([
  'List',
  'Tuple',
  'Set',
  'RegExp',
  'TypeFrom',
  'Error',
]);

/**
 * A VALUE FORM: a node whose precise type derives from its own literal
 * structure, so the type is EXACT and a failed `matches()` against it is a
 * definitive `False` (ruling R9,
 * `docs/TYPE-SYSTEM.md`). Number, string,
 * character and boolean literals; `Nothing` and `Missing` (both absence
 * markers are values whose type is exactly themselves); error values; settled
 * type values; regexp values; collection literals — lists, tuples, sets and
 * dictionaries — whose elements (a dictionary's VALUES) are all value forms
 * (one non-value-form element makes the collection's element type inferred,
 * so the whole falls back to the three-way regime); and nominal constructor
 * values (their head names a registered nominal type, and the nominal type IS
 * the precise type regardless of the payload).
 *
 * Two deliberate exclusions, both in the CONSERVATIVE direction (a value
 * wrongly excluded answers symbolically instead of a definitive `False` —
 * never the reverse):
 * - FUNCTION LITERALS (the R9 amendment, ratified 2026-08-19): an
 *   unannotated literal's signature is inference-widened (`(x) -> x + 1`
 *   types `(unknown) -> number`), so a failed `matches` does NOT refute the
 *   value — `fn is (integer) -> integer` must stay symbolic, not answer
 *   `False`. Revisit when literal signatures become
 *   precise-by-construction.
 * - LAZY COLLECTIONS (`Range`, lazy `Map` results): per the ruling itself.
 */
export function isValueForm(ce: IComputeEngine, x: Expression): boolean {
  if (isNumber(x) || isString(x) || isCharacter(x)) return true;
  if (
    isSymbol(x, 'True') ||
    isSymbol(x, 'False') ||
    isSymbol(x, 'Nothing') ||
    isSymbol(x, 'Missing')
  )
    return true;
  // A dictionary is a value form iff all its VALUES are (its keys are literal
  // strings by construction). Tested BEFORE the function gate below: a boxed
  // dictionary is its own expression kind, not a function node, so the head
  // set could never reach it.
  if (isDictionary(x)) return x.values.every((v) => isValueForm(ce, v));
  if (!isFunction(x)) return false;
  const h = x.operator;
  if (h === 'Error') return true;
  if (h === 'TypeFrom') return settledTypeText(x) !== undefined;
  if (h === 'RegExp') return true;
  if (VALUE_CONTAINER_HEADS.has(h))
    return x.ops.every((op) => isValueForm(ce, op));
  // A nominal constructor value: the head names a registered NOMINAL type
  // with a definition, and a nominal type is opaque (ruling R4) — the head
  // alone IS the precise type, so the payload does not matter. The two other
  // record shapes must NOT qualify: an ALIAS mints no opaque type (a generic
  // alias mints no constructor at all), and a record without a definition is
  // an unfulfilled forward reference. In either case an ordinary function
  // application whose head happens to collide with the name would be read as
  // an exact nominal value and answer a wrong definitive `False`, where R9
  // requires it to stay symbolic.
  const rec = lookupRecord(ce._typeRegistry, h, ce);
  if (rec !== undefined && rec.def !== undefined && rec.alias !== true)
    return true;
  // A value of a nominal type that the current scope does not read by name:
  // a type of a module, made by a call through a namespace (`g::Point(1, 2)`)
  // or by a function of the module. Its static type is the reference to the
  // record, under the name of the head.
  const type = x.type.type;
  return (
    typeof type === 'object' &&
    type.kind === 'reference' &&
    type.name === h &&
    type.def !== undefined &&
    type.alias !== true
  );
}

/**
 * The R9 decision regime of the dynamic type test, over an ALREADY-EVALUATED
 * subject: a value form is decided both ways (its precise type is exact); any
 * other form is three-way on its static type — subtype of `T` → `true`,
 * PROVABLY disjoint from `T` → `false`, otherwise `undefined` (the test stays
 * symbolic). `isDisjointFrom` is conservative in exactly the right direction:
 * unproven disjointness answers "may overlap", never a wrong `False` (the
 * empty list is a real witness that `list<integer>` and `list<string>`
 * overlap, so element-disjoint collection types stay symbolic here — by
 * design).
 */
export function dynamicTypeTest(
  ce: IComputeEngine,
  subject: Expression,
  t: Type
): boolean | undefined {
  const boxedT = ce.type(t);
  // The literal type of a number, also in a broadcast cell (`map(g => 0 is
  // integer<0..9>, xs)`), where its tier answers `.type`, and the components
  // of a tuple, a list, a set or a dictionary, whose type holds their tiers.
  if (valueHasType(subject, boxedT.type)) return true;
  if (isValueForm(ce, subject)) return false;
  if (subject.type.isDisjointFrom(boxedT)) return false;
  return undefined;
}
