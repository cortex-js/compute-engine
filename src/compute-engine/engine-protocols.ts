import { replacingImport } from './import-views.js';
import { assertDocumentRegistryWritable } from './document-registry-lifetime.js';
import {
  enterRecord,
  isRootDeclarationScope,
  lookupRecord,
  displayTypeText,
  keyName,
  recordNames,
  recordKey,
  recordOfKey,
  recordOfScope,
  liveRecordScope,
  recordScope,
  recordsOfName,
  recordUnit,
  type ResolvedNames,
  type ScopeHost,
  type ScopeLike,
  type ScopedRecord,
} from './scoped-registry.js';
import {
  declarationScope,
  declarationTypeNames,
  storedTextResolver,
  withStoredTypeNames,
  withTypeNames,
} from './engine-type-resolver.js';
import {
  assertRegistryWriteContained,
  isContainedRun,
} from './contained-writes.js';
import {
  addEdge,
  hasProtocolHeldEdges,
  edgeHolder,
  heldEdges,
  protocolEdges,
  removeEdge,
} from './conformance-store.js';
import {
  indexedProtocolsWithFunction,
  indexedProtocolsWithProperty,
  visibleRecords,
  noteProtocolRegistryWrite,
  qualifiedProtocolKey,
  qualifiedProtocolRecord,
} from './protocol-member-index.js';
import { BoxedType } from '../common/type/boxed-type.js';
import type {
  DeclarationOrigin,
  EffectSet,
  FunctionSignature,
  NamedElement,
  ParameterDefault,
  Type,
  TypeParameter,
  TypeReference,
  TypeResolver,
} from '../common/type/types.js';
import {
  checkSameUnitRedefinition,
  isSameStatementReRegistration,
  RedefinitionError,
} from './declaration-origin.js';
import { parseType } from '../common/type/parse.js';
import {
  parameterDefaultToString,
  typeToIdentityKey,
  typeToString,
} from '../common/type/serialize.js';
import {
  isObjectType,
  isSubtype,
  objectLayoutOfType,
  resolveTypeReference,
  widen,
} from '../common/type/subtype.js';
import { reduceType, typesOverlap } from '../common/type/reduce.js';
import { applyTypeReference, referenceKey } from '../common/type/reference.js';
import { variantOfSum } from './sum-representation.js';
import { widenValueTypes } from '../common/type/widen-value.js';
import {
  conditionalTargetBindings,
  conditionalTargetInstance,
  conditionalTargetMayApply,
  targetMayFit,
  widestConditionalTarget,
} from '../common/type/conditional-conformance.js';
import {
  collectionElementType,
  isGroupedTypeText,
  isValidTypeName,
  signatureArms,
  signatureEffects,
  stripNumericRanges,
  unfoldAliasOnDescent,
  type AliasDescent,
} from '../common/type/utils.js';
import {
  effectSetToString,
  isCoFiniteEffects,
  isEffectSubset,
  isPureEffectSet,
  subtractEffects,
  unionEffectSets,
} from '../common/type/effects.js';
import { isValidPrimitiveType } from '../common/type/primitive.js';
import {
  freeTypeVariables,
  isReservedTypeName,
  substituteTypeVariables,
  withPrivateNames,
} from '../common/type/instantiate.js';
import { osaDistance } from '../common/fuzzy-string-match.js';

import type {
  ConformanceRecord,
  IComputeEngine,
  JSImplementation,
  ProtocolImplementationInput,
  ProtocolMember,
  ProtocolHostHandler,
  ProtocolMembersInput,
  ProtocolRecord,
} from './types-engine.js';
import type { Expression } from './types-expression.js';
import type {
  BoxedDefinition,
  OperandDescriptor,
  OperatorDefinition,
  PureEngineView,
  ReadonlyDefinitionView,
} from './types-definitions.js';
import type { EvaluateOptions, Scope } from './types-evaluation.js';
// A table of words with no import of its own.
import { HARD_RESERVED_WORDS } from '../epsil/reserved-words.js';
import {
  isExpression,
  isFunction,
  isObject,
  isString,
  isSymbol,
  sym,
} from './boxed-expression/type-guards.js';
import { deferredLibraryEntry } from './boxed-expression/boxed-operator-definition.js';
import { noteUncachedHostEvaluation } from './boxed-expression/shared-evaluation-memo.js';
import { setProtocolMemberEffectsHook } from './boxed-expression/protocol-member-effects-hook.js';
import {
  beginEffectsDerivation,
  endEffectsDerivation,
  notePartialEffects,
  type EffectsDerivation,
} from './boxed-expression/effects-derivations.js';
import {
  functionLiteralReturnMarker,
  markConformanceImplementation,
  optionalParameterTarget,
  parseTypeOperand,
} from './boxed-expression/function-literal.js';
import {
  describeEffects,
  inferFunctionLiteralEffects,
  mayHaveEffectContracts,
} from './boxed-expression/effects-inference.js';
import {
  isOperatorDef,
  isValueDef,
  updateDef,
} from './boxed-expression/utils.js';
import {
  isReplaceableOperatorShell,
  PROTOCOL_DISPATCHER_MARK,
  PROTOCOL_LIBRARY_TWIN_MARK,
} from './boxed-expression/definition-guards.js';
import {
  checkArgumentType,
  checkArity,
  checkType,
} from './boxed-expression/validate.js';
import { flatten } from './boxed-expression/flatten.js';
import {
  boxParameterDefault,
  checkParameterDefaultsUnboxed,
  uncanonicalParameterDefault,
} from './boxed-expression/parameter-defaults.js';
import { settleTypeText } from './library/type-value-utils.js';
import {
  apply,
  exactArgumentSources,
  isUndecidedLiteralApplication,
  lookup,
} from './function-utils.js';
import { operandOptions } from './boxed-expression/boxed-function.js';

//
// PROTOCOLS — declarations, conformance, implementations, and dispatch.
//
// Protocols are declared per scope, like types, but protocol names are not
// types: they never
// enter `_typeRegistry`, `knownTypeNames`, or the type resolver.
// `docs/TYPE-SYSTEM.md` records the full design.
//

/** The two engine members protocol RESOLUTION reads: the registry and the
 * type resolver. Narrow on purpose so a `'types'`-shape `type` handler,
 * which holds only the read-only engine view, can resolve a protocol
 * member or property without the full engine. */
export type ProtocolReadView = Pick<IComputeEngine, '_typeResolver'> &
  Partial<Pick<IComputeEngine, '_anyVersion'>> & {
    /** The engine's registry. Typed opaquely on the read-only engine view
     * (`PureEngineView`, whose file cannot name `ProtocolRecord`); every
     * value in it IS a `ProtocolRecord`, which `registryRecords` restores. */
    readonly _protocolRegistry: Readonly<Record<string, object>>;
  };

/** The registry's records with their real type. The registry is written only
 * by `declareProtocol` in this file and by the rollback thunk of
 * `_protocolRegistryRollbackPoint()`, which puts back records of this file,
 * so the assertion is exact. */
function registryRecord(
  ce: ProtocolReadView,
  name: string
): ProtocolRecord | undefined {
  // The read view is the engine at run time, which has the evaluation
  // contexts that the scoped read needs.
  return lookupRecord(
    ce._protocolRegistry as Readonly<Record<string, ProtocolRecord>>,
    name,
    ce as ScopeHost
  );
}

/** Every edge for `record` that code in the current scope sees: the edges
 * that the protocol holds, and those that type records and the visible
 * protocol records hold for it (`conformance-store.ts`). */
function edgesOf(
  ce: ProtocolReadView,
  record: ProtocolRecord
): readonly ConformanceRecord[] {
  return protocolEdges(record, ce as ProtocolReadView & ScopeHost);
}

/**
 * Every PENDING conformance edge that code in the current scope sees, with
 * its protocol: the edges of each protocol the scope sees, without the edges
 * that a type record holds when the scope does not see that record (a type
 * of a popped scope, or one that a type of the same name shadows), and
 * without an edge that a settled edge of the same target key covers (an edge
 * of an outer scope, implemented through a protocol of the current scope that
 * extends its protocol). The end-of-batch `protocol-implementation-pending`
 * warning reads it.
 */
export function visiblePendingConformances(
  ce: IComputeEngine
): { protocol: ProtocolRecord; edge: ConformanceRecord }[] {
  const out: { protocol: ProtocolRecord; edge: ConformanceRecord }[] = [];
  for (const protocol of Object.values(ce._protocolRegistry).flatMap((head) =>
    recordsOfName(head)
  )) {
    if (registryRecord(ce, protocol.name) !== protocol) continue;
    const edges = edgesOf(ce, protocol);
    for (const edge of edges)
      if (
        edge.pending &&
        typeHolderVisible(ce, edge) &&
        !edges.some((e) => !e.pending && e.targetKey === edge.targetKey)
      )
        out.push({ protocol, edge });
  }
  return out;
}

/** Is the edge `edge` held by no type record, or by a type record that the
 * current scope sees? An edge held by a shadowed type record (or by one of a
 * popped scope) names a type that a declaration of the current scope cannot
 * change. */
function typeHolderVisible(
  ce: IComputeEngine,
  edge: ConformanceRecord
): boolean {
  const holder = edgeHolder(edge) as TypeReference | undefined;
  return (
    holder === undefined ||
    'members' in holder ||
    lookupRecord(ce._typeRegistry, holder.name, ce) === holder
  );
}

/** `Self` is a textual substitution token, never a declarable type. It must
 * not resolve through the engine's registry, so the only place it
 * has a meaning is the wrapper below. */
export const SELF_TYPE_NAME = 'Self';

/** Names a protocol may not take. `Self` is the substitution token; `where` is
 * reserved by the type grammar. */
function isReservedProtocolName(name: string): boolean {
  return name === SELF_TYPE_NAME || isReservedTypeName(name);
}

/**
 * A resolver that additionally recognizes `Self` while validating a protocol
 * member's signature. The stored signature keeps `Self` unsubstituted, so
 * downstream resolution still depends on the receiver type.
 */
function selfAwareResolver(base: TypeResolver): TypeResolver {
  const self: TypeReference = {
    kind: 'reference',
    name: SELF_TYPE_NAME,
    alias: false,
    def: 'any',
  };
  return {
    get names(): string[] {
      return [...base.names, SELF_TYPE_NAME];
    },
    forward: (name: string) =>
      name === SELF_TYPE_NAME ? self : base.forward(name),
    resolve: (name: string) =>
      name === SELF_TYPE_NAME ? self : base.resolve(name),
    conformsTo: base.conformsTo,
    protocolKey: base.protocolKey,
  };
}

/** Is `name` a declared type of this engine?
 *
 * The resolver THROWS `protocol-in-type-position` for a name its protocol
 * registry holds — which is exactly the case a re-declaration probes here
 * — so the miss is caught: "it is a protocol" is the same answer as "it is not
 * a type", which is all this asks.
 */
function isDeclaredTypeName(ce: IComputeEngine, name: string): boolean {
  try {
    return ce._typeResolver.resolve(name) !== undefined;
  } catch {
    return false;
  }
}

/** The message of a thrown parse/validation error, without the class name. */
function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

//
// ── Protocol extension ───────────────────────────────────────────────────────
//
// A protocol may EXTEND other protocols (`protocol LinearOrder extends
// PartialOrder { … }`): it has every requirement of its parents plus its own,
// and a type that conforms to it conforms to each of its ancestors. The
// engine keeps that invariant with ordinary conformance edges: a conformance
// to a protocol registers one edge on every protocol of its CLOSURE (its
// ancestors plus itself) that the target does not already conform to. Every
// reader of the registry (`conformsTo`, dispatch, the `where T is P` oracle,
// the compiled planner) therefore reads a flat list of edges and never walks
// the parent lists.
//
// Three rules keep the expansion well defined:
//
//   * A member name is declared by at most one protocol of a closure, so each
//     member of an implementation block belongs to exactly one protocol of
//     the statement protocol's closure.
//   * The parents exist before the protocol (no forward reference), and a
//     closure contains no cycle.
//   * A protocol is declared once per scope, so its closure never changes:
//     conformance is monotone, and an edge that was derived from an ancestor
//     must stay true for every later type.
//
// Source: `docs/plans/2026-10-31-protocol-refinement.md`, rules R1–R10.
//

/**
 * An error of a protocol DECLARATION that carries its diagnostic code. The
 * message keeps the host convention (`code: detail`), and the statement route
 * (`declareProtocolStatement` in `library/core.ts`) reads `code` and `detail`
 * to build the error value with that code.
 */
export class ProtocolDeclarationError extends Error {
  readonly code: string;
  readonly detail: string;
  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The parent records of `record`: the records its parent names resolved to
 * when it was declared (`_parents`, C2 of
 * `docs/plans/2026-11-30-scoped-types-and-protocols.md`), so a protocol
 * declared later with the name of a parent, in a scope that shadows it, is
 * not a parent. A record with no stored parents (made before they were kept)
 * reads its parent names in the current scope.
 */
function parentRecordsOf(
  ce: ProtocolReadView,
  record: ProtocolRecord
): readonly ProtocolRecord[] {
  const stored = (record as { _parents?: readonly ProtocolRecord[] })._parents;
  if (stored !== undefined) return stored;
  return record.extends
    .map((p) => registryRecord(ce, p))
    .filter((r): r is ProtocolRecord => r !== undefined);
}

/** Keep `parents`, the parent records of `record`, on it: a non-enumerable
 * field, as the other bookkeeping of a record (`scoped-registry.ts`). */
function setParentRecords(
  record: ProtocolRecord,
  parents: readonly ProtocolRecord[]
): void {
  Object.defineProperty(record, '_parents', {
    value: parents,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

/**
 * The ancestors of the protocol records `parents`, in CLOSURE ORDER: a
 * depth-first post-order over the parent lists in their written order, each
 * record kept at its first occurrence. For `FloorRing extends LinearOrder,
 * Ring, FloorOrder`, each of the three extending `PartialOrder`, the parents
 * `LinearOrder, Ring, FloorOrder` give `PartialOrder, LinearOrder, Ring,
 * FloorOrder`. The parents of each record are the records it resolved
 * ({@link parentRecordsOf}).
 */
function closureRecords(
  ce: ProtocolReadView,
  parents: readonly ProtocolRecord[]
): ProtocolRecord[] {
  const out: ProtocolRecord[] = [];
  const seen = new Set<ProtocolRecord>();
  const visit = (record: ProtocolRecord): void => {
    // Marked before the parents are visited, so a cycle (which the
    // declaration refuses, but a caller may ask about a proposed parent
    // list) cannot loop.
    if (seen.has(record)) return;
    seen.add(record);
    for (const p of parentRecordsOf(ce, record)) visit(p);
    out.push(record);
  };
  for (const p of parents) visit(p);
  return out;
}

/** The records of the protocol names `parents`, read in the current scope:
 * the parents of a declaration made now. A name that is not a protocol is
 * left out. */
function parentRecordsByName(
  ce: ProtocolReadView,
  parents: readonly string[]
): ProtocolRecord[] {
  return parents
    .map((p) => registryRecord(ce, p))
    .filter((r): r is ProtocolRecord => r !== undefined);
}

/** The closure of the protocol record `record`: its ancestors in closure
 * order, then `record` itself, last. */
function protocolClosureRecords(
  ce: ProtocolReadView,
  record: ProtocolRecord
): ProtocolRecord[] {
  return [...closureRecords(ce, parentRecordsOf(ce, record)), record];
}

/**
 * The CLOSURE of the protocol `name`: its ancestors in closure order (see
 * {@link closureRecords}), then `name` itself, last. Diagnostics list the
 * protocols of a closure in this order.
 */
export function protocolClosure(ce: ProtocolReadView, name: string): string[] {
  const record = registryRecord(ce, name);
  if (record === undefined) return [name];
  return protocolClosureRecords(ce, record).map((r) => r.name);
}

/** A member name declared twice in one closure: by the ancestor `first` and
 * by `second`, which is a later ancestor or the protocol itself. */
type ClosureMemberConflict = {
  member: string;
  first: string;
  second: string;
};

/**
 * The first member name that two protocols of the closure of a protocol
 * named `name`, with the own members `ownMembers` and the parents `parents`,
 * both declare — or `null` when every member name of the closure has one
 * declaring protocol. `second === name` means the protocol itself declares a
 * member of an ancestor (`protocol-member-inherited`); otherwise two
 * ancestors declare it (`protocol-extends-member-conflict`).
 *
 * The reason for the rule: the bare dispatcher of a member name serves every
 * protocol that declares it, so a type that conforms to the closure would
 * reach the member through two edges, and every call would be
 * `protocol-call-ambiguous`.
 */
function closureMemberConflict(
  ce: ProtocolReadView,
  name: string,
  ownMembers: Readonly<Record<string, unknown>>,
  parents: readonly ProtocolRecord[]
): ClosureMemberConflict | null {
  const declarer = new Map<string, string>();
  for (const record of closureRecords(ce, parents)) {
    const ancestor = record.name;
    for (const member of Object.keys(record.members)) {
      const first = declarer.get(member);
      if (first !== undefined) return { member, first, second: ancestor };
      declarer.set(member, ancestor);
    }
  }
  for (const member of Object.keys(ownMembers)) {
    const first = declarer.get(member);
    if (first !== undefined) return { member, first, second: name };
  }
  return null;
}

/** The text of `protocol-extends-member-conflict` for the protocol `name`, two
 * of whose ancestors declare one member. */
function extendsMemberConflictMessage(
  name: string,
  conflict: ClosureMemberConflict
): string {
  const { member, first, second } = conflict;
  return `\`${member}\` is declared by both \`${first}\` and \`${second}\`, and \`${name}\` extends both; a member name can be declared by only one protocol of a closure. Remove \`${member}\` from one of the two protocols`;
}

/**
 * Validate the parent list of a declaration of `name`, and return it as a
 * fresh array. Throws {@link ProtocolDeclarationError}: a value that is not
 * an array of strings and a repeated name are `invalid-protocol-declaration`;
 * a name that is a type, or that is not a declared protocol, is
 * `protocol-unknown` (no forward reference); a parent that is `name` itself is
 * `protocol-unknown`, or `protocol-extends-cycle` when an outer protocol has
 * that name.
 */
function validatedParents(
  ce: IComputeEngine,
  name: string,
  parents: unknown
): string[] {
  if (parents === undefined) return [];
  if (!Array.isArray(parents) || parents.some((p) => typeof p !== 'string'))
    throw new ProtocolDeclarationError(
      'invalid-protocol-declaration',
      `the \`extends\` option of \`${name}\` must be an array of protocol names, e.g. \`{ extends: ["PartialOrder"] }\``
    );
  const result: string[] = [];
  for (const parent of parents as string[]) {
    if (result.includes(parent))
      throw new ProtocolDeclarationError(
        'invalid-protocol-declaration',
        `\`${parent}\` is listed twice in the parents of \`${name}\``
      );
    if (parent === name)
      throw new ProtocolDeclarationError(
        // With no protocol of that name the parent is unknown; with one (an
        // outer protocol that this declaration would shadow), the protocol
        // names itself, which is a cycle of length one.
        registryRecord(ce, name) === undefined
          ? 'protocol-unknown'
          : 'protocol-extends-cycle',
        `\`${name}\` cannot extend itself`
      );
    if (registryRecord(ce, parent) === undefined) {
      if (isValidPrimitiveType(parent) || isDeclaredTypeName(ce, parent))
        throw new ProtocolDeclarationError(
          'protocol-unknown',
          `\`${parent}\` is a type, not a protocol`
        );
      throw new ProtocolDeclarationError(
        'protocol-unknown',
        `the protocol \`${parent}\` is unknown; declare a parent before the protocol that extends it`
      );
    }
    result.push(parent);
  }
  return result;
}

//
// ── Protocol declaration ─────────────────────────────────────────────────────
//

/**
 * Register a protocol. Host API errors throw. The Epsil statement route passes
 * `fromStatement: true`. A name is declared once per scope (rule R2 of
 * `docs/plans/2026-11-30-scoped-types-and-protocols.md`): a second declaration
 * in the scope that declared it throws, and a declaration in another scope
 * makes a new record.
 *
 * `options.extends` is the parent list (see the "Protocol extension" section
 * above). The host passes its option unchecked, so it is validated here.
 *
 * An import of the name that an earlier program left in the scope is
 * replaced, and put back when the declaration fails, as for a type
 * (`declareType()`).
 */
export function declareProtocolImpl(
  ce: IComputeEngine,
  name: string,
  members: ProtocolMembersInput | undefined,
  options?: Parameters<typeof declareProtocolInScope>[3]
): void {
  replacingImport(
    ce,
    name,
    (declarationScope(ce) as Scope | undefined) ?? ce.context.lexicalScope,
    () => declareProtocolInScope(ce, name, members, options)
  );
}

function declareProtocolInScope(
  ce: IComputeEngine,
  name: string,
  members: ProtocolMembersInput | undefined,
  options?: {
    fromStatement?: boolean;
    origin?: DeclarationOrigin;
    extends?: readonly string[];
    /** The documentation of the protocol (`ProtocolRecord.description`). */
    description?: string;
    /** The documentation of each member, by name
     * (`ProtocolMember.description`). */
    memberDescriptions?: Readonly<Record<string, string>>;
  }
): void {
  assertDocumentRegistryWritable(ce);
  assertRegistryWriteContained(ce, name, declarationScope(ce));
  if (!isValidTypeName(name))
    throw Error(`The protocol name \`${name}\` is invalid`);
  if (isReservedProtocolName(name))
    throw Error(`The protocol name \`${name}\` is reserved`);
  // Protocols and types share a namespace, so a protocol may not shadow either
  // a built-in or a declared type. `declareType()` enforces the reverse case.
  if (isValidPrimitiveType(name) || isDeclaredTypeName(ce, name))
    throw Error(
      `The protocol name \`${name}\` is already a type; protocols and types share no names`
    );

  const registry = ce._protocolRegistry;
  // RULE R2 — a name is declared once per scope
  // (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 2).
  // `existing` is the record of the name that `owner`, the scope that
  // declares now, declared itself; a record of an outer or a sibling scope is
  // not a conflict, and the new record shadows it. A protocol of the library
  // (the root scope) is never shadowed, as before scopes.
  const owner = declarationScope(ce);
  const head = registry[name];
  const libraryScope = ce._evalContextStack[0]?.lexicalScope;
  const existing =
    recordOfScope(head, owner) ??
    (libraryScope === undefined
      ? undefined
      : recordOfScope(head, libraryScope));
  const fromStatement = options?.fromStatement === true;
  const origin = options?.origin;
  if (
    existing !== undefined &&
    isProtocolReRegistration(name, existing, origin, fromStatement)
  )
    return;

  // Validate every member before touching the registry, so a malformed
  // declaration leaves the previous one exactly as it was.
  const validated: Record<string, ProtocolMember> = Object.create(null);
  const resolver = selfAwareResolver(ce._typeResolver);

  for (const [member, signature] of Object.entries(members?.functions ?? {})) {
    if (!isValidTypeName(member))
      throw Error(`The protocol member name \`${member}\` is invalid`);
    // The accessor prefixes are the mangling an implementation block uses for
    // a PROPERTY handler, so a function requirement spelled with one could
    // never be implemented — validation would read the key as an accessor.
    if (member.startsWith(GET_PREFIX) || member.startsWith(SET_PREFIX))
      throw Error(
        `The protocol member name \`${member}\` is reserved: the \`${GET_PREFIX}\` and \`${SET_PREFIX}\` prefixes name property accessors`
      );
    let parsed: Type;
    try {
      parsed = parseType(signature, resolver);
    } catch (e) {
      throw Error(
        `The signature of \`${name}.${member}\` does not parse: ${messageOf(e)}`
      );
    }
    if (typeof parsed !== 'object' || parsed.kind !== 'signature')
      throw Error(
        `The member \`${name}.${member}\` must declare a function signature, e.g. \`(self: Self) -> integer\``
      );
    assertSelfFirstParameter(name, member, parsed);
    assertV1MemberShape(ce, name, member, parsed);
    validated[member] = { kind: 'function', signature };
    if (parsed.optArgs !== undefined)
      REQUIREMENT_DEFAULTS.set(validated[member], {
        scope: new WeakRef(ce.context.lexicalScope),
        defaults: Object.freeze(parsed.optArgs.map((a) => a.default!)),
      });
  }

  for (const kind of ['readonly', 'readwrite'] as const) {
    for (const [member, type] of Object.entries(members?.[kind] ?? {})) {
      if (!isValidTypeName(member))
        throw Error(`The protocol member name \`${member}\` is invalid`);
      if (validated[member] !== undefined)
        throw Error(
          `The protocol \`${name}\` declares the member \`${member}\` twice`
        );
      try {
        parseType(type, resolver);
      } catch (e) {
        throw Error(
          `The type of the property \`${name}.${member}\` does not parse: ${messageOf(e)}`
        );
      }
      validated[member] = { kind, type };
    }
  }

  // The documentation of the members, of members that the protocol declares.
  for (const [member, text] of Object.entries(
    options?.memberDescriptions ?? {}
  )) {
    if (typeof text !== 'string')
      throw Error(`The description of \`${name}.${member}\` is not a string`);
    if (validated[member] === undefined)
      throw Error(
        `The protocol \`${name}\` has no member \`${member}\` to describe`
      );
    validated[member].description = text;
  }
  if (
    options?.description !== undefined &&
    typeof options.description !== 'string'
  )
    throw Error(`The description of the protocol \`${name}\` is not a string`);

  // The parent list, validated like the members before anything is touched.
  const parents = validatedParents(ce, name, options?.extends);
  // One declaring protocol per member name in the closure.
  const parentRecords = parentRecordsByName(ce, parents);
  const conflict = closureMemberConflict(ce, name, validated, parentRecords);
  if (conflict !== null)
    throw new ProtocolDeclarationError(
      conflict.second === name
        ? 'protocol-member-inherited'
        : 'protocol-extends-member-conflict',
      conflict.second === name
        ? `\`${conflict.member}\` is already a member of \`${conflict.first}\`, which \`${name}\` extends`
        : extendsMemberConflictMessage(name, conflict)
    );
  const record: ProtocolRecord = {
    name,
    members: validated,
    extends: parents,
    conformances: [],
    declaredByStatement: fromStatement,
  };
  setParentRecords(record, parentRecords);
  if (options?.description !== undefined)
    record.description = options.description;
  if (origin !== undefined) record._declOrigin = origin;
  // A new record of a name that another scope declared goes in front of the
  // records of that name, with a key of its own (`P#2`).
  enterRecord(
    registry,
    record,
    owner,
    origin?.batch,
    declarationTypeNames(ce),
    ce._staticTypeCheckDepth > 0
  );
  noteProtocolRegistryWrite(registry);
  // A fresh declaration is a config event because `typesOverlap` and dispatch
  // decisions are keyed on the registry.
  ce._noteStateEvent({ kind: 'config' });
  ce._noteConformanceRegistryChange();
  // Every function member becomes callable by its bare name unless the
  // name is already taken (see `syncProtocolDispatchers`).
  syncProtocolDispatchers(ce);
}

/**
 * A declaration of the protocol `name` in a scope whose record of the name is
 * `existing`: true when it is the same statement registering again (the
 * canonical and the evaluate handler of one statement run back-to-back, and
 * their shared origin stamp proves the record already holds this
 * registration), a no-op. Otherwise it throws (rule R2): a second `protocol`
 * statement of the same program, or of a later program in the same scope
 * over a record a statement declared, is `protocol-redefinition`; a host
 * `ce.declareProtocol()`, a record the host declared and an internal
 * registration throw as before scopes. It never returns `false`.
 */
function isProtocolReRegistration(
  name: string,
  existing: ProtocolRecord,
  origin: DeclarationOrigin | undefined,
  fromStatement: boolean
): boolean {
  checkSameUnitRedefinition('protocol', name, existing._declOrigin, origin);
  if (isSameStatementReRegistration(existing._declOrigin, origin)) return true;
  if (fromStatement && origin !== undefined && existing.declaredByStatement)
    throw new RedefinitionError(
      'protocol-redefinition',
      name,
      `The protocol \`${name}\` is already declared in this scope. A name is declared once per scope; to declare it again, run the declaration in a scope of its own.`
    );
  throw Error(`The protocol \`${name}\` is already declared`);
}

/**
 * The first parameter of a protocol function is the dispatch position and must
 * be typed `Self`. Check the parsed parameter's spelling because
 * parsed parameter — `Self` is a substitution token, not a declared type, so
 * there is nothing to compare identities against.
 */
function assertSelfFirstParameter(
  protocol: string,
  member: string,
  signature: FunctionSignature
): void {
  const first = signature.args?.[0];
  if (first === undefined || typeToString(first.type) !== SELF_TYPE_NAME)
    throw Error(
      `protocol-self-required: the first argument of \`${protocol}.${member}\` must be of type \`Self\``
    );
}

/**
 * A protocol member has a fixed list of parameters: it cannot be variadic
 * or generic, and a parameter after the required ones must have a default
 * value (`about: tuple<real, real> = Origin`). The REQUIREMENT owns the
 * default: the dispatcher fills it, and every implementation receives the
 * full argument list (CE-1554). An optional parameter without a default
 * would leave an implementation called with fewer arguments than it takes.
 *
 * A default on a parameter whose type mentions `Self` is refused, as a
 * default on a generic parameter is (R1 of
 * `docs/plans/2026-10-31-parameter-default-values.md`): the default is
 * checked here, before `Self` is bound. Every other default gets the checks
 * of a default of an operator definition (R4): a constant that matches the
 * parameter type.
 *
 * Naming the offending feature is what makes the rejection actionable: the
 * prohibition is not spelled anywhere in the surface grammar.
 */
function assertV1MemberShape(
  ce: IComputeEngine,
  protocol: string,
  member: string,
  signature: FunctionSignature
): void {
  const subject = `The signature of \`${protocol}.${member}\``;
  const feature = signature.optArgs?.some((a) => a.default === undefined)
    ? 'an optional argument without a default value'
    : signature.variadicArg !== undefined
      ? 'a variadic argument'
      : signature.typeParams !== undefined && signature.typeParams.length > 0
        ? 'a type parameter'
        : undefined;
  if (feature !== undefined)
    throw Error(
      `${subject} declares ${feature}; a protocol member may not be variadic or generic, and an optional argument must have a default value`
    );
  const selfDefault = signature.optArgs?.find((a) =>
    /\bSelf\b/.test(typeToString(a.type))
  );
  if (selfDefault !== undefined)
    throw Error(
      `${subject} declares a default value on the parameter${selfDefault.name === undefined ? '' : ` \`${selfDefault.name}\``} of type \`${typeToString(selfDefault.type)}\`; a default value of a protocol member cannot be on a parameter whose type mentions \`Self\``
    );
  checkParameterDefaultsUnboxed(ce, subject, signature);
}

//
// ── Conformance ──────────────────────────────────────────────────────────────
//

/** A conformance target must be named and ground: a built-in type name, a
 * ground application, or a nominal type. */
function conformanceTargetProblem(
  target: Type,
  source: string,
  protocolNames: readonly string[],
  conditional = false
): string | null {
  if (typeof target === 'string') return null; // A built-in type name.

  switch (target.kind) {
    case 'union':
    case 'intersection':
    case 'negation':
      return `the conformance target \`${source}\` is a ${target.kind} type; a conforming type must be named and ground — declare a nominal type and conform that instead`;

    case 'tuple':
    case 'record':
    case 'signature':
      return `the conformance target \`${source}\` is an anonymous structural type; declare a nominal wrapper (\`type Pt = ${source}\`) and conform that instead`;

    case 'variable':
      // A bare variable head has no constructor to dispatch on: `type T is P
      // where T` would claim every type at once.
      return conditional
        ? `the conformance target \`${source}\` is a bare type variable; a conditional conformance must name a type constructor (\`type list<T> is …\`)`
        : `the conformance target \`${source}\` is a type variable; a conditional conformance needs a trailing \`where\` clause to bind it (\`type list<T> is … where T\`)`;

    case 'reference':
      if (target.alias === true)
        return `Use a nominal type (\`type Pt\`) to conform to protocol \`${protocolNames[0] ?? '…'}\`. Structural types (\`type alias\`) cannot conform to protocols.`;
      return null;

    default:
      // A ground application of a built-in constructor (`list<integer>`,
      // `dictionary<string>`), a bounded numeric range (`integer<1..10>`), a
      // literal value type — all named-and-ground.
      return null;
  }
}

/**
 * Why the primitive `type` (a reified type expression) may not be a
 * conformance target, or `null` when the target is admissible.
 *
 * The primitive `type` declares NO conformances — by ruling, not by accident:
 * `Conforms` reads a type-VALUE subject as asking about the HELD type, and
 * that branch is unambiguous only while the value's own type conforms to
 * nothing (`docs/TYPE-SYSTEM.md`).
 *
 * Both routes that create a conformance edge must apply this, or the
 * invariant holds only for the one that does: the Epsil `type X is P`
 * statement (`declareConformanceStatement` in `library/core.ts`, which turns
 * the message into an error VALUE) and the host
 * `ce.declareProtocolImplementation()` (which THROWS, its convention
 * throughout).
 *
 * The test is mutual subtyping against the RESOLVED target, so an alias whose
 * body is `type` is caught too, while a target that does not settle — a
 * conditional-conformance head pattern such as `list<T>`, whose variable is
 * bound by a `where` clause this function does not see — passes through to
 * its own pipeline. Settling (rather than `parseType` on the engine resolver)
 * is what keeps the check free of side effects: it never forward-registers an
 * unknown name.
 */
/**
 * The `type`-primitive conformance guard, shared by BOTH conformance-edge
 * creators (the `DeclareConformance` statement route and the host
 * `declareProtocolImplementation` route — the complete set): a target that
 * is MUTUALLY SUBTYPE with the primitive `type` may not conform to any
 * protocol. `Conforms` reads a type-VALUE subject as asking about the type
 * it HOLDS, and that branch is unambiguous only while the value's own
 * type conforms to nothing
 * (`docs/TYPE-SYSTEM.md`).
 *
 * Deliberately NOT caught here, verified harmless: a NOMINAL wrapper
 * (`ce.declareType('TNom', 'type')`) may conform — its values are TAGGED
 * constructor nodes, not bare type values, so `Conforms` never takes the
 * held-type branch for them and the ambiguity cannot arise. A structural
 * ALIAS of `type` never reaches this check: the alias rule in
 * `conformanceTargetProblem` refuses every alias target first. A
 * conditional-conformance head pattern (`list<T>`) does not settle, so the
 * guard skips it (returns null) and its own pipeline validates it.
 */
export function typePrimitiveConformanceProblem(
  ce: IComputeEngine,
  targetSource: string
): string | null {
  const settled = settleTypeText(ce, targetSource);
  if ('error' in settled) return null;
  if (
    !ce.type(settled.type).matches('type') ||
    !ce.type('type').matches(settled.type)
  )
    return null;
  return 'The `type` primitive cannot conform to a protocol: a type-value subject of `Conforms` asks about the type it HOLDS, which is unambiguous only while `type` itself conforms to nothing';
}

//
// ── The mutability gate ──────────────────────────────────────────────────────
//
// A writable property is meaningful only on a mutable object. A protocol that
// can modify object state — through a `readwrite` property or a function member
// with a declared `state` effect — can therefore be adopted only by object
// types. Read-only and semantic protocols remain available to other types.
//
// Two non-obvious boundaries:
//
//   * A bare function requirement never gates. Its effects are derived from
//     whatever conformers exist, so reading `state` off it would make the gate
//     depend on the conformer set rather than on the protocol's declaration
//     alone — and a record may legitimately conform to a bare-function
//     protocol with a pure implementation while object conformers of the same
//     protocol mutate.
//   * An explicit `pure` never gates. It parses to the stated empty set, which
//     is a real (and the strongest) ceiling, not an absence — the same
//     `undefined`-means-bare / `[]`-means-pure discipline the effect ceiling in
//     `signatureMismatch` uses.
//

/** Why a protocol is object-only: the kind of member that gated, and the
 * member names of that kind, in declaration order. A `readwrite` property
 * outranks a declared-`state` function when both are present — a settable
 * property is the more concrete thing to point the author at. */
type MutabilityGate = {
  kind: 'readwrite' | 'state';
  members: string[];
};

/**
 * Memo of {@link mutabilityGate}, keyed on a protocol's MEMBERS object.
 *
 * Deriving the verdict parses every function requirement's signature, and the
 * verdict is asked for on every conformance edge, on every registration, and
 * on every pass of {@link refreshInheritedPending} — so it is worth computing
 * once per requirement set.
 *
 * The key is `record.members`, NOT the record: the members object is freshly
 * allocated by every declaration, and the registry rollback point restores
 * `record.members` by assignment, so keying on it invalidates by
 * construction, with no hook to keep in sync.
 */
const MUTABILITY_GATE_MEMO = new WeakMap<
  Record<string, ProtocolMember>,
  MutabilityGate | null
>();

/**
 * The members that make `record` conformable only by object types, or `null`
 * when the protocol does not gate at all — the gate's PREDICATE half, with no
 * message built and no target consulted.
 *
 * A function requirement whose signature fails to parse contributes nothing:
 * the signature-mismatch path owns that diagnostic, and a gate derived from an
 * unparseable requirement would report the wrong problem.
 */
function mutabilityGate(
  ce: IComputeEngine,
  record: ProtocolRecord
): MutabilityGate | null {
  const memoized = MUTABILITY_GATE_MEMO.get(record.members);
  if (memoized !== undefined) return memoized;
  const gate = deriveMutabilityGate(ce, record);
  MUTABILITY_GATE_MEMO.set(record.members, gate);
  return gate;
}

function deriveMutabilityGate(
  ce: IComputeEngine,
  record: ProtocolRecord
): MutabilityGate | null {
  const settable: string[] = [];
  const stateful: string[] = [];
  for (const [name, member] of Object.entries(record.members)) {
    if (member.kind === 'readwrite') {
      settable.push(name);
      continue;
    }
    if (member.kind !== 'function') continue;
    const sig = requirementShape(ce, record, name);
    if (sig === null) continue;
    const declared = signatureEffects(sig);
    // `undefined` is exactly "bare" (nothing spelled) and `[]` is exactly
    // `pure`; `isEffectSubset` reads both as the empty set, and also admits the
    // top `any`, which permits `state` and so gates.
    if (declared !== undefined && isEffectSubset(['state'], declared))
      stateful.push(name);
  }
  if (settable.length > 0) return { kind: 'readwrite', members: settable };
  if (stateful.length > 0) return { kind: 'state', members: stateful };
  return null;
}

/**
 * How the gate's diagnostic names `target`: the indefinite-article phrase
 * ("a record", "a tuple", "a builtin type") and whether the author can
 * re-declare the type as an `object{…}`.
 *
 * Only a NOMINAL type is re-declarable. A builtin (`string`), a ground
 * application of a builtin constructor (`list<integer>`) and a conditional
 * head (`list<T>`) all name something the author does not own, so the advice
 * for them is that no re-spelling exists, not that they should edit a
 * declaration they never wrote.
 */
function targetKindPhrase(target: Type): {
  article: string;
  plural: string;
  redeclarable: boolean;
  admitsObject: boolean;
} {
  const redeclarable =
    typeof target === 'object' && target.kind === 'reference';
  // A nominal is described by the body it wraps: `Badge`, declared as
  // `record{id: string}`, is "a record". An unresolvable chain falls through to
  // the generic wording rather than guessing.
  const body = resolveTypeReference(target) ?? target;
  // A type that is not an object type but that an OBJECT nonetheless inhabits
  // — `any`, `unknown`, `expression`, `value`, and any nominal declared as one
  // of them. `conformanceTargetProblem` admits a bare primitive name, so
  // `type any is P` and `ce.declareProtocolImplementation('any', …)` both
  // reach the gate. The verdict is unchanged (such a type is not an object
  // type, and admitting one would let a value conform through a target that
  // decides nothing), but the ordinary wording — "has no state to change" —
  // would be a false statement about it: a value of type `any` may well be an
  // object. Read off the subtype lattice rather than a hardcoded list of
  // names, so a new top type is described correctly without an edit here, and
  // off the RESOLVED body, since a nominal is opaque to `isSubtype` and
  // `type T = any` deserves the same answer as `any`.
  const admitsObject = isSubtype('object', body);
  const kind = typeof body === 'string' ? 'builtin' : body.kind;
  const phrase = (article: string, plural: string) => ({
    article,
    plural,
    redeclarable,
    admitsObject,
  });
  switch (kind) {
    case 'record':
      return phrase('a record', 'records');
    case 'tuple':
      return phrase('a tuple', 'tuples');
    case 'list':
      return phrase('a list', 'lists');
    case 'set':
      return phrase('a set', 'sets');
    case 'dictionary':
      return phrase('a dictionary', 'dictionaries');
    case 'collection':
    case 'indexed_collection':
      return phrase('a collection', 'collections');
    case 'signature':
      return phrase('a function type', 'function types');
    default:
      // A builtin primitive reached directly is "a builtin type"; the same
      // shape reached THROUGH a nominal (`type Nom = integer`) is a value type
      // the author declared, so it is named as one.
      return redeclarable
        ? phrase('a nominal value type', 'nominal value types')
        : phrase('a builtin type', 'builtin types');
  }
}

/**
 * The `protocol-requires-object` message for conforming `target` (spelled
 * `source` in the author's text) to `record`, or `null` when the conformance
 * is admissible — either because the protocol does not gate, or because the
 * target is an object type.
 *
 * A CONDITIONAL conformance is judged on its HEAD, which is the type this
 * function is handed: `Box<T>` resolving to an `object{…}` body is admitted,
 * `list<T>` is refused. That is the same input `fieldBackedProperties` refuses
 * to field-back a conditional edge on — a head is a pattern, not a layout —
 * but the two answer different questions: field backing asks which stored
 * slots satisfy a requirement, while the gate asks only whether the head's
 * constructor produces objects at all, which the head does settle.
 */
function mutabilityGateProblem(
  ce: IComputeEngine,
  record: ProtocolRecord,
  target: Type,
  source: string
): string | null {
  const gate = mutabilityGate(ce, record);
  if (gate === null) return null;
  if (isObjectType(target)) return null;

  const { article, plural, redeclarable, admitsObject } =
    targetKindPhrase(target);
  const cause =
    gate.kind === 'readwrite'
      ? `the \`${record.name}\` protocol has settable properties`
      : `the \`${record.name}\` protocol declares the \`state\` effect on \`${gate.members.join('`, `')}\``;
  // A type an object INHABITS is refused for a different reason than an
  // immutable one, so it is told a different thing: not that it has no state,
  // but that it does not commit to having any.
  if (admitsObject)
    return `${cause}. \`${source}\` is not an object type — a value of that type may or may not be an object — so only an object type can conform.`;
  const remedy = redeclarable
    ? `and ${plural} are immutable; declare \`${source}\` as an object type to conform`
    : `which has no state to change; only an object type can conform`;
  return `${cause}. \`${source}\` is ${article}, ${remedy}.`;
}

//
// ── Conditional conformance ──────────────────────────────────────────────────
//
// `type list<T> is Comparable where T is Comparable { … }`. The head names the
// target's variables and the trailing `where` clause binds them — the same
// single-binding-site rule as a function declaration. The clause rides into the
// engine as source text, like `DeclareType`'s `typeParams` attribute, and is
// re-parsed here so the parser owns no part of its meaning.
//
// The clause and head are parsed together as one synthetic signature:
// `(self: list<T>) -> nothing where T is Comparable`. That is not a trick for
// its own sake — it is what makes the type grammar's own declaration-time
// validation apply verbatim: a duplicate variable, a non-ground bound, a
// variable the head never mentions ("quantified but never used"), and the `is`
// slot's oracle requirement all come back for free, with the engine's resolver
// supplying `conformsTo`.
//

/** The conformance oracle of `ce`, in the shape the type layer expects.
 * The engine's resolver is the only implementation; it also owns the
 * re-entrancy guard that keeps a self-referential conditional conformance
 * (`list<T> is P where T is P`) terminating. */
function conformsToOracle(
  ce: ProtocolReadView
): (type: Type, protocol: string) => boolean {
  return (type, protocol) =>
    ce._typeResolver.conformsTo?.(type, protocol) ?? false;
}

/** A `where` clause, as it appears in a conformance's `targetKey` and in a
 * diagnostic: `T: number is Comparable & Hashable, U`. */
function clauseToString(params: readonly TypeParameter[]): string {
  return params
    .map((p) => {
      let s = p.name;
      if (p.bound !== undefined) s += `: ${typeToString(p.bound)}`;
      if (p.protocols !== undefined && p.protocols.length > 0)
        s += ` is ${p.protocols.join(' & ')}`;
      return s;
    })
    .join(', ');
}

/** The constructor identity of a conformance target — what "the same head"
 * means in the one-conditional-per-(head, protocol) rule. Two targets with the
 * same head key are two instantiations of one constructor (`list<string>` and
 * `list<T>`), which is exactly the pair the rule forbids. */
function headKeyOf(target: Type): string {
  if (typeof target === 'string') return target;
  if (target.kind === 'reference') return `reference:${referenceKey(target)}`;
  return target.kind;
}

/** The head pattern and the clause of a conditional conformance, or the message
 * of the first problem. `whereText` is the clause SOURCE, with or without its
 * leading `where` word. */
function parseConditionalTarget(
  ce: IComputeEngine,
  targetSource: string,
  whereText: string
):
  | { head: Type; params: TypeParameter[]; problem?: undefined }
  | { problem: string } {
  const clause = /^\s*where\b/.test(whereText)
    ? whereText.trim()
    : `where ${whereText.trim()}`;
  // The head sits in an ARGUMENT position of the carrier so that a clause
  // variable the head never mentions is reported by the grammar's own
  // result-reachability rule rather than silently accepted.
  const carrier = `(self: ${targetSource}) -> nothing ${clause}`;
  let parsed: Type;
  try {
    parsed = parseType(carrier, ce._typeResolver);
  } catch (e) {
    return {
      problem: `the conditional conformance \`${targetSource} … ${clause}\` does not parse: ${messageOf(e)}. Every variable of the head must be bound by the clause`,
    };
  }
  if (typeof parsed !== 'object' || parsed.kind !== 'signature')
    return { problem: `the conformance target \`${targetSource}\` is invalid` };
  const head = parsed.args?.[0]?.type;
  const params = parsed.typeParams;
  if (head === undefined || params === undefined || params.length === 0)
    return {
      problem: `the \`where\` clause of \`${targetSource}\` binds no type variable`,
    };
  return { head, params };
}

/**
 * The declared type with type parameters that `targetSource` names, by its
 * name (`Bag`) or applied to names (`Bag<T>`), with the written names, or
 * `undefined`.
 */
function genericTargetRecord(
  ce: IComputeEngine,
  targetSource: string
): { name: string; record: TypeReference; args?: string[] } | undefined {
  const parts = /^\s*([^\s<>]+)\s*(?:<([^<>]*)>)?\s*$/.exec(targetSource);
  if (parts === null) return undefined;
  const record = lookupRecord(ce._typeRegistry, parts[1], ce);
  if (record?.typeParams === undefined || record.typeParams.length === 0)
    return undefined;
  const args = parts[2]?.split(',').map((s) => s.trim());
  if (args?.some((a) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(a))) return undefined;
  return { name: parts[1], record, args };
}

/**
 * The conditional target of a conformance with no `where` clause whose
 * target is a declared nominal type with type parameters, written by its
 * name (`Bag`) or with the names of its declared parameters (`Bag<T>` for
 * `type Bag<inout T> = …`): every `Bag<…>` conforms. `undefined` for every
 * other target.
 *
 * The head and the clause are built from the declaration, so that a bound
 * keeps the type it names in the declaration, also where another type of
 * the same name is visible. A clause variable shadows a type of the same
 * name, so `Bag<T>` has this reading also when a type `T` is declared.
 * Other argument names (`Bag<U>`) are not read this way, so that a
 * misspelled type name stays an error.
 */
function implicitConditionalTarget(
  ce: IComputeEngine,
  targetSource: string
): { head: Type; params: TypeParameter[] } | undefined {
  const generic = genericTargetRecord(ce, targetSource);
  if (generic === undefined) return undefined;
  const { record, args } = generic;
  if (record.alias === true || record._sumVariants !== undefined)
    return undefined;
  const declared = record.typeParams!;
  if (
    args !== undefined &&
    args.join(', ') !== declared.map((p) => p.name).join(', ')
  )
    return undefined;
  const params: TypeParameter[] = declared.map((p) => {
    const param: TypeParameter = { name: p.name };
    if (p.kind !== undefined) param.kind = p.kind;
    if (p.bound !== undefined) param.bound = p.bound;
    if (p.protocols !== undefined) param.protocols = p.protocols;
    return param;
  });
  const head = applyTypeReference(
    record,
    params.map((p) =>
      p.kind === 'value'
        ? { kind: 'variable', name: p.name, value: true }
        : { kind: 'variable', name: p.name }
    )
  );
  return { head, params };
}

/**
 * Why a conformance target that names a generic sum or a generic
 * `type alias` (`tree`, `tree<T>`) cannot conform, or `null`.
 *
 * A variant of a generic sum is declared with only the parameters of its own
 * payload, so the conformance is written for each variant.
 */
function genericTargetProblem(
  ce: IComputeEngine,
  targetSource: string
): string | null {
  const generic = genericTargetRecord(ce, targetSource);
  if (generic === undefined) return null;
  const { name, record } = generic;
  if (record._sumVariants !== undefined) {
    const variants = record._sumVariants.map((v) =>
      v.typeParams.length > 0 ? `${v.name}<${v.typeParams.join(', ')}>` : v.name
    );
    return `the sum type \`${name}\` has type parameters, so each of its variants must be declared to conform on its own: \`${variants.join('`, `')}\``;
  }
  if (record.alias === true)
    return `\`${name}\` is a structural type (\`type alias\`), and a structural type cannot conform to a protocol. Declare a nominal type (\`type ${name}<…> = …\`) instead`;
  return null;
}

/** The message of a conformance target that does not parse as a type.
 * `route` says how the variables of a conditional target are bound: by an
 * Epsil `where` clause, or by the `where` option of the host call. */
function unknownTargetMessage(
  targetSource: string,
  route: 'statement' | 'host'
): string {
  // `list<T>`: the author meant every `list<…>`.
  const parts = /^\s*([^\s<>]+)\s*<([^<>]*)>\s*$/.exec(targetSource);
  const args = parts?.[2].split(',').map((s) => s.trim());
  if (
    parts === null ||
    args === undefined ||
    !args.every((a) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(a))
  )
    return `the type \`${targetSource}\` is unknown`;
  const binding =
    route === 'statement'
      ? `with a \`where\` clause: \`type ${targetSource} is … where ${args.join(', ')}\``
      : `with the \`where\` option: \`{ where: "${args.join(', ')}" }\``;
  return `the type \`${targetSource}\` is unknown. To make every \`${parts[1]}<…>\` conform, bind its variables ${binding}`;
}

/**
 * The ground target a conformance edge stands for at a receiver of type
 * `receiver`, or `null` when the edge does not apply to it.
 *
 * The one admission test both halves of dispatch, property resolution and the
 * `conformsTo` oracle go through, so an unconditional and a conditional edge
 * can never drift apart on what "applies" means. Unconditional: the ordinary
 * `isSubtype(receiver, target)`. Conditional: the receiver must match the
 * head, and every extracted argument must satisfy the clause.
 */
function edgeTargetAt(
  ce: ProtocolReadView,
  edge: Pick<ConformanceRecord, 'target' | 'where'>,
  receiver: Type
): Type | null {
  if (edge.where === undefined)
    return isSubtype(receiver, edge.target) ? edge.target : null;
  return conditionalTargetInstance(
    edge.target,
    edge.where,
    receiver,
    conformsToOracle(ce)
  );
}

/** The ground type an edge is compared against when there is no receiver in
 * hand: its own target, or — for a conditional edge — the widest instantiation
 * of its head (every variable read as its bound). Open types must never reach
 * `isSubtype`, so every receiver-less comparison goes through this. */
function edgeComparisonTarget(edge: ConformanceRecord): Type {
  if (edge.where === undefined) return edge.target;
  return widestConditionalTarget(edge.target, edge.where);
}

/** Does the edge apply to `receiver`, or to some subtype of it? Used only by
 * static advisory verdicts, never to select an implementation. The
 * `where T is P` check asks the same question through
 * `TypeResolver.mayConform`, and the two must agree. */
function edgeCouldApply(
  ce: ProtocolReadView,
  edge: Pick<ConformanceRecord, 'target' | 'where'>,
  receiver: Type
): boolean {
  if (edgeTargetAt(ce, edge, receiver) !== null) return true;
  if (edge.where === undefined) return targetMayFit(edge.target, receiver);
  return conditionalTargetMayApply(
    edge.target,
    edge.where,
    receiver,
    conformsToOracle(ce),
    (type, protocol) => ce._typeResolver.mayConform?.(type, protocol) ?? false
  );
}

//
// ── The conformances that a program declares ─────────────────────────────────
//
// The functions of a program are canonicalized before its conformance
// statements, which are registered in source order. While the body of a
// function is canonicalized, a type can therefore have a conformance that
// the registry does not hold yet. The conformances of the program are
// announced for that time, and the static questions read them: the type of
// a property (`y.primal`), whether a call of a member can reach an
// implementation (`area(y)`), and the type `Self` of that call.
//
// An announcement registers nothing. No implementation is selected from it,
// and the statement still checks and reports its own errors.
//

type AnnouncedConformance = Pick<
  ConformanceRecord,
  'target' | 'targetKey' | 'where'
> & {
  /** The implementation keys that the conformance will have: the keys of its
   * block, and the accessors of the properties that a stored field of the
   * target satisfies. */
  keys: ReadonlySet<string>;
};

const ANNOUNCED = new WeakMap<ProtocolRecord, AnnouncedConformance[]>();

/**
 * Announce the conformance that a raw `DeclareConformance` statement with
 * the operands `ops` declares, until the returned function is called.
 *
 * A statement that names no known type or no known protocol, or whose
 * `where` clause does not parse, announces nothing: it is in error, and
 * reports it when it is canonicalized.
 */
export function announceConformance(
  ce: IComputeEngine,
  ops: ReadonlyArray<Expression>
): () => void {
  const nothing = (): void => {};
  const targetSource = typeTextOf(ops[0]);
  if (targetSource === undefined || ops[1] === undefined) return nothing;
  const where = isString(ops[2]) ? ops[2].string : undefined;
  const block = where === undefined ? ops[2] : ops[3];

  const names = isFunction(ops[1], 'List') ? ops[1].ops : [ops[1]];
  const records = new Set<ProtocolRecord>();
  for (const name of names) {
    const text = typeTextOf(name);
    const record = text === undefined ? undefined : registryRecord(ce, text);
    if (record === undefined) return nothing;
    for (const r of protocolClosureRecords(ce, record)) records.add(r);
  }

  const targets = announcedTargets(ce, targetSource, where);

  const written: string[] = [];
  if (isFunction(block, 'Dictionary'))
    for (const entry of block.ops) {
      const key = isFunction(entry, 'KeyValuePair')
        ? typeTextOf(entry.ops[0])
        : undefined;
      if (key !== undefined) written.push(key);
    }

  const added: [ProtocolRecord, AnnouncedConformance][] = [];
  for (const { target, params } of targets)
    for (const record of records) {
      const keys = new Set(
        written.filter((key) =>
          Object.prototype.hasOwnProperty.call(
            record.members,
            memberOfImplementationKey(key)
          )
        )
      );
      for (const name of fieldBackedProperties(
        ce,
        record,
        target,
        undefined,
        params
      ).satisfied)
        keys.add(`${GET_PREFIX}${name}`);
      const conformance: AnnouncedConformance = {
        target,
        targetKey: conformanceTargetKey(target, params),
        keys,
      };
      if (params !== undefined) conformance.where = params;
      const list = ANNOUNCED.get(record);
      if (list === undefined) ANNOUNCED.set(record, [conformance]);
      else list.push(conformance);
      added.push([record, conformance]);
    }

  return () => {
    for (const [record, conformance] of added) {
      const left = ANNOUNCED.get(record)?.filter((x) => x !== conformance);
      if (left === undefined || left.length === 0) ANNOUNCED.delete(record);
      else ANNOUNCED.set(record, left);
    }
    // A type computed from an announcement is not the type that the registry
    // gives when the statement was refused, so it must be computed again. A
    // registration sends this event itself.
    const refused = added.some(
      ([record, { targetKey, keys }]) =>
        !edgesOf(ce, record).some(
          (edge) =>
            edge.targetKey === targetKey &&
            [...keys].every((key) => edge.impl?.[key] !== undefined)
        )
    );
    if (refused) ce._noteStateEvent({ kind: 'config' });
  };
}

/** The {@link ConformanceRecord.targetKey} of a conformance of `target`,
 * with the variables `params` of its clause when it is conditional. */
function conformanceTargetKey(
  target: Type,
  params: readonly TypeParameter[] | undefined
): string {
  return params === undefined
    ? typeToIdentityKey(target)
    : `${typeToIdentityKey(target)} where ${clauseToString(params)}`;
}

/** The targets of a conformance statement, as {@link declareConformance}
 * reads them: one for each variant of a sum type. Empty when the target does
 * not parse. */
function announcedTargets(
  ce: IComputeEngine,
  targetSource: string,
  where: string | undefined
): { target: Type; params?: TypeParameter[] }[] {
  if (where !== undefined) {
    const conditional = parseConditionalTarget(ce, targetSource, where);
    return conditional.problem !== undefined
      ? []
      : [{ target: conditional.head, params: conditional.params }];
  }
  const variants = desugarableSumVariants(ce, targetSource);
  if (variants !== null)
    return variants.flatMap(({ target }) =>
      target === undefined ? [] : [{ target }]
    );
  const implicit = implicitConditionalTarget(ce, targetSource);
  if (implicit !== undefined)
    return [{ target: implicit.head, params: implicit.params }];
  try {
    return [{ target: parseType(targetSource, ce._typeResolver) }];
  } catch {
    return [];
  }
}

/** The announced conformances to `record`. */
function announcedOf(record: ProtocolRecord): readonly AnnouncedConformance[] {
  return ANNOUNCED.get(record) ?? [];
}

/**
 * {@link edgeTargetAt} for a registered or an announced conformance, where
 * registered and announced conformances together satisfy the clause of a
 * conditional one. `asked` holds the questions being answered: a question
 * that asks itself again is answered "no", as in `TypeResolver.conformsTo`.
 */
function programTargetAt(
  ce: ProtocolReadView,
  conformance: Pick<ConformanceRecord, 'target' | 'where'>,
  receiver: Type,
  asked: ReadonlySet<string> = new Set()
): Type | null {
  if (conformance.where === undefined)
    return edgeTargetAt(ce, conformance, receiver);
  const registered = conformsToOracle(ce);
  return conditionalTargetInstance(
    conformance.target,
    conformance.where,
    receiver,
    (type, protocol) => {
      if (registered(type, protocol)) return true;
      const key = `${typeToIdentityKey(type)} ${protocol}`;
      if (asked.has(key)) return false;
      const record = recordOfKey(
        ce._protocolRegistry as Readonly<Record<string, ProtocolRecord>>,
        protocol
      );
      if (record === undefined) return false;
      const next = new Set(asked).add(key);
      return [...edgesOf(ce, record), ...announcedOf(record)].some(
        (x) => programTargetAt(ce, x, type, next) !== null
      );
    }
  );
}

/** The announced conformances to a protocol of `records` that will have the
 * implementation key `key` and that apply to a receiver of type `receiver`,
 * each with its target at that receiver. A registered conditional
 * conformance counts too: an announced one can satisfy its clause. */
function announcedCandidates(
  ce: ProtocolReadView,
  records: readonly ProtocolRecord[],
  key: string,
  receiver: Type
): { record: ProtocolRecord; targetKey: string; target: Type }[] {
  return records.flatMap((record) =>
    [
      ...edgesOf(ce, record).filter(
        (edge) =>
          edge.where !== undefined &&
          !edge.pending &&
          edge.impl?.[key] !== undefined
      ),
      ...announcedOf(record).filter((x) => x.keys.has(key)),
    ].flatMap((conformance) => {
      const target = programTargetAt(ce, conformance, receiver);
      return target === null
        ? []
        : [{ record, targetKey: conformance.targetKey, target }];
    })
  );
}

//
// ── Conformance to a protocol that extends others ────────────────────────────
//

/**
 * The head pattern `head` with its type variables renamed in the order of
 * their first occurrence, serialized, and the renaming (original name →
 * new name). Two head patterns are THE SAME HEAD when they are identical up
 * to a renaming of their variables, which is exactly when their renamed
 * forms serialize to the same text: `list<T>` and `list<U>` are the same
 * head, `tuple<T, T>` and `tuple<T, U>` are not, and neither are `list<T>`
 * and `list<list<U>>`.
 */
function renamedHead(head: Type): {
  key: string;
  renaming: Map<string, string>;
} {
  const renaming = new Map<string, string>();
  const bindings: Record<string, Type> = Object.create(null);
  let i = 0;
  for (const name of freeTypeVariables(head)) {
    // A name no clause can spell (a clause variable is an identifier), so a
    // renamed variable never collides with a variable left as it was.
    const fresh = `#${i++}`;
    renaming.set(name, fresh);
    bindings[name] = { kind: 'variable', name: fresh };
  }
  return {
    key: typeToIdentityKey(substituteTypeVariables(head, bindings)),
    renaming,
  };
}

/** When the head patterns `a` and `b` are identical up to a renaming of
 * their variables (see {@link renamedHead}), the two renamings, which fix
 * the variable of `b` that corresponds to each variable of `a`; otherwise
 * `null`. */
function sameHead(
  a: Type,
  b: Type
): { a: Map<string, string>; b: Map<string, string> } | null {
  const ra = renamedHead(a);
  const rb = renamedHead(b);
  return ra.key === rb.key ? { a: ra.renaming, b: rb.renaming } : null;
}

/** A conditional conformance target: a head pattern and its clause. */
type ClauseTarget = { target: Type; where: readonly TypeParameter[] };

/**
 * Does the clause of `incoming` IMPLY the clause of `existing`, so that every
 * instantiation `incoming` admits is admitted by `existing`?
 *
 * The test is syntactic and sound, not complete. The two heads must be the
 * same head (see {@link sameHead}); the renaming fixes which variable of one
 * corresponds to which variable of the other. For each pair of
 * corresponding variables, the bounds must be the same type (both absent,
 * or each a subtype of the other), and every protocol of the `is` list of
 * the `existing` variable must be in the closure of the `is` list of the
 * `incoming` variable: `T is FloorRing` implies `T is PartialOrder` when
 * `FloorRing` extends `PartialOrder`, because a type that conforms to
 * `FloorRing` conforms to `PartialOrder`. The implication stays true for
 * types declared later only because a closure never loses a protocol (a
 * protocol is declared once per scope).
 */
function clauseImplies(
  ce: ProtocolReadView,
  existing: ClauseTarget,
  incoming: ClauseTarget
): boolean {
  const heads = sameHead(existing.target, incoming.target);
  if (heads === null) return false;
  const incomingByFresh = new Map<string, string>();
  for (const [name, fresh] of heads.b) incomingByFresh.set(fresh, name);
  for (const [name, fresh] of heads.a) {
    const pa = existing.where.find((p) => p.name === name);
    const other = incomingByFresh.get(fresh);
    const pb = incoming.where.find((p) => p.name === other);
    if (pa === undefined || pb === undefined) return false;
    if (pa.kind !== pb.kind) return false;
    if ((pa.bound === undefined) !== (pb.bound === undefined)) return false;
    if (
      pa.bound !== undefined &&
      pb.bound !== undefined &&
      !(isSubtype(pa.bound, pb.bound) && isSubtype(pb.bound, pa.bound))
    )
      return false;
    // A slot holds the identity keys of its protocols (`P#2`).
    const covered = new Set(
      (pb.protocols ?? []).flatMap((p) => {
        const record = recordOfKey(
          ce._protocolRegistry as Readonly<Record<string, ProtocolRecord>>,
          p
        );
        return record === undefined
          ? [p]
          : protocolClosureRecords(ce, record).map(recordKey);
      })
    );
    if (!(pa.protocols ?? []).every((p) => covered.has(p))) return false;
  }
  return true;
}

/**
 * An edge of `record`, other than the one with the same target key, through
 * which the target ALREADY conforms to `record` — or `undefined`.
 *
 * For a ground target: a settled unconditional edge whose target is the
 * target or a supertype of it, or a settled conditional edge whose clause
 * the target's arguments satisfy. For a conditional target (a head pattern
 * with its clause `params`): a settled unconditional edge whose target
 * contains the widest instantiation of the head (the test
 * {@link refreshInheritedPending} uses), or a conditional edge with the same
 * head whose clause the new clause implies (see {@link clauseImplies}); the
 * last one is returned even when it is PENDING, with `sameHead: true`,
 * because the author declared that conformance ahead of its implementation
 * and a new conformance does not take it over.
 */
function existingCoverage(
  ce: IComputeEngine,
  record: ProtocolRecord,
  target: Type,
  targetKey: string,
  params: readonly TypeParameter[] | undefined
): { edge: ConformanceRecord; sameHead: boolean } | undefined {
  for (const c of edgesOf(ce, record)) {
    if (c.targetKey === targetKey) continue;
    if (params === undefined) {
      if (!c.pending && edgeTargetAt(ce, c, target) !== null)
        return { edge: c, sameHead: false };
      continue;
    }
    if (c.where === undefined) {
      if (
        !c.pending &&
        isSubtype(widestConditionalTarget(target, params), c.target)
      )
        return { edge: c, sameHead: false };
      continue;
    }
    if (clauseImplies(ce, c as ClauseTarget, { target, where: params }))
      return { edge: c, sameHead: true };
  }
  return undefined;
}

/**
 * A conditional edge of `record` that an earlier conformance to an
 * extending protocol DERIVED (it carries the `_derived` flag, which a written statement that
 * claims the edge clears), with the same head
 * as the conditional target `target`/`params` and a clause that implies the
 * new one: `list<T> is PartialOrder where T is FloorRing`, derived from
 * `list<T> is FloorRing where T is FloorRing`, before the wider `list<T> is
 * PartialOrder where T is PartialOrder`. A block-less such edge is replaced
 * by the wider conformance; the type still conforms, because the wider
 * clause admits every argument the narrower one did.
 */
function narrowerDerivedEdge(
  ce: IComputeEngine,
  record: ProtocolRecord,
  target: Type,
  targetKey: string,
  params: readonly TypeParameter[] | undefined,
  /** The record that would hold the new edge: an edge that the
   * registration may not change is not replaced ({@link mayChangeEdge}). */
  holder: object
): ConformanceRecord | undefined {
  if (params === undefined) return undefined;
  return edgesOf(ce, record).find(
    (c) =>
      c.targetKey !== targetKey &&
      mayChangeEdge(record, c, holder) &&
      c.where !== undefined &&
      c._derived === true &&
      clauseImplies(ce, { target, where: params }, c as ClauseTarget)
  );
}

/** Whether a registration that holds its edges for `record` on `holder` (a
 * type record, a protocol record, or `record` itself for its
 * `conformances`) may fill or replace `edge`, an edge for `record`. An edge
 * held by a protocol record other than `record` belongs to the program of
 * that protocol, and is changed only by a registration with the same
 * holder; such a registration changes no other edge, as those are outside
 * its scope. Every other edge is changed by every other registration,
 * wherever it is stored: a conformance at the root is declared by a program
 * that owns the protocol, or by one that owns neither. */
function mayChangeEdge(
  record: ProtocolRecord,
  edge: ConformanceRecord,
  holder: object
): boolean {
  const own = edgeHolder(edge) ?? record;
  if (own === holder) return true;
  const heldByProtocol = (h: object) => h !== record && 'members' in h;
  return !heldByProtocol(holder) && !heldByProtocol(own);
}

/** The member a key of an implementation block implements: the key itself
 * for a function, the property name for a mangled accessor. */
function memberOfImplementationKey(key: string): string {
  return key.startsWith(GET_PREFIX) || key.startsWith(SET_PREFIX)
    ? key.slice(GET_PREFIX.length) // Same length.
    : key;
}

/** The requirements of `record` that the merged map `impl` does not answer,
 * as an author spells them (`compare`, `get hash`, `set name`). */
function missingRequirements(
  record: ProtocolRecord,
  impl: Record<string, Expression | JSImplementation> | undefined
): string[] {
  const has = (key: string): boolean =>
    impl !== undefined && Object.prototype.hasOwnProperty.call(impl, key);
  const missing: string[] = [];
  for (const [member, requirement] of Object.entries(record.members)) {
    if (requirement.kind === 'function') {
      if (!has(member)) missing.push(member);
      continue;
    }
    if (!has(`${GET_PREFIX}${member}`)) missing.push(`get ${member}`);
    if (requirement.kind === 'readwrite' && !has(`${SET_PREFIX}${member}`))
      missing.push(`set ${member}`);
  }
  return missing;
}

/** The first problem of a conformance registration: a diagnostic code, its
 * message, and optionally the arguments of the error value when they are not
 * the message alone. */
type ConformanceProblem = {
  code: string;
  message: string;
  errorArgs?: string[];
};

/** What one conformance registration does to one protocol of the expansion.
 * `none` registers nothing; `fill` installs a part on the edge with the same
 * target key; `new` registers an edge; `replace` registers an edge in place
 * of `replaced` (see {@link narrowerDerivedEdge}). */
type ExpansionStep = {
  record: ProtocolRecord;
  /** A protocol the conformance names, as opposed to an ancestor of one. */
  written: boolean;
  /** The part of the block this step installs as the edge's authored block,
   * or `undefined` for a block-less edge (or no edge at all). */
  part: Record<string, Expression | JSImplementation> | undefined;
  action: 'none' | 'fill' | 'new' | 'replace';
  /** The edge of `record` with the conformance's target key. */
  exact: ConformanceRecord | undefined;
  replaced?: ConformanceRecord;
};

/**
 * Register the conformance of `target` to each protocol of `records` and to
 * each of their ancestors — the one registration both the statement route
 * (`declareConformance`) and the host route
 * (`declareProtocolImplementationImpl`) go through. Returns the first problem,
 * or `null` on success. All or nothing: a problem found after the registry
 * was changed restores it.
 *
 * THE EXPANSION. A conformance with a block names one protocol, the
 * STATEMENT PROTOCOL `Q`. With closure `P1, …, Pn, Q`, `type T is Q { block }`
 * means `type T is P1 { part for P1 } … type T is Q { part for Q }`, where
 * the part of the block for a protocol is the subset of its members that
 * this protocol declares (well defined, because a member name is declared by
 * only one protocol of a closure). A conformance without a block registers
 * the closures of all the protocols it names, each protocol once.
 *
 * A protocol the conformance NAMES behaves as before extension existed. For
 * an ANCESTOR:
 *
 *   * With an edge for the same target key: a non-empty part fills or
 *     replaces it (`protocol-implementation-duplicate` for a second block in
 *     the same batch, and always on the host route), and so does an empty
 *     part when the edge is authored and stamped `_via: Q` (an edited cell
 *     that dropped the ancestor's members). Otherwise nothing.
 *   * When the target already conforms through another edge (see
 *     {@link existingCoverage}): nothing for an empty part, an edge for the
 *     target with a non-empty part (a more specific implementation), and
 *     `protocol-conformance-overlap` for a non-empty part under a conditional
 *     edge with the same head, whose implementation a narrower clause cannot
 *     replace.
 *   * Otherwise an edge: with the part, or BLOCK-LESS for an empty part. A
 *     block-less edge is settled by the existing rules (field backing, the
 *     marker rule, inheritance); when the conformance has a block, one left
 *     pending refuses the whole registration with
 *     `protocol-implementation-missing`.
 *
 * Every protocol that registers runs the per-protocol pre-pass
 * (`headConflictOf`, `overlapConflict`, the mutability gate) and the
 * validation of its part before anything is registered; the rollback point
 * is taken once, and the widening check of the declared effect contracts
 * runs once over all the new edges.
 *
 * Source: `docs/plans/2026-10-31-protocol-refinement.md`, rules R4–R7.
 */
function registerConformance(
  ce: IComputeEngine,
  input: {
    /** The host route: errors are thrown by the caller, an authored edge is
     * never replaced, and nothing is stamped with a batch. */
    host: boolean;
    target: Type;
    targetKey: string;
    targetSource: string;
    params: TypeParameter[] | undefined;
    /** The protocols as the author wrote them. */
    records: readonly ProtocolRecord[];
    /** The implementation block, UNGROUNDED on the statement route. Implies
     * a single protocol in `records`. */
    impl: Record<string, Expression | JSImplementation> | undefined;
    block?: Expression;
  }
): ConformanceProblem | null {
  const { host, target, targetKey, targetSource, params, records, impl } =
    input;
  const statement = impl === undefined ? undefined : records[0];

  // The expansion: the closure of each protocol the conformance names, in
  // closure order, each protocol once.
  const written = new Set<ProtocolRecord>(records);
  const order: ProtocolRecord[] = [];
  /** The protocol the conformance names whose closure brought each protocol
   * of the expansion. */
  const statementOf = new Map<ProtocolRecord, ProtocolRecord>();
  // The closure is read from the records' own parents, never by name: a
  // parent name can be shadowed in the current scope.
  const seen = new Set<ProtocolRecord>();
  for (const r of records) {
    for (const record of protocolClosureRecords(ce, r)) {
      if (seen.has(record)) continue;
      seen.add(record);
      order.push(record);
      statementOf.set(record, r);
    }
  }

  // Rule R4, and the record that holds each edge (section 4.1 of
  // `docs/plans/2026-11-30-scoped-types-and-protocols.md`).
  const holderOf = conformanceHolders(
    ce,
    target,
    targetKey,
    records,
    statementOf
  );
  if (typeof holderOf !== 'function') return holderOf;
  // A contained run (a file module) adds an edge only to a record of its
  // own. A holder `undefined` is the own list of the protocol `record`, of
  // the root: the run owns it only when the run's scope is the root.
  if (isContainedRun(ce))
    for (const record of order) {
      const holder = holderOf(record);
      assertRegistryWriteContained(
        ce,
        record.name,
        recordScope((holder ?? record) as ScopedRecord)
      );
    }

  // The split of the block into one part per protocol of the closure. A key
  // that no protocol of the closure declares stays in the statement
  // protocol's part, whose validation reports it as an unknown member.
  const parts = new Map<
    ProtocolRecord,
    Record<string, Expression | JSImplementation>
  >();
  let closureContext: ClosureContext | undefined;
  if (statement !== undefined) {
    if (order.length === 1) parts.set(statement, impl!);
    else {
      const declarer = new Map<string, ProtocolRecord>();
      for (const r of order)
        for (const member of Object.keys(r.members)) declarer.set(member, r);
      closureContext = {
        statement: statement.name,
        members: [...declarer.keys()],
      };
      for (const key of Object.keys(impl!)) {
        const owner = declarer.get(memberOfImplementationKey(key)) ?? statement;
        let part = parts.get(owner);
        if (part === undefined) {
          part = Object.create(null) as Record<
            string,
            Expression | JSImplementation
          >;
          parts.set(owner, part);
        }
        part[key] = impl![key]!;
      }
      // The statement protocol's own edge always receives its part, even an
      // empty one: an empty block claims the edge, as it always has.
      if (!parts.has(statement)) parts.set(statement, Object.create(null));
    }
  }

  // What each protocol of the expansion does. An edge with the target key
  // that this registration may not change (`foreign`, {@link mayChangeEdge}:
  // an edge of an outer scope, when this program owns only a protocol that
  // extends its protocol) is not this registration's to fill or replace. It counts as the edge for a step with
  // nothing to install; a step with a part installs it on a new edge, held
  // where this registration holds its edges, which is seen beside the outer
  // edge where its holder is visible (dispatch skips the outer edge while it
  // is pending, and prefers the more specific of two implementations).
  const steps: ExpansionStep[] = [];
  for (const record of order) {
    const holder = holderOf(record) ?? record;
    const sameKey = edgesOf(ce, record).filter(
      (c) => c.targetKey === targetKey
    );
    const exact = sameKey.find((c) => mayChangeEdge(record, c, holder));
    const foreign = exact === undefined && sameKey.length > 0;
    const step: ExpansionStep = {
      record,
      written: written.has(record),
      part: parts.get(record),
      action: 'none',
      exact,
    };
    steps.push(step);
    if (step.written) {
      if (exact !== undefined) {
        // A re-declared conformance is a no-op unless a block fills or
        // replaces the edge.
        step.action = impl !== undefined ? 'fill' : 'none';
        continue;
      }
      if (foreign && impl === undefined) continue;
      const narrower = narrowerDerivedEdge(
        ce,
        record,
        target,
        targetKey,
        params,
        holder
      );
      if (narrower !== undefined) {
        if (narrower._authored !== undefined)
          return narrowerAuthoredProblem(record, narrower, targetKey);
        step.action = 'replace';
        step.replaced = narrower;
        continue;
      }
      step.action = 'new';
      continue;
    }

    const nonEmpty =
      step.part !== undefined && Object.keys(step.part).length > 0;
    if (exact !== undefined) {
      const replacesOwnPart =
        statement !== undefined &&
        exact._authored !== undefined &&
        exact._via === statement.name;
      if (nonEmpty || replacesOwnPart) {
        step.part ??= Object.create(null);
        step.action = 'fill';
      } else step.part = undefined;
      continue;
    }
    if (!nonEmpty) step.part = undefined;
    if (foreign && !nonEmpty) continue;
    const coverage = existingCoverage(ce, record, target, targetKey, params);
    if (coverage !== undefined) {
      if (nonEmpty && coverage.sameHead)
        return {
          code: 'protocol-conformance-overlap',
          message: `\`${displayTypeText(coverage.edge.targetKey)}\` already conforms to \`${record.name}\`; its implementation of \`${Object.keys(
            step.part!
          )
            .map(memberOfImplementationKey)
            .join(
              '`, `'
            )}\` cannot be replaced from a conformance to \`${statement!.name}\` under the narrower clause \`${clauseToString(params!)}\``,
        };
      step.action = nonEmpty ? 'new' : 'none';
      continue;
    }
    const narrower = narrowerDerivedEdge(
      ce,
      record,
      target,
      targetKey,
      params,
      holder
    );
    if (narrower !== undefined) {
      if (narrower._authored !== undefined)
        return narrowerAuthoredProblem(record, narrower, targetKey);
      step.action = 'replace';
      step.replaced = narrower;
      continue;
    }
    step.action = 'new';
  }

  // The host route refuses to replace an implementation somebody WROTE: an
  // AUTHORED edge, empty or not (ruling P5). An edge carrying nothing but the
  // accessors the engine synthesized for its stored fields has no author to
  // displace.
  if (host)
    for (const step of steps)
      if (step.action === 'fill' && step.exact!._authored !== undefined)
        return {
          code: 'protocol-implementation-duplicate',
          message: `the type \`${displayTypeText(targetKey)}\` already has an implementation of the \`${step.record.name}\` protocol`,
        };

  // The per-protocol pre-pass, so a rejected conformance registers nothing
  // at all. A protocol the conformance names is always checked, as before
  // extension existed; an ancestor only when this registration changes it.
  for (const step of steps) {
    if (!step.written && step.action === 'none') continue;
    const { record } = step;
    if (!(host && step.action === 'fill')) {
      const headConflict = headConflictOf(
        ce,
        record,
        target,
        targetKey,
        params,
        step.replaced
      );
      if (headConflict !== null)
        return { code: 'protocol-conformance-overlap', message: headConflict };
      const conflict = overlapConflict(ce, record, target, targetKey, params);
      if (conflict !== null)
        return {
          code: 'protocol-conformance-overlap',
          message: host
            ? `\`${displayTypeText(targetKey)}\` overlaps \`${conflict.other}\` (meet \`${conflict.meet}\`) for the protocol \`${record.name}\`, and neither contains the other`
            : `\`${displayTypeText(targetKey)}\` overlaps \`${conflict.other}\` (meet \`${conflict.meet}\`) for the protocol \`${record.name}\`, and neither contains the other. Conform the common supertype, or disjoint refinements, instead.`,
        };
    }
    // A protocol that can modify object state is conformable only by object
    // types. Checked in the pre-pass, so a multi-protocol `is A & B` whose
    // second protocol gates registers nothing at all, and before
    // `implementationProblem` because the verdict is on the (type, protocol)
    // pair whatever the block contains.
    const gated = mutabilityGateProblem(ce, record, target, targetSource);
    if (gated !== null)
      return { code: 'protocol-requires-object', message: gated };
  }

  // A second implementation block for the same (type, protocol) pair within
  // one batch is an error; the same statement re-run in a later batch
  // replaces the implementation. The install's batch stamp distinguishes the
  // two. A re-registration of the same block — one statement registers up to
  // three times per batch: the static pre-pass canonicalizes it, then the
  // evaluation loop canonicalizes and evaluates it — is not a second block,
  // and is a no-op for that protocol. Checked before validating the block: a
  // second block is inadmissible whatever it contains.
  const batch = ce._epsilBatchId;
  if (!host && impl !== undefined && batch !== undefined) {
    for (const step of steps) {
      if (step.action !== 'fill' || step.part === undefined) continue;
      const origin = step.exact!._implOrigin;
      if (origin === undefined || origin.batch !== batch) continue;
      if (origin.block !== input.block)
        return {
          code: 'protocol-implementation-duplicate',
          message: `the type \`${displayTypeText(targetKey)}\` already has an implementation of the \`${step.record.name}\` protocol in this batch`,
        };
      // The canonical and evaluate handlers pass the same block object, so
      // their repeated registration is a no-op. Requiring a real block
      // prevents unrelated registrations without block identity from
      // aliasing one another.
      if (input.block !== undefined) step.action = 'none';
    }
  }
  if (steps.every((s) => s.action === 'none')) {
    // A block-less restatement of an edge the expansion derived claims the
    // edge: it counts as hand-written from now on, so a later wider
    // conformance no longer replaces it (see `narrowerDerivedEdge`).
    for (const s of steps)
      if (s.written && s.exact !== undefined) delete s.exact._derived;
    return null;
  }

  // Apply `Self` substitution once per part, before it is validated or
  // stored. Every downstream consumer — validation, the effect walk,
  // dispatch's `apply()`, the literal's own `.type` arrow — reads the stored
  // literal with an ordinary resolver that does not know `Self`. See
  // {@link groundedImplementationLiteral}. Then validate every part before
  // storing anything: a rejected block must leave the previous
  // implementation (and `pending`) untouched, so that a re-run with an
  // edited, broken block does not destroy a working one.
  for (const step of steps) {
    if (step.action === 'none' || step.part === undefined) continue;
    if (!host)
      step.part = groundedImplementationBlock(
        ce,
        step.part,
        target,
        targetKey,
        params
      );
    const failure = implementationProblem(
      ce,
      step.record,
      target,
      targetKey,
      step.part,
      params,
      closureContext
    );
    if (failure !== null) return failure;
  }
  for (const step of steps)
    if (step.action !== 'none' && step.part !== undefined)
      markValidatedImplementations(step.part);

  // Registering a conformance can WIDEN a dispatcher's DERIVED effect set (the
  // union over the conformers of a bare requirement), and a function annotated
  // `pure` that calls through that dispatcher then declares something that is
  // no longer true. Such a statement is BLOCKED, not merely flagged — the same
  // polarity as an `Assign` that violates a declared type — but the contracts
  // can only be re-derived against the live registry, so the registration
  // happens first and is undone if it falsifies a contract. A contract that is
  // already false before the registration is not its fault.
  const falseBefore = conformanceWideningViolations(ce);
  const restore = ce._protocolRegistryRollbackPoint();
  /** The block-less edges this registration derived for an ancestor while
   * the conformance carries a block: each must be settled at once. */
  const derivedBlockLess: {
    record: ProtocolRecord;
    edge: ConformanceRecord;
  }[] = [];

  for (const step of steps) {
    // A written step that claims an existing edge (it fills the edge, or
    // restates it block-less) makes the edge hand-written: a later wider
    // conformance no longer replaces it (see `narrowerDerivedEdge`). The
    // rollback point above restores the flag.
    if (
      step.written &&
      step.exact !== undefined &&
      (step.action === 'fill' || step.action === 'none')
    )
      delete step.exact._derived;
    if (step.action === 'none') continue;
    const { record } = step;
    let edge: ConformanceRecord;
    if (step.action === 'fill') edge = step.exact!;
    else {
      // A replaced edge is removed rather than edited, so the rollback point
      // (which copies the edge list) restores it.
      if (step.action === 'replace') removeEdge(record, step.replaced!);
      edge = {
        target,
        targetKey,
        // Settled below, once the edge exists: field backing is derived from
        // the edge (its target's layout and its own block), and an edge with
        // no block at all is settled by `refreshInheritedPending`.
        pending: true,
        declaredByStatement: !host,
      };
      if (params !== undefined) edge.where = params;
      // An edge for an ancestor the author did not write is derived, with
      // or without a block: a later wider conditional conformance to that
      // ancestor replaces it (see `narrowerDerivedEdge`).
      if (!written.has(record)) edge._derived = true;
      addEdge(record, edge, holderOf(record));
    }
    if (step.part !== undefined) {
      edge._authored = step.part;
      edge.impl = step.part;
      // The stamp rides with the implementation: an install from outside a
      // batch leaves it unstamped and replaces freely. The host route never
      // stamps.
      if (!host) {
        if (batch === undefined) delete edge._implOrigin;
        else edge._implOrigin = { batch, block: input.block };
      }
      // Field backing is settled against the edge as it now stands: the
      // block just installed replaces whatever accessors the engine had
      // synthesized, and a property the block does not implement may be
      // covered by a stored field of the same name.
      edge.pending = !settleFieldBacking(ce, record, edge);
    } else if (statement !== undefined) derivedBlockLess.push({ record, edge });
    // The statement protocol that installed the part. A block-less
    // conformance never sets or clears it.
    if (statement !== undefined) {
      if (record === statement) delete edge._via;
      else edge._via = statement.name;
    }
    // The new edge may inherit an implementation registered for a supertype,
    // and (with a block of its own) may fulfil impl-less subtype edges.
    refreshInheritedPending(ce, record);
    // A conformance addition must invalidate cached static-dispatch
    // decisions, so it is a `config` event (all axes), not a `declare`.
    ce._noteStateEvent({ kind: 'config' });
    ce._noteConformanceRegistryChange();
  }

  // An ancestor whose part is empty must be complete on the spot when the
  // conformance carries a block: the author wrote the implementation, and a
  // member of an ancestor left out of it is a hole, not a forward
  // declaration.
  for (const { record, edge } of derivedBlockLess) {
    if (!edge.pending) continue;
    restore();
    const missing = missingRequirements(record, edge.impl);
    return {
      code: 'protocol-implementation-missing',
      message: `the \`${record.name}\` protocol, which \`${statement!.name}\` extends, expects a definition of \`${(missing.length > 0 ? missing : Object.keys(record.members)).join('`, `')}\``,
    };
  }

  const violations = newWideningViolations(ce, falseBefore);
  if (violations.length > 0) {
    // The rollback thunk emits its own `config` state event and bumps the
    // conformance version when it restores anything, so the unions derived
    // while the registration stood are not served to the restored world.
    // Nothing is emitted here on top of that.
    restore();
    return {
      code: 'conformance-widens-declared-contract',
      message: wideningRejectionMessage(violations),
    };
  }
  return null;
}

/** The nominal type record that a conformance target names: the record of
 * `Point`, of `Box<integer>` or of the head `Box<T>` of a conditional
 * target. `undefined` for a library type and a structural target. */
function nominalRecordOf(
  ce: IComputeEngine,
  target: Type
): TypeReference | undefined {
  if (typeof target !== 'object' || target.kind !== 'reference')
    return undefined;
  if (target.alias) return undefined;
  return recordOfKey(ce._typeRegistry, target.key ?? target.name);
}

/**
 * Rule R4 and the owner of the edges of a conformance
 * (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 4.1).
 *
 * A program declares a conformance only for a type or a protocol that it
 * declares itself, or that is declared at the root. Otherwise the result is
 * the problem `protocol-conformance-not-owned`.
 *
 * On success, a function from a protocol of the expansion to the record that
 * holds its edge (`conformance-store.ts`):
 *
 * - the type record, when the program declares the type;
 * - the protocol the conformance names, when the program declares it and
 *   not the type, and the protocol is not declared at the root; `undefined`
 *   (the protocol's own list) when it is;
 * - otherwise the type record for a nominal type, and the protocol's own
 *   list for a library type or a structural target.
 *
 * A program is a compilation unit: its batch. A host call is a unit of its
 * own, so it owns nothing that an earlier call declared.
 */
function conformanceHolders(
  ce: IComputeEngine,
  target: Type,
  targetKey: string,
  written: readonly ProtocolRecord[],
  statementOf: ReadonlyMap<ProtocolRecord, ProtocolRecord>
): ConformanceProblem | ((record: ProtocolRecord) => object | undefined) {
  const type = nominalRecordOf(ce, target);
  const batch = ce._epsilBatchId;
  const owns = (r: ScopedRecord) =>
    batch !== undefined && recordUnit(r) === batch;
  const atRoot = (r: ScopedRecord) =>
    isRootDeclarationScope(ce, recordScope(r));
  const ownsType = type !== undefined && owns(type);
  if (!ownsType && type !== undefined && !atRoot(type))
    for (const p of written)
      if (!owns(p) && !atRoot(p))
        return {
          code: 'protocol-conformance-not-owned',
          message: `the conformance of \`${displayTypeText(targetKey)}\` to \`${p.name}\` is declared by a program that declares neither: a program declares a conformance only for a type or a protocol that it declares itself, or that is declared at the root`,
        };
  return (record) => {
    if (ownsType) return type;
    const statement = statementOf.get(record) ?? record;
    if (owns(statement)) return atRoot(statement) ? undefined : statement;
    return type;
  };
}

/** `protocol-conformance-overlap` for a wider conformance declared after a
 * narrower one that an extending protocol derived WITH an implementation.
 *
 * The second message, for an edge without a `_via` stamp, is a defensive
 * fallback that no path reaches today: a derived edge receives an authored
 * part only from a statement with a block, which stamps `_via`, and a block
 * of the ancestor protocol itself is a written step, which clears
 * `_derived`, so the edge is no longer derived and this function is not
 * called for it. */
function narrowerAuthoredProblem(
  record: ProtocolRecord,
  narrower: ConformanceRecord,
  targetKey: string
): ConformanceProblem {
  const via = narrower._via;
  return {
    code: 'protocol-conformance-overlap',
    message:
      via !== undefined
        ? `\`${displayTypeText(narrower.targetKey)}\` already conforms to \`${record.name}\` with an implementation given in a conformance to \`${via}\`; the wider conformance \`${displayTypeText(targetKey)}\` must be declared before the conformance to \`${via}\` (in a new engine if the program already ran)`
        : `\`${displayTypeText(narrower.targetKey)}\` already conforms to \`${record.name}\` with an implementation; the wider conformance \`${displayTypeText(targetKey)}\` must be declared before it (in a new engine if the program already ran)`,
  };
}

/**
 * Register the conformance of `targetSource` to each of `protocolNames`,
 * optionally with an implementation block.
 *
 * Returns an `Error` value on failure and `null` on success — the shared
 * contract of the statement helpers in `library/core.ts` (errors are values,
 * never throws to the host). Used by both the canonical and evaluate
 * handler of `DeclareConformance`.
 *
 * An implementation block is validated against the protocol's requirements
 * before anything is stored: on failure the previous
 * implementation — and the edge's `pending` flag — are left exactly as they
 * were, and the first problem comes back as the error value.
 *
 * `options.where` makes it a conditional conformance: `targetSource` is then a
 * head pattern naming the clause's variables (`list<T>`).
 *
 * `options.block` is the implementation-block expression the statement carries
 * and provides identity for the same-batch duplicate rule; see
 * {@link ConformanceRecord._implOrigin}).
 */
export function declareConformance(
  ce: IComputeEngine,
  targetSource: string,
  protocolNames: readonly string[],
  impl?: Record<string, Expression | JSImplementation>,
  options?: {
    where?: string;
    block?: Expression;
  }
): Expression | null {
  assertDocumentRegistryWritable(ce);
  // A contained run is checked when the holders of the edges are known
  // (`registerConformance()`).
  if (protocolNames.length === 0)
    return ce.error([
      'protocol-conformance-target-invalid',
      'Expected at least one protocol name',
    ]);

  // An implementation block belongs to one protocol; with `&` there is no way
  // to say which requirement a member implements.
  if (impl !== undefined && protocolNames.length > 1)
    return ce.error([
      'protocol-implementation-split',
      `provide a separate implementation block for each of \`${protocolNames.join('`, `')}\``,
    ]);

  const records: ProtocolRecord[] = [];
  for (const p of protocolNames) {
    const record = lookupRecord(ce._protocolRegistry, p, ce);
    if (record === undefined)
      return ce.error(['protocol-unknown', `the protocol \`${p}\` is unknown`]);
    records.push(record);
  }

  // A SUM type is a transparent ALIAS of its variants, so it cannot conform
  // itself. The whole-sum spelling desugars instead — one ordinary edge per
  // variant, each with `Self` bound to that variant — which is exactly what
  // writing the block once per variant does. A CONDITIONAL conformance is not
  // desugared: each variant carries its own subset of the sum's type
  // parameters, so the head pattern of the `where` clause has no per-variant
  // spelling; it keeps the alias rejection below. (User ruling of 2026-09-22.)
  if (options?.where === undefined) {
    const desugared = declareSumConformance(
      ce,
      targetSource,
      records,
      impl,
      options
    );
    if (desugared !== undefined) return desugared;
  }

  // The target arrives as type-expression source, like `DeclareType`'s body. A
  // conditional target is parsed with its clause, which binds the head's
  // variables.
  const whereText = options?.where;
  let target: Type;
  let params: TypeParameter[] | undefined;
  if (whereText !== undefined) {
    const conditional = parseConditionalTarget(ce, targetSource, whereText);
    if (conditional.problem !== undefined)
      return ce.error([
        'protocol-conformance-target-invalid',
        conditional.problem,
      ]);
    target = conditional.head;
    params = conditional.params;
  } else {
    const implicit = implicitConditionalTarget(ce, targetSource);
    if (implicit !== undefined) {
      target = implicit.head;
      params = implicit.params;
    } else {
      try {
        target = parseType(targetSource, ce._typeResolver);
      } catch {
        const generic = genericTargetProblem(ce, targetSource);
        if (generic !== null)
          return ce.error(['protocol-conformance-target-invalid', generic]);
        return ce.error([
          'protocol-target-unknown',
          unknownTargetMessage(targetSource, 'statement'),
        ]);
      }
    }
  }

  const problem = conformanceTargetProblem(
    target,
    targetSource,
    protocolNames,
    params !== undefined
  );
  if (problem !== null)
    return ce.error(['protocol-conformance-target-invalid', problem]);

  const targetKey = conformanceTargetKey(target, params);

  const failure = registerConformance(ce, {
    host: false,
    target,
    targetKey,
    targetSource,
    params,
    records,
    impl,
    block: options?.block,
  });
  if (failure === null) return null;
  return ce.error([
    failure.code,
    ...(failure.errorArgs ?? [failure.message]),
  ] as [string, string, ...string[]]);
}

/**
 * The variants of the sugar-declared sum `name`, each with its name and the
 * record that the sum's definition holds, or `null` when a conformance of
 * `name` is not a whole-sum conformance to desugar.
 *
 * A GENERIC sum is excluded: each variant is declared with the subset of the
 * sum's type parameters that occurs in its own payload (`leaf` takes none
 * while `node<T>` takes one), so `type tree<T> is P` has no single per-variant
 * spelling. Such a target falls through to the ordinary alias rejection.
 */
function desugarableSumVariants(
  ce: IComputeEngine,
  name: string
): { name: string; target: Type | undefined }[] | null {
  const record = lookupRecord(ce._typeRegistry, name, ce);
  const variants = record?._sumVariants;
  if (record === undefined || variants === undefined) return null;
  if (record.typeParams !== undefined && record.typeParams.length > 0)
    return null;
  if (variants.some((v) => v.typeParams.length > 0)) return null;
  return variants.map((v) => ({
    name: v.name,
    target: variantOfSum(record, v.name),
  }));
}

/**
 * Register the conformance of a SUM type as one edge per variant, or return
 * `undefined` when `targetSource` does not name a sum whose conformance
 * desugars (the caller then takes the ordinary single-target route).
 *
 * Like every conformance registration, this is all-or-nothing: the variant
 * list is checked before anything is registered, and a failure on one variant
 * restores the protocol registry to the state it had on entry.
 */
function declareSumConformance(
  ce: IComputeEngine,
  targetSource: string,
  records: readonly ProtocolRecord[],
  impl: Record<string, Expression | JSImplementation> | undefined,
  options?: { block?: Expression }
): Expression | null | undefined {
  const variants = desugarableSumVariants(ce, targetSource);
  if (variants === null) return undefined;

  const protocolNames = records.map((r) => r.name);

  // Every variant must itself be a legal conformance target. Each target is
  // the record that the sum's definition holds, never the variant name read
  // again in the current scope: a scope may declare that name again, and the
  // conformance is then still the one of the sum's own variant. The whole
  // spelling is rejected naming the variant that cannot conform: the
  // single-target message names neither the variant nor the sum, and on this
  // route both are needed to find the problem.
  const targets: Type[] = [];
  for (const { name: variant, target } of variants) {
    if (target === undefined)
      return ce.error([
        'protocol-conformance-target-invalid',
        `the variant \`${variant}\` of the sum type \`${targetSource}\` is not a known type`,
      ]);
    const problem = conformanceTargetProblem(target, variant, protocolNames);
    if (problem !== null)
      return ce.error([
        'protocol-conformance-target-invalid',
        `the conformance target \`${targetSource}\` is a sum type, and its variant \`${variant}\` cannot conform: ${problem}`,
      ]);
    targets.push(target);
  }

  // `Self` is grounded as the text of the name of each variant, read in the
  // scope of the implementation: the table of resolved names that the
  // registration and the implementations read names each variant's record,
  // also where a type of the same name shadows it.
  const outer = ce._typeNames;
  const table = new Map(outer?.table ?? []);
  for (const [i, target] of targets.entries())
    table.set(variants[i].name, target as ScopedRecord);
  const context = { ...outer, table, record: true };

  const restore = ce._protocolRegistryRollbackPoint();
  for (const [i, target] of targets.entries()) {
    // The block is passed UNGROUNDED to each variant: the registration binds
    // `Self` to the target it is registering, which is what makes the
    // whole-sum spelling equivalent to writing the block once per variant.
    const failure = withTypeNames(ce, context, () =>
      registerConformance(ce, {
        host: false,
        target,
        targetKey: typeToIdentityKey(target),
        targetSource: variants[i].name,
        params: undefined,
        records,
        impl,
        block: options?.block,
      })
    );
    if (failure !== null) {
      restore();
      return ce.error([
        failure.code,
        ...(failure.errorArgs ?? [failure.message]),
      ] as [string, string, ...string[]]);
    }
  }

  return null;
}

/** A DECLARED effect contract that a conformance registration has falsified —
 * one entry of the `conformance-widens-declared-contract` diagnostic. */
export interface WideningViolation {
  /** The name the contract-holder is bound to. */
  name: string;
  /** The effect set its own declaration states; `undefined` is the empty set,
   * spelled `pure` in the diagnostic. */
  declared: EffectSet | undefined;
  /** What re-deriving its body now yields. */
  inferred: EffectSet | undefined;
  /** The labels of {@link inferred} the ceiling {@link declared} does not
   * admit. */
  exceeding: EffectSet;
}

/**
 * Every DECLARED effect contract this engine currently holds that the registry
 * — as it stands right now — has falsified.
 *
 * A protocol dispatcher's effect set is DERIVED from the conformers of a bare
 * requirement, so registering a conformance can widen it, and a function
 * annotated `pure` that calls through that dispatcher then declares something
 * untrue. The engine therefore re-derives, after a registration, the effect set
 * of every definition that carries an EXPLICIT effect specifier. That index is
 * small by construction: a bare arrow leaves effects on the inferred track, so
 * an annotation is a deliberate act, and a definition with no body of its own —
 * a host-implemented library operator — has nothing to re-derive and cannot be
 * violated by anything in this registry.
 *
 * Transitivity needs no dependency graph: re-derivation walks bodies and reads
 * each callee's effect set through the definition getters, which consult the
 * dispatcher derivers, so a contract that reaches a dispatcher only through
 * intermediate functions is caught as well.
 *
 * A holder whose re-derivation throws, or whose walk hit an unresolved named
 * head, is skipped — the walk has nothing to say about it, the same trusted
 * posture the install-time annotation check takes for an opaque head
 * (`boxed-operator-definition.ts`).
 *
 * The assignment of a function literal to a name reads the same scan
 * (`assignFn()`, `engine-declarations.ts`): a contract that walks the
 * literal a binding holds is falsified when the binding gets a new one.
 * That scan alone passes `skipTrusted`: a contract installed while one of the
 * heads it calls had no definition is trusted for all of its heads, and an
 * assignment to any of them does not check it (`docs/EFFECTS-MODEL.md`,
 * "Dependency order"). The scans of a conformance registration check every
 * contract, trusted or not.
 *
 * (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is an effect".)
 */
export function conformanceWideningViolations(
  ce: IComputeEngine,
  options?: { skipTrusted?: boolean }
): WideningViolation[] {
  // Check on each side of the assignment: it can install the first contract.
  if (options?.skipTrusted && !mayHaveEffectContracts(ce)) return [];
  const violations: WideningViolation[] = [];
  const seenNames = new Set<string>();
  const seenDefs = new Set<BoxedDefinition>();
  let scope: Scope | null = ce.context.lexicalScope;
  while (scope) {
    for (const [name, def] of scope.bindings) {
      // Innermost binding wins: an outer definition of a shadowed name cannot
      // be called, so its contract cannot be exercised.
      if (seenNames.has(name)) continue;
      // The outermost scope has no more names to shadow. Most of its
      // bindings are library operators with no function literal to check.
      if (scope.parent) seenNames.add(name);
      if (isOperatorDef(def)) {
        const entry = deferredLibraryEntry(def);
        if (
          entry &&
          (entry.evaluate === undefined || typeof entry.evaluate === 'function')
        )
          continue;
        if (!def.operator.effectsDeclared) continue;
      } else if (!isValueDef(def) || !def.value.effectsDeclared) continue;
      // One definition record bound under two names is one contract.
      if (seenDefs.has(def)) continue;
      seenDefs.add(def);
      const violation = contractViolation(
        ce,
        name,
        def,
        options?.skipTrusted ?? false
      );
      if (violation !== null) violations.push(violation);
    }
    scope = scope.parent;
  }
  return violations;
}

/**
 * The declared contracts that a change has falsified: those that are false now
 * by an effect that `falseBefore`, the result of
 * {@link conformanceWideningViolations} before the change, does not already
 * report for the same name. `exceeding` holds only the effects that the change
 * added.
 *
 * A contract can be false before the change: a function that states `pure` and
 * calls a function defined later is accepted, and is false when the later
 * definition draws. That is not the fault of an unrelated change.
 */
export function newWideningViolations(
  ce: IComputeEngine,
  falseBefore: readonly WideningViolation[],
  options?: { skipTrusted?: boolean }
): WideningViolation[] {
  const before = new Map(falseBefore.map((v) => [v.name, v.exceeding]));
  return conformanceWideningViolations(ce, options).flatMap((v) => {
    const known = before.get(v.name);
    if (known === undefined) return [v];
    if (known === 'any' || isEffectSubset(v.exceeding, known)) return [];
    // An unknown effect set (`'any'`) has no labels to take away.
    if (v.exceeding === 'any') return [v];
    const added = v.exceeding.filter((label) => !known.includes(label));
    return [{ ...v, exceeding: added }];
  });
}

/** Is `def` a declared-effect contract the current registry has falsified?
 * See {@link conformanceWideningViolations} for the rule; this is the per-
 * definition half, which reads the contract off whichever half of the binding
 * carries it. */
function contractViolation(
  ce: IComputeEngine,
  name: string,
  def: BoxedDefinition,
  skipTrusted: boolean
): WideningViolation | null {
  if (isOperatorDef(def)) {
    const operator = def.operator;
    // No body, no re-derivation: a host operator's declared set describes host
    // code, which no conformance can change.
    if (
      skipTrusted &&
      (operator as { _contractTrusted?: boolean })._contractTrusted
    )
      return null;
    const literal = operator._lambdaLiteral;
    if (literal === undefined) return null;
    // For a CONTRACT definition this getter is the stated set verbatim: a
    // declared contract never installs a `_deriveEffects` hook (see
    // `boxed-operator-definition.ts`, "A declared contract never re-derives").
    return exceededContract(ce, name, literal, operator.effects);
  }
  if (isValueDef(def)) {
    const value = def.value;
    const declared = signatureEffects(value.type.type);
    if (declared === undefined) return null;
    const literal = value.value;
    if (literal === undefined || !isFunction(literal, 'Function')) return null;
    return exceededContract(ce, name, literal, declared);
  }
  return null;
}

/** Re-derive `literal`'s effect set and compare it against the `declared`
 * contract, `null` when the contract still holds (or when the walk has nothing
 * to say). `name` rides as the walk's self-name so a recursive body does not
 * read its own head as an unknown. */
function exceededContract(
  ce: IComputeEngine,
  name: string,
  literal: Expression,
  declared: EffectSet | undefined
): WideningViolation | null {
  let inferred: ReturnType<typeof inferFunctionLiteralEffects>;
  try {
    inferred = inferFunctionLiteralEffects(ce, literal, { selfName: name });
  } catch {
    return null;
  }
  if (inferred.unresolvedHead) return null;
  if (isEffectSubset(inferred.effects, declared)) return null;
  const excess = subtractEffects(
    inferred.effects,
    declared === undefined || declared === 'any' ? undefined : declared
  );
  return {
    name,
    declared,
    inferred: inferred.effects,
    // An `'any'` (or co-finite) excess has no enumerable labels: it is the top
    // of the lattice, "unknown effects".
    exceeding:
      excess === undefined || excess === 'any' || isCoFiniteEffects(excess)
        ? 'any'
        : excess,
  };
}

/** The `conformance-widens-declared-contract` message of a conformance
 * registration: every violated dependent, with the set it declares, the set it
 * would now infer, and the labels that exceed its ceiling, followed by the
 * available remedies. */
function wideningRejectionMessage(
  violations: readonly WideningViolation[]
): string {
  const text = (effects: EffectSet | undefined): string =>
    effects === undefined ? 'pure' : effectSetToString(effects);
  const each = violations
    .map(
      (v) =>
        `\`${v.name}\` declares \`${text(v.declared)}\` but would infer \`${text(v.inferred)}\` (exceeding: \`${text(v.exceeding)}\`)`
    )
    .join('; ');
  return `registering this conformance would make dispatched calls more effectful than declared contracts allow: ${each}. Widen or remove those effect annotations, or do not register this conformance`;
}

/**
 * Does `impl` cover every requirement of `members`?
 *
 * Coverage here means only the keys that must be present, never the signature
 * or the
 * type of what they are bound to (that is {@link implementationProblem}). An
 * empty block on a protocol WITH requirements therefore leaves the conformance
 * pending instead of silently fulfilling it. Kept as the cheap pre-check on
 * the `pending` flag: a stored block has already been validated,
 * so on that path this can only answer `true`.
 *
 * Property keys use the `__get__x` / `__set__x` mangling. A semantic protocol
 * with no members is covered by every block, including no block.
 */
function implCoversRequirements(
  members: Record<string, ProtocolMember>,
  impl: Record<string, Expression | JSImplementation> | undefined
): boolean {
  const names = Object.keys(members);
  if (names.length === 0) return true;
  if (impl === undefined) return false;

  // The block may come from a host with an ordinary (prototyped) object, so
  // membership is an OWN-key question: `'toString' in impl` must not pass.
  const has = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(impl, key);

  for (const member of names) {
    const kind = members[member]!.kind;
    if (kind === 'function') {
      if (!has(member)) return false;
      continue;
    }
    if (!has(`${GET_PREFIX}${member}`)) return false;
    if (kind === 'readwrite' && !has(`${SET_PREFIX}${member}`)) return false;
  }
  return true;
}

//
// ── Field-backed property satisfaction (Appendix B, "Objects and protocols") ─
//
// A property requirement of a protocol is satisfied, with no `get`/`set`
// written, by a STORED FIELD of the same name on a conforming OBJECT type:
// `readwrite` when the field's type is exactly the property's type (the getter
// direction would admit a narrower field and the setter direction a wider one,
// so the only type satisfying both is the property's own), `readonly` when the
// field's type is the property's type or a subtype (only the getter direction
// exists, so the ordinary covariant rule applies).
//
// Satisfaction is implemented by SYNTHESIZING the accessors and registering
// them in the conformance edge's implementation map under the same mangled
// keys an authored block would use, so the INTERPRETED tiers — dispatch
// selection, property reads, property writes — need no special case: they
// find a handler where they always look.
//
// The compiled tier is the exception, and it fails closed. A synthesized
// accessor is a host callback, and the compile planner refuses host
// candidates (`compilation/protocol-dispatch.ts`), so a compiled qualified
// read or write on a field-backed type declines and the expression stays
// interpreted. The JavaScript operations for direct local field accesses
// do not invoke protocol callbacks.
//

/** An accessor the engine synthesized for a field-backed property, as opposed
 * to one the author wrote. The marker carries the field's name, and is what
 * lets a later re-derivation (a new implementation block) tell the engine's
 * own entries from the author's and strip them. */
type FieldBackedImplementation = JSImplementation & { _fieldBacked: string };

function isFieldBacked(
  value: Expression | JSImplementation
): value is FieldBackedImplementation {
  return typeof (value as FieldBackedImplementation)._fieldBacked === 'string';
}

/**
 * Which property requirements of `record` the stored fields of `target`
 * satisfy, and which names are declared BOTH as a stored field and as an
 * explicit accessor in `impl`.
 *
 * Field backing applies to object types only. A record, a primitive, the bare
 * `object` type (which promises that fields exist without naming them, so no
 * field type can be read off it), and a conditional conformance all get none.
 * A conditional conformance's target is a head pattern rather than a ground
 * layout, so there is no single
 * set of stored fields to match a requirement against.
 *
 * A requirement whose type does not parse at `Self = target` is skipped rather
 * than reported here: the signature-mismatch path in
 * {@link implementationProblem} owns that diagnostic.
 */
function fieldBackedProperties(
  ce: IComputeEngine,
  record: ProtocolRecord,
  target: Type,
  impl: Record<string, Expression | JSImplementation> | undefined,
  params?: readonly TypeParameter[]
): { satisfied: Set<string>; conflicts: string[] } {
  const satisfied = new Set<string>();
  const conflicts: string[] = [];
  if (params !== undefined) return { satisfied, conflicts };
  const layout = objectLayoutOfType(target);
  if (layout === undefined) return { satisfied, conflicts };

  const resolver = selfSubstitutingResolver(
    ce._typeResolver,
    target,
    typeToString(target)
  );
  const owns = (host: object, key: string): boolean =>
    Object.prototype.hasOwnProperty.call(host, key);

  for (const [name, member] of Object.entries(record.members)) {
    if (member.kind === 'function') continue;
    if (!owns(layout.elements, name)) continue;
    const field = layout.elements[name]!;
    if (
      impl !== undefined &&
      (owns(impl, `${GET_PREFIX}${name}`) || owns(impl, `${SET_PREFIX}${name}`))
    ) {
      conflicts.push(name);
      continue;
    }
    let declared: Type;
    try {
      declared = parseType(
        member.type,
        storedTextResolver(resolver, recordNames(record))
      );
    } catch {
      continue;
    }
    if (fieldSatisfiesRequirement(field, declared, member.kind))
      satisfied.add(name);
  }
  return { satisfied, conflicts };
}

/**
 * May a stored field of type `field` stand in for a property requirement of
 * type `declared` and the given kind?
 *
 * `readwrite` demands the two types be the same: the getter direction alone
 * would admit a narrower field and the setter direction alone a wider one, so
 * the only type satisfying both is the property's own. `readonly` has only the
 * getter direction, so the ordinary covariant rule applies and a subtype is
 * enough.
 *
 * Asked by {@link fieldBackedProperties}, which decides at registration time
 * whether to synthesize accessors from the type registry's layout. Should the
 * `readonly` writability axis ever be revisited (the open `readonly` ruling),
 * this is the one function to change.
 */
function fieldSatisfiesRequirement(
  field: Type,
  declared: Type,
  kind: 'readonly' | 'readwrite'
): boolean {
  if (kind === 'readwrite')
    return isSubtype(field, declared) && isSubtype(declared, field);
  return isSubtype(field, declared);
}

/**
 * The synthesized getter of a field-backed property: a pure load of the stored
 * slot, which runs no user code.
 *
 * On the interpreted route, the read path recognizes the `_fieldBacked` marker
 * and loads the slot itself (see {@link evaluateProtocolProperty}), so this
 * callback is the fallback for any other invoker; it answers `undefined` for a
 * receiver that is not an object — or one whose layout has no such
 * slot — which the boxing layer turns into `Nothing`. Declining rather than
 * refusing is appropriate here, unlike in {@link fieldSetter}: a read
 * that cannot be answered has always stayed symbolic, while a write that
 * cannot be performed must not report success.
 *
 * The compile planner refuses this host callback.
 */
function fieldGetter(name: string): FieldBackedImplementation {
  return {
    host: (self: Expression) => {
      if (!isObject(self)) return undefined;
      // The receiver's own layout has to carry the slot: loading a slot off
      // an instance whose layout never declared the field would answer for a
      // name it does not have.
      //
      // A receiver with no introspectable layout at all (the bare `object`
      // type, or a nominal whose definition has gone) is exempt, exactly as it
      // is in `fieldSetter`: the missing field type
      // there means "this layout cannot be read", not "this layout lacks the
      // field", and the slot is the only authority left.
      if (
        objectLayoutOfType(self.type.type) !== undefined &&
        self._fieldType(name) === undefined
      )
        return undefined;
      return self._field(name);
    },
    _fieldBacked: name,
  };
}

/**
 * The synthesized setter of a field-backed `readwrite` property: it stores the
 * value into the slot and returns the RECEIVER.
 *
 * Returning the receiver is a convention rather than a requirement — a store
 * discards whatever a `set` handler returns — but it is the useful one: an
 * authored setter that hands the receiver back can be called directly, and it
 * reads as what the write is, a modification of the object every other
 * reference to it also sees.
 *
 * The value is re-checked against the field's DECLARED type in the
 * instance's layout. The caller has already checked it against the property's
 * declared type, and for a `readwrite` requirement the two are the same type
 * by construction — this is the only check an invoker that reaches this
 * callback directly passes through.
 *
 * Like the getter, this is a host callback, so the compile planner refuses it.
 */
function fieldSetter(
  ce: IComputeEngine,
  name: string
): FieldBackedImplementation {
  return {
    host: (self: Expression, value: Expression) => {
      if (!isObject(self) || value === undefined) return undefined;
      const expected = self._fieldType(name);
      if (expected === undefined) {
        // A receiver whose layout DOES name its fields and does not include
        // this one is refused rather than given a new slot: storing would give
        // that one instance a slot its own layout does not declare — every
        // read of it through the type would then disagree with every other
        // instance. The getter refuses the mirror case.
        //
        // A receiver with NO introspectable layout (the bare `object` type, or
        // a nominal whose definition has gone) is a different situation, and
        // the same absence stands for it: nothing here can say the field is
        // wrong, and a message advising the author to "rebuild it from the
        // current declaration of `object`" would name a declaration that does
        // not exist. Such a receiver stores unchecked, exactly as it did before
        // any of this — the value has already been checked against the
        // property's own declared type by every caller.
        if (objectLayoutOfType(self.type.type) === undefined) {
          self._store(name, value);
          return self;
        }
        return ce.error([
          'protocol-implementation-missing',
          `\`${name}\` cannot be written on this value: it was constructed with a layout that has no stored field \`${name}\`. Rebuild it from the current declaration of \`${typeToString(self.type.type)}\`.`,
        ]);
      }
      const checked = checkType(ce, value, expected);
      if (!checked.isValid) return checked;
      self._store(name, value);
      return self;
    },
    _fieldBacked: name,
  };
}

/**
 * Re-derive this edge's field-backed accessors and register them, returning
 * whether the edge's implementation now COVERS the protocol's requirements.
 *
 * Idempotent by construction: the merged map is rebuilt from the author's
 * block ({@link ConformanceRecord._authored}) and the target's layout. The
 * rebuild also PRESERVES the map when nothing about it changed (same keys,
 * same author entries, same field-backed names): the registry's rollback thunk
 * compares `impl` by reference to decide whether it restored anything, so a
 * fresh-but-equal object on every conformance registration would emit spurious
 * `config` state events and invalidate caches that are still valid.
 *
 * Settling a BLOCK-LESS edge is what lets an object type's stored field beat
 * an accessor it would otherwise inherit: the edge now carries an
 * implementation of that key, and its target is the more specific one, so
 * ordinary selection prefers it over a supertype's written accessor — while
 * every member the fields do not answer is still inherited. Appendix A's "most
 * specific implementation wins" and Appendix B's "satisfied automatically by a
 * stored field" agree here, and the field is what the type itself says the
 * property is.
 *
 * The layout is read from the type registry. A declaration is never updated
 * in place (rule R2 of `docs/plans/2026-11-30-scoped-types-and-protocols.md`),
 * so the layout an edge was settled against is the layout of every instance of
 * its target.
 */
function settleFieldBacking(
  ce: IComputeEngine,
  record: ProtocolRecord,
  edge: ConformanceRecord
): boolean {
  const authored = edge._authored;
  const { satisfied } = fieldBackedProperties(
    ce,
    record,
    edge.target,
    authored,
    edge.where
  );

  if (satisfied.size === 0) {
    // No accessor of the engine's belongs on this edge — the overwhelmingly
    // common case, since only an object target can be field-backed at all.
    // The merged map is then exactly the author's block, and an edge with
    // neither is implementation-LESS, which is what makes it eligible to
    // inherit a supertype's implementation.
    if (authored === undefined) delete edge.impl;
    else edge.impl = authored;
    return implCoversRequirements(record.members, edge.impl);
  }

  /** The mangled key of each accessor the engine owes this edge → the field
   * it loads. A `readwrite` property needs both halves; a `readonly` one has
   * only the getter direction. */
  const owed = new Map<string, string>();
  for (const name of satisfied) {
    owed.set(`${GET_PREFIX}${name}`, name);
    if (record.members[name]!.kind === 'readwrite')
      owed.set(`${SET_PREFIX}${name}`, name);
  }

  const current = edge.impl;
  if (current !== undefined && mergedMapMatches(current, authored, owed))
    return implCoversRequirements(record.members, current);

  const next: Record<string, Expression | JSImplementation> =
    Object.create(null);
  if (authored !== undefined)
    for (const [k, v] of Object.entries(authored)) next[k] = v;
  for (const [key, name] of owed) {
    // An accessor already standing for this very field is reused, so a rebuild
    // forced by one changed key does not hand every other consumer a new
    // closure for a handler that did not change.
    const existing = current?.[key];
    next[key] =
      existing !== undefined &&
      isFieldBacked(existing) &&
      existing._fieldBacked === name
        ? existing
        : key.startsWith(GET_PREFIX)
          ? fieldGetter(name)
          : fieldSetter(ce, name);
  }
  edge.impl = next;
  return implCoversRequirements(record.members, next);
}

/** Is `merged` already exactly the author's block plus the accessors `owed`
 * describes? Answering yes lets {@link settleFieldBacking} keep the existing
 * map, and with it the object identity the rollback thunk compares on. */
function mergedMapMatches(
  merged: Record<string, Expression | JSImplementation>,
  authored: Record<string, Expression | JSImplementation> | undefined,
  owed: ReadonlyMap<string, string>
): boolean {
  const authoredKeys = authored === undefined ? [] : Object.keys(authored);
  if (Object.keys(merged).length !== authoredKeys.length + owed.size)
    return false;
  for (const k of authoredKeys) if (merged[k] !== authored![k]) return false;
  for (const [key, name] of owed) {
    const entry = merged[key];
    if (entry === undefined || !isFieldBacked(entry)) return false;
    if (entry._fieldBacked !== name) return false;
  }
  return true;
}

/**
 * Recompute the `pending` flag of every implementation-less conformance edge
 * of `record`.
 *
 * An edge without a block of its own is not necessarily pending: an
 * implementation registered for a supertype satisfies the completeness
 * requirement, so
 * `type integer is Comparable` is complete on the spot when `number` already
 * has a fulfilled implementation. The dependency runs BETWEEN edges, so the
 * whole set is recomputed whenever an implementation lands or the requirement
 * set changes.
 *
 * Every impl-less edge is reset to pending first, then the pass runs to a
 * fixed point (inheritance is transitive: an `integer` edge may inherit from a
 * `number` edge that itself inherits) — starting from `true` keeps a pair of
 * mutually-comparable targets from holding each other non-pending.
 *
 * "Reset to pending" is a per-edge question rather than one record-wide
 * verdict, because an edge onto an object type may be complete through its own
 * stored fields ({@link settleFieldBacking}) while another edge of the same
 * protocol, onto a
 * type with no such layout, is not.
 */
function refreshInheritedPending(
  ce: IComputeEngine,
  record: ProtocolRecord
): void {
  // "No implementation of its own" is asked of the authored block, not of the
  // merged map: an edge whose map holds nothing but engine-synthesized
  // accessors still takes part here, because its author wrote nothing and it
  // may therefore inherit — while an author's EMPTY block claims the edge and
  // keeps it out.
  const inherited = edgesOf(ce, record).filter(
    (c) => c._authored === undefined
  );
  // Each such edge is pending unless what it carries of its own — nothing at
  // all for most, the synthesized accessors of its stored fields for an object
  // type — already covers the requirements. A SEMANTIC protocol (no
  // requirements) is covered by no block, so none of its edges is ever
  // pending and the inheritance pass below is skipped outright.
  let anyPending = false;
  for (const c of inherited) {
    c.pending = !settleFieldBacking(ce, record, c);
    if (c.pending) anyPending = true;
  }
  if (!anyPending) return;

  let changed = true;
  while (changed) {
    changed = false;
    for (const c of inherited) {
      if (!c.pending) continue;
      // A CONDITIONAL edge inherits only from an edge whose target contains
      // EVERY instantiation of its head (the widest instantiation is the
      // stand-in); and a conditional edge is never inherited FROM — its
      // implementation applies only under its own condition, which the
      // inheriting edge does not carry.
      // An edge that a protocol record holds is seen only where that
      // protocol is (`conformance-store.ts`), so only an edge of the same
      // holder inherits from it: the `pending` flag is one flag for every
      // scope that sees the edge.
      const own = edgeComparisonTarget(c);
      const inherits = edgesOf(ce, record).some(
        (other) =>
          other !== c &&
          !other.pending &&
          other.where === undefined &&
          seenWherever(other, c) &&
          isSubtype(own, other.target)
      );
      if (inherits) {
        c.pending = false;
        changed = true;
      }
    }
  }
}

/** Whether `other` is seen wherever `edge` is: it is held by no protocol
 * record, or by the protocol record that holds `edge`. */
function seenWherever(
  other: ConformanceRecord,
  edge: ConformanceRecord
): boolean {
  const holder = edgeHolder(other);
  return (
    holder === undefined ||
    !('members' in holder) ||
    holder === edgeHolder(edge)
  );
}

/**
 * Settle every conformance edge again after `declareType` has filled a
 * forward-reference record in place (C1 of
 * `docs/plans/2026-11-30-scoped-types-and-protocols.md`).
 *
 * A conformance can name the record before its declaration fills it
 * (`type holder = tuple<x: type Sq>`, then `type Sq is Area`, then
 * `type Sq = object{area: real}`). The edge was settled against a record with
 * no layout, so a property requirement that a stored field of the new layout
 * satisfies was not covered, and the edge would stay pending. Settling is
 * idempotent, so an edge that does not mention the record does not move.
 *
 * An AUTHORED edge that this settles from pending to fulfilled adds its
 * implementations to the effect unions of the dispatchers, which can falsify
 * a declared effect contract (`pure`) that was accepted while the edge was
 * pending. When the settlement falsifies a declared contract, every such edge
 * is put back to pending: a conformance is left unsatisfied rather than a
 * contract falsified. A contract that was already false before the settlement
 * does not count (`newWideningViolations()`). A block-less edge carries no
 * implementation of its own (its field-backed accessors are host callbacks
 * with no effects), so it cannot widen anything.
 *
 * A `config` state event and a conformance-version bump are emitted only when
 * some edge moved.
 */
export function settleConformancesAfterFill(ce: IComputeEngine): void {
  const restore = ce._protocolRegistryRollbackPoint();
  type Snapshot = {
    edge: ConformanceRecord;
    impl: Record<string, Expression | JSImplementation> | undefined;
    pending: boolean;
  };
  const snapshots: Snapshot[] = [];
  // Every record that the current scope sees, not only the record of each
  // name in the table: after a child scope that declared a protocol of the
  // same name is popped, the visible record is not the one in the table.
  // With the ancestors that those records keep (C2): a record that a
  // protocol of the current scope shadows is still the parent of a visible
  // protocol, and holds the edges of its conformances.
  const records: ProtocolRecord[] = [];
  const seen = new Set<ProtocolRecord>();
  for (const visible of Object.values(ce._protocolRegistry)
    .flatMap((head) => recordsOfName(head))
    .filter((r) => registryRecord(ce, r.name) === r))
    for (const r of protocolClosureRecords(ce, visible))
      if (!seen.has(r)) {
        seen.add(r);
        records.push(r);
      }
  try {
    // Only an authored edge that is pending now can falsify a contract below.
    const mayReactivate = records.some((record) =>
      protocolEdges(record, ce).some(
        (edge) => edge.pending && edge._authored !== undefined
      )
    );
    const falseBefore = mayReactivate ? conformanceWideningViolations(ce) : [];
    for (const record of records) {
      for (const edge of protocolEdges(record, ce)) {
        if (!typeHolderVisible(ce, edge)) continue;
        snapshots.push({ edge, impl: edge.impl, pending: edge.pending });
        const authored = edge._authored;
        if (authored === undefined) continue;
        const failure = implementationProblem(
          ce,
          record,
          edge.target,
          edge.targetKey,
          authored,
          edge.where
        );
        if (failure === null) markValidatedImplementations(authored);
        const covered = settleFieldBacking(ce, record, edge);
        edge.pending = failure !== null || !covered;
      }
    }
    const reactivated = snapshots.filter(
      (s) => s.edge._authored !== undefined && s.pending && !s.edge.pending
    );
    if (reactivated.length > 0) {
      // The widening walk reads the effect unions through memos keyed on the
      // conformance version, so the version moves before it.
      ce._noteConformanceRegistryChange();
      if (newWideningViolations(ce, falseBefore).length > 0) {
        for (const s of reactivated) {
          s.edge.pending = true;
          if (s.impl === undefined) delete s.edge.impl;
          else s.edge.impl = s.impl;
        }
        ce._noteConformanceRegistryChange();
      }
    }
    // Inheritance last, over the final authored verdicts.
    for (const record of records) refreshInheritedPending(ce, record);
  } catch (e) {
    restore();
    throw e;
  }
  if (
    !snapshots.some(
      (s) => s.edge.impl !== s.impl || s.edge.pending !== s.pending
    )
  )
    return;
  ce._noteStateEvent({ kind: 'config' });
  ce._noteConformanceRegistryChange();
}

/**
 * Enforce at most one conformance for each type head and protocol. A
 * conditional conformance also excludes an unconditional conformance on the
 * same head. Check both orders because declarations may arrive in either.
 *
 * `null` when the new target is admissible. Reported as
 * `protocol-conformance-overlap`: both cases represent two conformances of one
 * protocol competing for the same value.
 */
function headConflictOf(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  target: Type,
  targetKey: string,
  params: readonly TypeParameter[] | undefined,
  /** An edge the new conformance replaces, which therefore cannot conflict
   * with it (see `narrowerDerivedEdge`). */
  replaced?: ConformanceRecord
): string | null {
  const head = headKeyOf(target);
  for (const c of edgesOf(ce, record)) {
    if (c === replaced) continue;
    if (c.targetKey === targetKey) continue; // A duplicate, handled by caller.
    if (params === undefined && c.where === undefined) continue; // Checked by overlapConflict.
    if (headKeyOf(c.target) !== head) continue;
    const conditional = params !== undefined ? targetKey : c.targetKey;
    const other = params !== undefined ? c.targetKey : targetKey;
    return `\`${displayTypeText(conditional)}\` is a conditional conformance to \`${record.name}\`, and \`${displayTypeText(other)}\` already conforms on the same head \`${displayTypeText(head)}\`. v1 allows at most one conformance per head and protocol — no specialization among conditional witnesses.`;
  }
  return null;
}

/**
 * Reject a target that overlaps an existing conforming type without being
 * comparable to it (neither is a subtype of the other). Dispatch would be
 * ambiguous for values in the intersection.
 *
 * Returns the offending pair, or `null` when the target is admissible.
 */
function overlapConflict(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  target: Type,
  targetKey: string,
  params?: readonly TypeParameter[]
): { other: string; meet: string } | null {
  // A conditional target is not a set of values the meet algebra can weigh. Its
  // head-level collisions are ruled by {@link headConflictOf}, and against a
  // different head it cannot overlap at all.
  if (params !== undefined) return null;
  for (const c of edgesOf(ce, record)) {
    if (c.targetKey === targetKey) continue; // A duplicate, handled by caller.
    if (c.where !== undefined) continue; // Ditto, from the other side.
    // Comparable targets are the `number`/`integer` refinement case, which is
    // explicitly allowed: the more specific implementation wins at dispatch.
    if (isSubtype(target, c.target) || isSubtype(c.target, target)) continue;
    if (!sharesNonEmptyValue(target, c.target)) continue;
    return {
      other: displayTypeText(c.targetKey),
      meet: meetDescription(target, c.target),
    };
  }
  return null;
}

/**
 * Whether two conformance targets share a value that is not an empty
 * collection: the overlap that makes two conformances compete for a value.
 *
 * An empty collection carries no element that dispatch could select on, so
 * two targets that share only the empty collection are both admitted, and a
 * call on the empty collection itself is reported as ambiguous at dispatch,
 * like every other value that two incomparable targets admit (protocols
 * design P29). `typesOverlap` does not ignore the empty list: two plain
 * lists always overlap there (`list<string>` and `list<integer>` share `[]`,
 * and their meet is `list<never>`), and so do a plain list and a rank-1
 * tensor whose length is open or zero, or a plain list and an abstract
 * collection. So when one target is a list and the other a list or an
 * abstract collection, this test asks two things: whether they overlap at
 * all, and whether their element types share a value by this same test (a
 * non-empty shared value holds a shared element). The test on the elements is
 * this one, not `typesOverlap`, so a value whose only shared elements are
 * empty lists counts as the empty list: `list<list<string>>` and
 * `list<list<integer>>` share only values such as `[[]]` and `[[], []]`, and
 * both are admitted; a call on such a value is ambiguous at dispatch, as a
 * call on `[]` is. An element type here is what one index returns
 * (`collectionElementType`): the elements of a plain list, the rows of a
 * matrix, `U | tensor<U>` for a tensor of unknown rank. A target whose
 * first axis is zero holds only the empty list. A union is read arm by arm,
 * and a transparent alias through its definition, under the descent guard
 * (`unfoldAliasOnDescent`): an alias that names itself is read by
 * `typesOverlap` at its first repeat, the conservative answer.
 */
function sharesNonEmptyValue(
  a: Type,
  b: Type,
  seenA?: AliasDescent,
  seenB?: AliasDescent
): boolean {
  const ua = unfoldAliasOnDescent(a, seenA);
  const ub = unfoldAliasOnDescent(b, seenB);
  if (ua === undefined || ub === undefined) return typesOverlap(a, b);
  const ra = ua.type;
  const rb = ub.type;
  if (typeof ra === 'object' && ra.kind === 'union')
    return ra.types.some((t) => sharesNonEmptyValue(t, rb, ua.seen, ub.seen));
  if (typeof rb === 'object' && rb.kind === 'union')
    return rb.types.some((t) => sharesNonEmptyValue(ra, t, ua.seen, ub.seen));
  const isList = (t: Type) => typeof t === 'object' && t.kind === 'list';
  const isListOrAbstract = (t: Type) =>
    typeof t === 'object' &&
    (t.kind === 'list' ||
      t.kind === 'collection' ||
      t.kind === 'indexed_collection');
  if (
    !(isList(ra) || isList(rb)) ||
    !isListOrAbstract(ra) ||
    !isListOrAbstract(rb)
  )
    return typesOverlap(ra, rb);
  const zeroLength = (t: Type) =>
    typeof t === 'object' && t.kind === 'list' && t.dimensions?.[0] === 0;
  if (zeroLength(ra) || zeroLength(rb)) return false;
  if (!typesOverlap(ra, rb)) return false;
  const ea = collectionElementType(ra);
  const eb = collectionElementType(rb);
  if (ea === undefined || eb === undefined) return true;
  return sharesNonEmptyValue(ea, eb, ua.seen, ub.seen);
}

/** The meet of two overlapping targets, for the diagnostic's benefit. */
function meetDescription(a: Type, b: Type): string {
  try {
    return typeToString(reduceType({ kind: 'intersection', types: [a, b] }));
  } catch {
    return 'a non-empty intersection';
  }
}

//
// ── Implementation validation ────────────────────────────────────────────────
//
// An implementation block is checked against the protocol's requirements
// before it is stored. Everything below only reads the block and
// the requirements: it registers nothing, so a caller can reject atomically.
//

/** A rejected implementation: the error code and its message. The statement
 * route turns this into an error VALUE, the host route into a throw.
 *
 * `errorArgs` overrides the error VALUE's arguments on the statement route, for
 * a problem whose code renders its own message from a fixed argument list
 * (`incompatible-type` reads two: expected, then got). `message` stays the
 * prose the host route throws, so both routes still say the same thing. */
type ImplementationProblem = {
  code: string;
  message: string;
  errorArgs?: [string, ...string[]];
};

const GET_PREFIX = '__get__';
const SET_PREFIX = '__set__';

/**
 * A resolver in which `Self` denotes the conformance target. The reference is
 * a structurally transparent alias, so subtyping sees through to the target,
 * and takes the target's name so a signature
 * serializes with the substitution already applied (`(self: string, other:
 * string) -> string`), which is what the mismatch diagnostic quotes.
 *
 * This also makes `Self` and the target's own name synonyms inside an
 * implementation: both spellings resolve to the same type.
 */
function selfSubstitutingResolver(
  base: TypeResolver,
  target: Type,
  targetKey: string,
  params?: readonly TypeParameter[],
  options?: {
    opaqueVariables?: boolean;
    bindings?: Readonly<Record<string, Type>>;
    /** The spelling of a solved value of `bindings`: `typeToString` by
     * default. */
    spell?: (t: Type) => string;
  }
): TypeResolver {
  const self: TypeReference = {
    kind: 'reference',
    name: targetKey,
    alias: true,
    def: target,
  };
  // `bindings` reads each variable as its solved value at one receiver
  // instead, under the spelling of that value, so that an annotation
  // serializes with the value in place of the variable, as `Self` does. A
  // spelling that is not a single name is parenthesized, so that it keeps its
  // grouping inside a larger type (`T | nothing` at `T` = `integer | string`).
  // Read each conditional-conformance variable as its bound (`any` when
  // unbounded), which is the widest instantiation and also what
  // `target` is here. An implementation's annotations may spell `list<T>`, and
  // reading `T` as an open variable instead would hand `isSubtype` a
  // non-ground type. At the widest instantiation the implementation check stays
  // the ground signature comparison it is for every other conformance.
  //
  // `opaqueVariables` reads them as nominal references instead — still ground,
  // but a subtype of nothing but themselves, so ordinary subtyping enforces a
  // match up to the clause binding rather than at the widest instantiation.
  // Covariant positions need that behavior; see {@link clauseVariablePattern}.
  const variables: Record<string, TypeReference> = Object.create(null);
  for (const p of params ?? []) {
    const solved = options?.bindings?.[p.name];
    const spelling =
      solved === undefined ? '' : (options?.spell ?? typeToString)(solved);
    variables[p.name] =
      solved !== undefined
        ? {
            kind: 'reference',
            name: /^[\p{L}_][\p{L}\p{N}_]*$/u.test(spelling)
              ? spelling
              : `(${spelling})`,
            alias: true,
            def: solved,
          }
        : {
            kind: 'reference',
            name: p.name,
            alias: options?.opaqueVariables !== true,
            def: p.bound ?? 'any',
          };
  }
  const lookupName = (name: string): TypeReference | undefined =>
    name === SELF_TYPE_NAME
      ? self
      : Object.prototype.hasOwnProperty.call(variables, name)
        ? variables[name]
        : undefined;
  return {
    get names(): string[] {
      return [...base.names, SELF_TYPE_NAME, ...Object.keys(variables)];
    },
    forward: (name: string) => lookupName(name) ?? base.forward(name),
    resolve: (name: string) => lookupName(name) ?? base.resolve(name),
    conformsTo: base.conformsTo,
    protocolKey: base.protocolKey,
  };
}

/** The type-expression SOURCE carried by an operand — a `{str: …}` node, or a
 * bare symbol (`["Typed", "self", "Self"]` after a round trip). */
function typeTextOf(op: Expression | undefined): string | undefined {
  if (op === undefined) return undefined;
  return isString(op) ? op.string : sym(op);
}

/**
 * The GROUND spelling of one type-annotation text, or `undefined` when the text
 * must be kept exactly as the author wrote it.
 *
 * `undefined` for two different reasons, both of which mean "leave it alone":
 * the text already parses against the engine's own resolver (so it mentions no
 * `Self` and rewriting it would only churn the author's spelling), or it parses
 * against neither resolver (not a type at all — reporting that is the P17
 * validation's job, not this rewrite's).
 *
 * GROUPING is preserved. A fully parenthesized annotation is this repo's
 * spelling for "the value here IS a function", as opposed to the literal's own
 * contract: `["Typed", body, "'((integer) -> Box)'"]` is a return type, while
 * the same text ungrouped is the marker signature of the enclosing literal
 * (`isGroupedTypeText` / `returnTypeText` in `common/type/utils.ts`, and the
 * gate in `bodySlotSignature`). `typeToString` always emits the UNGROUPED
 * spelling, so re-wrapping is what keeps a grouped annotation from being
 * re-read as a contract it never was.
 */
function groundTypeText(
  ce: IComputeEngine,
  text: string,
  resolver: TypeResolver
): string | undefined {
  try {
    parseType(text, ce._typeResolver);
    return undefined; // Already ground; keep the author's spelling.
  } catch {
    /* Falls through to the `Self`-substituting attempt. */
  }
  try {
    const s = typeToString(parseType(text, resolver));
    return isGroupedTypeText(text) ? `(${s})` : s;
  } catch {
    return undefined; // Not a type either way — P17 reports it.
  }
}

/**
 * One implementation function literal with every `Self`-mentioning type
 * annotation REWRITTEN to name the conformance target (P12's substitution
 * applied once, at registration, instead of per dispatch).
 *
 * `Self` is a substitution token no ordinary type resolver knows, so a stored
 * literal that still spells it is unreadable by every consumer OUTSIDE this
 * module, in three ways that matter:
 *
 * - A body-slot MARKER signature — what an effect specifier lowers to
 *   (`function size(self: Self) pure -> integer` becomes
 *   `["Typed", body, "'(self: Self) pure -> integer'"]`) — is signature-shaped,
 *   so `canonicalFunctionLiteral` parses it and, when it does not parse,
 *   REPLACES the body with an error expression. The literal then has no Block
 *   for a body and every dispatch to it failed with
 *   `Error("Function body must be a scoped Block expression")`. A member with
 *   any effect specifier was therefore uncallable.
 * - The effect walk and the literal's own `.type` arrow (read by
 *   `protocolAccessorEffects` in `effects-of.ts`) saw a `self: Self` receiver
 *   as `unknown`, so a store the body performs on it — `self.n = v` in an
 *   authored `set` accessor — looked like no effect at all.
 * - An annotation INSIDE the body (`let s: Self = self`) failed to parse where
 *   the same annotation spelled with the target's own name succeeded.
 *
 * The rewrite is therefore RECURSIVE over the whole literal: every node that
 * carries a type-expression source text, wherever it sits. That covers the
 * parameter slots, both marker shapes (`["Function", ["Typed", body, sig], …]`
 * as the Epsil parser and the raw MathJSON box route deliver it, and the
 * CANONICAL form where the marker has moved inside the Block and wraps its
 * last statement — `bodySlotSignature` reads both, so a hand-authored
 * canonical-form literal reaches the same failure), a `let`'s annotation
 * inside the body, and the annotations of any nested literal.
 */
function groundedImplementationLiteral(
  ce: IComputeEngine,
  fn: Expression,
  resolver: TypeResolver
): Expression {
  if (!isFunction(fn, 'Function') || fn.nops === 0) return fn;

  /** Which operand of `node`, if any, carries a type-expression SOURCE text.
   * Two shapes reach here: `["Typed", value, T]` — a parameter annotation, a
   * return/marker ascription, or a cast — and `["Declare", name, T?, attrs?]`,
   * which is how a body's `let s: Self = self` rides. `Declare`'s type operand
   * is optional and its slot may instead hold the attributes dictionary, so
   * the slot is claimed only when {@link typeTextOf} actually reads text out
   * of it. */
  const typeSlot = (node: Expression): number | undefined => {
    if (isFunction(node, 'Typed') && node.nops === 2) return 1;
    if (
      isFunction(node, 'Declare') &&
      node.nops >= 2 &&
      typeTextOf(node.ops[1]) !== undefined
    )
      return 1;
    return undefined;
  };

  const rewrite = (node: Expression): Expression => {
    if (!isFunction(node)) return node;
    const slot = typeSlot(node);
    const ops = node.ops.map((op, i) =>
      i === slot ? op : rewrite(op)
    ) as Expression[];
    if (slot !== undefined) {
      const text = typeTextOf(node.ops[slot]);
      const g =
        text === undefined ? undefined : groundTypeText(ce, text, resolver);
      if (g !== undefined) ops[slot] = ce.string(g);
    }
    if (ops.every((op, i) => op === node.ops[i])) return node;
    return ce._fn(node.operator, ops, { canonical: false });
  };

  return rewrite(fn);
}

/**
 * {@link groundedImplementationLiteral}, memoized on the RAW literal's identity
 * and the conformance target.
 *
 * One Epsil statement registers its implementation block up to three times per
 * batch (the static pre-pass canonicalizes it, then the evaluation loop
 * canonicalizes and evaluates it — the same reason ruling P47's duplicate check
 * keys on the block expression's identity). Grounding mints fresh nodes, and
 * `settleFieldBacking` compares the author's entries by REFERENCE to decide
 * whether the merged map changed (`mergedMapMatches`); without the memo every
 * pass would hand it new objects, rebuild `edge.impl`, and emit the spurious
 * `config` state events that comparison exists to avoid.
 *
 * Safe to keep across batches: a record is never updated, and the grounded
 * text is resolved in the scope that declared the conformance, with the
 * names of its program ({@link IMPLEMENTATION_HOMES}).
 */
const groundedLiteralMemo = new WeakMap<Expression, Map<string, Expression>>();

function memoizedGroundedLiteral(
  ce: IComputeEngine,
  fn: Expression,
  resolver: TypeResolver,
  targetKey: string
): Expression {
  let perTarget = groundedLiteralMemo.get(fn);
  if (perTarget === undefined) {
    perTarget = new Map();
    groundedLiteralMemo.set(fn, perTarget);
  }
  const hit = perTarget.get(targetKey);
  if (hit !== undefined) return hit;
  const grounded = groundedImplementationLiteral(ce, fn, resolver);
  perTarget.set(targetKey, grounded);
  return grounded;
}

/**
 * An implementation block with every Epsil function literal in it grounded at
 * `Self = target` — see {@link groundedImplementationLiteral} for why the
 * substitution has to happen on the STORED literal rather than per dispatch.
 *
 * Returns the input map unchanged when nothing needed rewriting, so the object
 * IDENTITY that `settleFieldBacking`/`mergedMapMatches` compare on survives.
 *
 * A CONDITIONAL conformance is returned unchanged: its `Self` is a head PATTERN
 * (`list<T>`), so the only ground stand-in is the widest instantiation
 * (`list<number>`), and P17 checks the implementation's COVARIANT positions
 * against the pattern instead — a stored literal ground to the widest
 * instantiation would fail that check. The same reason `implementationLiteralAt`
 * declines a conditional edge.
 */
function groundedImplementationBlock(
  ce: IComputeEngine,
  impl: Record<string, Expression | JSImplementation>,
  target: Type,
  targetKey: string,
  params?: readonly TypeParameter[]
): Record<string, Expression | JSImplementation> {
  const result = groundedImplementationBlockAt(
    ce,
    impl,
    target,
    targetKey,
    params
  );
  for (const value of Object.values(result))
    if (isExpressionImplementation(value)) noteImplementationHome(ce, value);
  return result;
}

/** Record each implementation literal of `block`, which the conformance
 * validated (`implementationProblem()`): a call of it does not check that
 * its parameter annotations resolve (`markConformanceImplementation()`).
 * Only a literal that passed the validation once is marked, and such a
 * literal has no parameter annotation that fails to parse. */
function markValidatedImplementations(
  block: Record<string, Expression | JSImplementation>
): void {
  for (const value of Object.values(block))
    if (isExpressionImplementation(value)) markConformanceImplementation(value);
}

/**
 * The scope that declared each implementation literal of a conformance, and
 * the table of the type names that its program resolved
 * (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 3.3). A
 * call of the implementation runs in that scope, with that table: the names
 * of its text (its annotations, `Self` written as the name of the target,
 * the constructors it calls) are the ones its program saw, whatever scope
 * the call is made in (C2). The scope is held weakly, as the scope of a
 * record is.
 */
const IMPLEMENTATION_HOMES = new WeakMap<
  Expression,
  { scope: WeakRef<Scope>; names: ResolvedNames | undefined }
>();

/** Record the home of the implementation literal `literal`, registered now,
 * when it has none. */
function noteImplementationHome(ce: IComputeEngine, literal: Expression): void {
  if (IMPLEMENTATION_HOMES.has(literal)) return;
  const scope = declarationScope(ce) as Scope | undefined;
  if (scope === undefined) return;
  IMPLEMENTATION_HOMES.set(literal, {
    scope: new WeakRef(scope),
    names: declarationTypeNames(ce),
  });
  // Resolve the type annotations of the literal now, where it is declared:
  // a string type operand keeps the type it first resolved to
  // (`parseTypeOperand()`), so a call made in another scope does not read
  // its text there. An annotation that does not parse yet (a clause
  // variable) is left to the call.
  const visit = (node: Expression): void => {
    if (!isFunction(node)) return;
    if (isFunction(node, 'Typed') && node.nops === 2 && isString(node.op2))
      parseTypeOperand(node.op2);

    for (const op of node.ops) visit(op);
  };
  visit(literal);
}

/** Run `fn`, a call of the implementation literal `literal`, in its home
 * scope with the names of its program ({@link IMPLEMENTATION_HOMES}). */
function atImplementationHome<T>(
  ce: IComputeEngine,
  literal: Expression,
  fn: () => T
): T {
  const home = IMPLEMENTATION_HOMES.get(literal);
  const scope = home?.scope.deref();
  if (home === undefined || scope === undefined) return fn();
  const run = () => withStoredTypeNames(ce, home.names, fn);
  return scope === ce.context.lexicalScope ? run() : ce._inScope(scope, run);
}

function groundedImplementationBlockAt(
  ce: IComputeEngine,
  impl: Record<string, Expression | JSImplementation>,
  target: Type,
  targetKey: string,
  params?: readonly TypeParameter[]
): Record<string, Expression | JSImplementation> {
  if (params !== undefined) return impl;
  // `Self` is written as the display text of the target, never as its
  // identity key (`Point#2` does not parse); the key only keys the memo.
  const resolver = selfSubstitutingResolver(
    ce._typeResolver,
    target,
    typeToString(target)
  );
  let changed = false;
  const out: Record<string, Expression | JSImplementation> =
    Object.create(null);
  for (const [key, value] of Object.entries(impl)) {
    if (!isExpressionImplementation(value)) {
      out[key] = value;
      continue;
    }
    const grounded = memoizedGroundedLiteral(ce, value, resolver, targetKey);
    if (grounded !== value) changed = true;
    out[key] = grounded;
  }
  return changed ? out : impl;
}

/**
 * The implementation `impl` of the edge `edge` as a call with a receiver of
 * type `receiver` runs it.
 *
 * For a conditional edge (`type list<T> is P where T is Q { … }`), the
 * annotation of each declaration and the type of each type test in the body
 * of a function literal (`let a: T = self[1]`, `let s: Self = self`,
 * `x is T`), and each parameter annotation and the return type of a function
 * literal nested in the body (`function g(x: T) -> T`), reads each clause
 * variable as
 * its solved value at the receiver and `Self` as the instantiated head, as a
 * ground conformance reads `Self` as its target. The block that the edge
 * stores is not grounded ({@link groundedImplementationBlock}), and no scope
 * declares the clause variables, so such an annotation does not otherwise
 * parse when the body runs, and a call of a nested literal with a parameter
 * annotation or a return type that does not parse is an error.
 *
 * Only these texts change: the parameter annotations and the return
 * marker of the literal itself stay as written, as the implementation check
 * reads them against the head pattern. A text that the instance does not
 * change is kept as the author wrote it. A host callback, the implementation
 * of an edge that is not conditional and a receiver that the edge does not
 * admit give `impl`.
 */
function implementationAtReceiver(
  ce: IComputeEngine,
  edge: ConformanceRecord,
  impl: Expression | JSImplementation,
  receiver: Type
): Expression | JSImplementation {
  if (edge.where === undefined || !isExpressionImplementation(impl))
    return impl;
  // The slot of the type text of `node`. `role` is `param` for a parameter
  // of a function literal nested in the body (`function g(x: T)`), `body`
  // for the body of such a literal, and `marker` for the last statement of
  // that body: a `Typed` there is the return type of the literal (`-> T`),
  // as is a `Typed` body in the authoring form. The annotation of a
  // parameter and the return type are read when the nested literal is
  // applied, where no scope declares the clause variables either.
  const typeSlot = (
    node: Expression,
    role: TypeTextRole
  ): number | undefined =>
    role !== 'none' &&
    isFunction(node, 'Typed') &&
    node.nops === 2 &&
    typeTextOf(node.ops[1]) !== undefined
      ? 1
      : bodyTypeTextSlot(node);
  // The role of the operand `i` of `node`, whose role is `role`.
  const operandRole = (
    node: Expression,
    i: number,
    role: TypeTextRole
  ): TypeTextRole => {
    if (isFunction(node, 'Function') && node !== impl)
      return i > 0 ? 'param' : 'body';
    if (role === 'param' && isFunction(node, 'Optional') && i === 0)
      return 'param';
    if (role === 'body' && isFunction(node, 'Block') && i === node.nops - 1)
      return 'marker';
    return 'none';
  };
  // Most literals have no such annotation: skip the solve of the clause.
  let hasSlot = literalHasBodyTypeText.get(impl);
  if (hasSlot === undefined) {
    const walk = (node: Expression, role: TypeTextRole): boolean =>
      isFunction(node) &&
      (typeSlot(node, role) !== undefined ||
        node.ops.some((op, i) => walk(op, operandRole(node, i, role))));
    hasSlot = walk(impl, 'none');
    literalHasBodyTypeText.set(impl, hasSlot);
  }
  if (!hasSlot) return impl;
  const bindings = conditionalTargetBindings(
    edge.target,
    edge.where,
    receiver,
    conformsToOracle(ce)
  );
  if (bindings === null) return impl;
  const instance = substituteTypeVariables(edge.target, bindings);
  const instanceKey = typeToIdentityKey(instance);
  const memoKey = `${edge.targetKey}@${instanceKey}`;
  let perInstance = declarationsAtInstanceMemo.get(impl);
  if (perInstance === undefined) {
    perInstance = new Map();
    declarationsAtInstanceMemo.set(impl, perInstance);
  }
  const hit = perInstance.get(memoKey);
  if (hit !== undefined && hit.typeVersion === ce._typeVersion)
    return hit.literal;

  // The rewritten texts name each record of the solutions by a private
  // spelling, which only the table of the copy maps to the record: a name
  // written in the body keeps the record of its home, and two records of one
  // name stay two records.
  const solutions = new Map<TypeReference, string>();
  const privateSpelling = (t: Type) =>
    typeToString(withPrivateNames(t, solutions, true));
  const resolver = selfSubstitutingResolver(
    ce._typeResolver,
    instance,
    privateSpelling(instance),
    edge.where,
    { bindings, spell: privateSpelling }
  );
  const spell = (text: string, r: TypeResolver): string | undefined => {
    try {
      return typeToString(parseType(text, r));
    } catch {
      return undefined;
    }
  };
  const rewrite = (node: Expression, role: TypeTextRole): Expression => {
    if (!isFunction(node)) return node;
    const slot = typeSlot(node, role);
    const ops = node.ops.map((op, i) =>
      i === slot ? op : rewrite(op, operandRole(node, i, role))
    ) as Expression[];
    if (slot !== undefined) {
      const text = typeTextOf(node.ops[slot]);
      const g = text === undefined ? undefined : spell(text, resolver);
      // A clause variable shadows a type of the same name in the engine.
      if (g !== undefined && g !== spell(text!, ce._typeResolver))
        ops[slot] = ce.string(isGroupedTypeText(text!) ? `(${g})` : g);
    }
    if (ops.every((op, i) => op === node.ops[i])) return node;
    return ce._fn(node.operator, ops, { canonical: false });
  };
  const result = rewrite(impl, 'none');
  // The copy keeps the parameter annotations of `impl` as written.
  if (result !== impl) markConformanceImplementation(result);
  // The copy runs where the literal it copies runs. The rewritten texts name
  // the records of the receiver, which the home scope need not see (a
  // nominal type of a child scope, or one that shadows a type of the home):
  // the copy reads them through its table of names.
  const home = IMPLEMENTATION_HOMES.get(impl);
  if (home !== undefined && result !== impl)
    IMPLEMENTATION_HOMES.set(result, {
      scope: home.scope,
      names: namesOfSolutions(home.names, solutions),
    });
  perInstance.set(memoKey, { typeVersion: ce._typeVersion, literal: result });
  return result;
}

/** `names` with the private spelling of each record of `solutions`: the
 * table of names of an implementation rewritten at a receiver
 * ({@link implementationAtReceiver}). */
function namesOfSolutions(
  names: ResolvedNames | undefined,
  solutions: ReadonlyMap<TypeReference, string>
): ResolvedNames | undefined {
  if (solutions.size === 0) return names;
  const out: ResolvedNames = new Map(names);
  for (const [record, spelling] of solutions) out.set(spelling, record);
  return out;
}

/** The role of a node of an implementation literal for the type texts that
 * {@link implementationAtReceiver} rewrites. */
type TypeTextRole = 'none' | 'param' | 'body' | 'marker';

/** The operand of `node` that holds the type text of a declaration
 * (`["Declare", name, T, …]`, slot 1) or of a type test (`x is T` lowers to
 * `["TypeFrom", T]`, slot 0), or `undefined`. Read by
 * {@link implementationAtReceiver}. */
function bodyTypeTextSlot(node: Expression): number | undefined {
  // The second operand of a `Declare` holds the attributes of an unannotated
  // local instead, with its initializer: it is not claimed then.
  if (
    isFunction(node, 'Declare') &&
    node.nops >= 2 &&
    typeTextOf(node.ops[1]) !== undefined
  )
    return 1;
  if (isFunction(node, 'TypeFrom') && node.nops === 1) return 0;
  return undefined;
}

/** Whether a stored literal has a type text that
 * {@link implementationAtReceiver} rewrites (a slot of
 * {@link bodyTypeTextSlot}, or a parameter annotation or the return type of
 * a nested literal),
 * keyed on the literal. */
const literalHasBodyTypeText = new WeakMap<Expression, boolean>();

/** {@link implementationAtReceiver}'s results, keyed on the stored literal,
 * then on the edge's target and the instance. An entry holds the type
 * version (`ce._typeVersion`) it was made at, and is made again at another
 * version: parsing expands a generic alias (`Wrap<T>`) into its definition,
 * so the rewritten text does not follow a later change of the alias. */
const declarationsAtInstanceMemo = new WeakMap<
  Expression,
  Map<string, { typeVersion: number; literal: Expression }>
>();

/**
 * The function literals of the implementation block `block` of the
 * conformance statement for `targetSource`, each grounded at `Self` = the
 * target, as a call dispatches to them: one copy for each variant when the
 * target is a sum type that the statement desugars, one copy otherwise.
 *
 * Read by the static check of an Epsil program, which canonicalizes each
 * literal to report the errors of its body: the statement keeps its block
 * uncanonicalized, so its own canonical form holds none of them.
 *
 * Each result has the literal as written (`source`), which the copies of one
 * member for the variants of a sum share, and the grounded literal.
 *
 * Empty for a target that is not a known type (the statement reports it).
 * A conditional conformance is not handled here: its literals are not
 * grounded, see {@link conditionalConformanceLiterals}.
 */
export function groundedConformanceLiterals(
  ce: IComputeEngine,
  targetSource: string,
  block: Expression
): { source: Expression; grounded: Expression }[] {
  const literals = implementationBlockLiterals(block);
  if (literals.length === 0) return [];
  const result: { source: Expression; grounded: Expression }[] = [];
  // A variant of a sum is the record that the sum's definition holds, not
  // its name read again in the current scope.
  const variants = desugarableSumVariants(ce, targetSource);
  for (const variant of variants?.map((v) => v.target) ?? [targetSource]) {
    let target: Type;
    if (typeof variant !== 'string') {
      if (variant === undefined) continue;
      target = variant;
    } else
      try {
        target = parseType(variant, ce._typeResolver);
      } catch {
        continue;
      }
    const targetKey = typeToIdentityKey(target);
    const resolver = selfSubstitutingResolver(
      ce._typeResolver,
      target,
      typeToString(target)
    );
    for (const literal of literals)
      result.push({
        source: literal,
        grounded: memoizedGroundedLiteral(ce, literal, resolver, targetKey),
      });
  }
  return result;
}

/**
 * The function literals of the implementation block `block` of the
 * conditional conformance statement for the head `targetSource` and the
 * `where` clause `whereText`, as written: a call dispatches to the stored
 * literal, which {@link groundedImplementationBlock} leaves as written. Its
 * canonical form is the same for every receiver: an annotation that names
 * `Self` or a clause variable does not resolve there.
 *
 * Empty when the head or the clause does not parse (the statement reports
 * it).
 */
export function conditionalConformanceLiterals(
  ce: IComputeEngine,
  targetSource: string,
  whereText: string,
  block: Expression
): Expression[] {
  if (parseConditionalTarget(ce, targetSource, whereText).problem !== undefined)
    return [];
  return implementationBlockLiterals(block);
}

/** The function literals among the values of the implementation block
 * `block`, in block order. */
function implementationBlockLiterals(block: Expression): Expression[] {
  if (!isFunction(block, 'Dictionary')) return [];
  return block.ops
    .map((entry) =>
      isFunction(entry, 'KeyValuePair') && entry.nops === 2
        ? entry.ops[1]
        : undefined
    )
    .filter((value): value is Expression => isFunction(value, 'Function'));
}

/**
 * The signature an implementation function literal DECLARES.
 *
 * Read STRUCTURALLY off the raw `["Function", body, …params]` expression: the
 * block reaches the handler uncanonicalized (its annotations mention `Self`,
 * which no ordinary type resolver knows), so there is no boxed type to ask.
 * The decomposition of the return marker follows
 * `functionLiteralDeclaredSignature`'s predicate exactly — an ungrouped text
 * that parses to a signature is the literal's own contract, anything else is a
 * plain return-type ascription.
 *
 * Under-declaration is not an error (documented v1 behavior): an unannotated
 * parameter is `any` (so it passes contravariance), and a literal with no
 * return marker declares no result and no effects, which are then left
 * unchecked rather than inferred — inference would require canonicalizing the
 * body.
 */
/** The default value of a parameter of an implementation literal: the
 * default as the type DSL prints it, `undefined` for a required parameter,
 * `false` for an optional parameter without a default, `null` for a default
 * that is not a value a signature can hold. */
type ImplementationDefault = string | null | false | undefined;

function declaredImplementationSignature(
  fn: Expression,
  resolver: TypeResolver
): {
  args: Type[];
  defaults?: ImplementationDefault[];
  result?: Type;
  effects?: EffectSet;
} | null {
  if (!isFunction(fn, 'Function')) return null;

  const args: Type[] = [];
  /** Which positions the literal's own operands left UNANNOTATED — the
   * positions a marker signature is the only remaining source for. */
  const bare: boolean[] = [];
  const defaults: ImplementationDefault[] = [];
  for (const operand of fn.ops.slice(1)) {
    if (isFunction(operand, 'Optional')) {
      if (operand.nops < 2) defaults.push(false);
      else {
        // The literal is not canonical: its `{}` is a raw `["Dictionary"]`
        // (CE-1941).
        const d = uncanonicalParameterDefault(operand.op2);
        defaults.push(d === undefined ? null : parameterDefaultToString(d));
      }
    } else defaults.push(undefined);
    // A parameter with a default value is read inside its `Optional`.
    const param = optionalParameterTarget(operand);
    const text = isFunction(param, 'Typed')
      ? typeTextOf(param.ops[1])
      : undefined;
    if (text === undefined) {
      args.push('any');
      bare.push(true);
      continue;
    }
    args.push(parseType(text, resolver));
    bare.push(false);
  }

  // The return marker, read through the shared accessor so the authoring form
  // (`["Function", ["Typed", body, T], …]`, which is what the parse and box
  // routes deliver) and the canonical one (the marker inside the body Block)
  // are recognized identically.
  const marker = functionLiteralReturnMarker(fn);
  const markerText =
    marker === undefined ? undefined : typeTextOf(marker.ops[1]);
  if (markerText === undefined) return { args, defaults };

  if (!isGroupedTypeText(markerText)) {
    const declared = parseType(markerText, resolver);
    if (typeof declared === 'object' && declared.kind === 'signature') {
      // A marker signature IS the literal's own contract, so it is also where
      // the declared type of an ERASED parameter survives: under a conditional
      // conformance a parameter whose annotation mentions a clause variable
      // lowers to a bare symbol (§3.1), and without this the P17 check would
      // read it as `any` and accept anything. Clause variables are read as
      // their BOUNDS, keeping every type the subtype check sees ground.
      const marked = declared.args ?? [];
      const quantifiers = declared.typeParams ?? [];
      if (marked.length === args.length)
        for (let i = 0; i < args.length; i++)
          if (bare[i] === true)
            args[i] = widestConditionalTarget(marked[i]!.type, quantifiers);
      return {
        args,
        defaults,
        result: declared.result,
        effects: signatureEffects(declared),
      };
    }
  }
  return { args, defaults, result: parseType(markerText, resolver) };
}

/**
 * The clause variables of a conditional conformance as OPAQUE (nominal)
 * references to their own bounds — the P12 substitution trick applied to the
 * clause. A nominal reference is a subtype of nothing but itself, so ordinary
 * subtyping over the substituted head reads as "matches the pattern up to the
 * clause binding": `list<T>` and `Self` are the same type, `list<number>` is
 * not. Ground throughout, so nothing open ever reaches `isSubtype`.
 */
function clauseVariablePattern(
  params?: readonly TypeParameter[]
): Record<string, Type> {
  const variables: Record<string, Type> = Object.create(null);
  for (const p of params ?? [])
    variables[p.name] = {
      kind: 'reference',
      name: p.name,
      alias: false,
      def: p.bound ?? 'any',
    };
  return variables;
}

/**
 * The result an implementation DECLARES, read at the head pattern: `undefined`
 * when it declares none (P28 leaves those trusted).
 *
 * Two spellings of a clause variable reach here. An annotation parsed through
 * `patternResolver` resolves `T` as the opaque reference directly; but the
 * marker signature a lowered conditional implementation carries quotes the
 * conformance's own clause (`(self: list<T>) -> list<T> where T: number`), so
 * there `T` is bound by the signature's own quantifier and stays a type
 * VARIABLE — which is what `patternVariables` substitutes.
 */
function declaredPatternResult(
  fn: Expression,
  patternResolver: TypeResolver,
  patternVariables: Record<string, Type>
): Type | undefined {
  let declared: ReturnType<typeof declaredImplementationSignature>;
  try {
    declared = declaredImplementationSignature(fn, patternResolver);
  } catch {
    // The widest-instantiation parse of the very same signature succeeded (it
    // ran first), so there is nothing this reading could add.
    return undefined;
  }
  if (declared?.result === undefined) return undefined;
  return substituteTypeVariables(declared.result, patternVariables);
}

/**
 * The tail of an effect-CEILING diagnostic: what the implementation carries
 * (`lead` names where that set came from — its declaration, or its body), what
 * the requirement admits, which labels exceed it, and the two ways out.
 *
 * `carried` is known NOT to fit `allowed`; the caller tested it. `'any'` is the
 * top of the effect lattice — "unknown effects", not an enumerable set of
 * labels — so an `'any'` carrier is reported as unknown, and an excess that is
 * `'any'` or co-finite (what `subtractEffects` produces from an `'any'`
 * carrier) is reported as `any` rather than as a list.
 *
 * A requirement's effect specifier is a CEILING, not a prediction, and a
 * rejection must name the exceeded label and point at the ceiling as a possible
 * fix site (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is an
 * effect").
 */
function effectCeilingDetail(
  lead: string,
  carried: EffectSet,
  allowed: EffectSet,
  site: string
): string {
  const carriedText =
    carried === 'any' ? '`any` (unknown)' : `\`${effectSetToString(carried)}\``;
  const excess = subtractEffects(
    carried,
    allowed === 'any' ? undefined : allowed
  );
  const excessText =
    excess === undefined || excess === 'any' || isCoFiniteEffects(excess)
      ? 'any'
      : effectSetToString(excess);
  return `${lead} ${carriedText}; the requirement's ceiling on \`${site}\` is \`${effectSetToString(allowed)}\` — exceeded by \`${excessText}\`. Make the implementation purer, or widen the ceiling`;
}

/**
 * Match an implementation signature against a requirement: same arity,
 * parameters CONTRAVARIANT, result COVARIANT, effects equal-or-purer (P17).
 *
 * The comparison is componentwise rather than one whole-signature
 * `isSubtype()` so the diagnostic can name the offending position; the
 * verdicts are the same predicate `isSubtype` applies to a signature pair.
 *
 * `site` is the requirement's qualified name (`Comparable.compare`) — the
 * ceiling's own fix site, which the effects diagnostic points at.
 */
function signatureMismatch(
  impl: {
    args: Type[];
    defaults?: ImplementationDefault[];
    result?: Type;
    effects?: EffectSet;
  },
  requirement: FunctionSignature,
  site: string,
  options?: { checkResult?: boolean }
): string | null {
  // An implementation takes every parameter of the requirement, also one
  // with a default value: the dispatcher fills the default (CE-1554).
  const expected = requirementParameters(requirement);
  if (impl.args.length !== expected.length)
    return `it takes ${impl.args.length} parameter${impl.args.length === 1 ? '' : 's'}; the requirement takes ${expected.length}${impl.args.length < expected.length && requirement.optArgs !== undefined ? ', and an implementation takes the parameters with a default value too' : ''}`;

  for (let i = 0; i < expected.length; i++) {
    // CONTRAVARIANT: the implementation must accept everything the
    // requirement may hand it — its parameter may WIDEN, never narrow.
    if (!isSubtype(expected[i]!.type, impl.args[i]!))
      return `argument ${i + 1} is \`${typeToString(impl.args[i]!)}\`; expected \`${typeToString(expected[i]!.type)}\` or a supertype`;
  }

  // The requirement owns the defaults: an implementation may repeat the
  // default of a parameter, and declares no other one. A call never leaves
  // out an argument of the implementation, so another default would be
  // dead, and would read as a second meaning of the call.
  for (let i = 0; i < expected.length; i++) {
    const own = impl.defaults?.[i];
    if (own === undefined) continue;
    if (own === false)
      return `argument ${i + 1} is optional; an implementation takes every parameter of the requirement`;
    const d = expected[i]!.default;
    const required = d === undefined ? undefined : parameterDefaultToString(d);
    if (own !== required)
      return `argument ${i + 1} declares ${own === null ? 'a default value' : `the default value ${own}`}; the requirement declares ${required === undefined ? 'none' : required}`;
  }

  // COVARIANT: the result may narrow. An implementation that declares no
  // result leaves it unchecked (see `declaredImplementationSignature`).
  if (
    (options?.checkResult ?? true) &&
    impl.result !== undefined &&
    !isSubtype(impl.result, requirement.result)
  )
    return `the result is \`${typeToString(impl.result)}\`; expected \`${typeToString(requirement.result)}\` or a subtype`;

  // Effects: equal or PURER — but only where the requirement actually SPELLS a
  // specifier. A bare requirement imposes no bound at all: a protocol function
  // is a dispatcher over an open set of conforming bodies, so making a
  // requirement anticipate every capability some future conformer might need
  // was rejected as a design (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B,
  // "Changing a field is an effect"; the rejected alternative is named there as
  // "bare-means-pure ceilings on requirements"). The gate therefore tests for
  // `undefined` — nothing spelled — and never for emptiness: an explicit `pure`
  // parses to the STATED empty set, which is a real ceiling, and the strongest
  // one.
  //
  // This clause sees only what the implementation DECLARES. A bare-marker
  // implementation declares nothing, so its BODY is checked separately, by the
  // inferred-effects clause in `implementationProblem`.
  const allowed = signatureEffects(requirement);
  if (allowed !== undefined && !isEffectSubset(impl.effects, allowed))
    return effectCeilingDetail(
      'it declares the effects',
      // Not `undefined`: the empty set fits every ceiling, so the test above
      // could not have failed for it.
      impl.effects!,
      allowed,
      site
    );

  return null;
}

/** The closest member name to `name`, for a did-you-mean. Conservative: a
 * distance of at most 2, and never on a name too short for a typo to be
 * distinguishable from a different word. */
function suggestMemberName(
  name: string,
  candidates: readonly string[]
): string | undefined {
  if (name.length < 3) return undefined;
  const max = name.length >= 6 ? 2 : 1;
  let best: string | undefined = undefined;
  let bestDistance = max + 1;
  for (const candidate of candidates) {
    if (candidate === name) return candidate;
    const d = osaDistance(name.toLowerCase(), candidate.toLowerCase(), max);
    if (d < bestDistance) {
      bestDistance = d;
      best = candidate;
    }
  }
  return best;
}

/** `protocol-member-unknown`, with a did-you-mean when a close member exists.
 * `candidates` is EVERY member name, whatever kind the offending key has: a
 * misspelled `function hsah` is a typo of the `readonly hash` requirement, and
 * suggesting it is more useful than staying silent. (An EXACT name of the
 * wrong kind never reaches here — it is steered by its own message above.) */
function unknownMemberProblem(
  protocol: string,
  spelled: string,
  candidates: readonly string[],
  /** Appended to "the `P` protocol" when the candidates are the members of
   * the whole closure of `P`. */
  scope = ''
): ImplementationProblem {
  const suggestion = suggestMemberName(spelled, candidates);
  return {
    code: 'protocol-member-unknown',
    message:
      `\`${spelled}\` is not a member of the \`${protocol}\` protocol${scope}.` +
      (suggestion !== undefined ? ` Did you mean \`${suggestion}\`?` : ''),
  };
}

/**
 * Validate an implementation block against a protocol's requirements, at
 * `Self = target`. Returns the FIRST problem, or `null` when the block is a
 * complete and well-typed implementation.
 *
 * Order of verdicts. `object-property-conflict` comes FIRST, because it is a
 * verdict on the DECLARATION rather than on any one key: writing an accessor
 * beside a stored field of the same name is refused whatever that accessor
 * says, so it outranks even the per-key checks — a `set` accessor for a
 * `readonly` property that is also a stored field reports the conflict, not
 * `protocol-property-readonly-set`. Then every key the block provides is
 * checked (Appendix A's example emits these in this order): unknown member,
 * then `set` on a `readonly` property, then the signature. The completeness
 * check comes last, so a misspelled member reports the misspelling rather than
 * the hole it leaves.
 *
 * A HOST callback ({@link JSImplementation}) carries no signature the engine
 * can read and is TRUSTED, like a host-declared operator handler: it takes
 * part in the coverage and unknown-member checks only.
 */
function implementationProblem(
  ce: IComputeEngine,
  record: ProtocolRecord,
  target: Type,
  targetKey: string,
  impl: Record<string, Expression | JSImplementation>,
  params?: readonly TypeParameter[],
  /** Present when `impl` is the part of a block for one protocol of the
   * closure of a statement protocol with ancestors: the diagnostics then
   * name the statement protocol, and an unknown member is matched against
   * every member of the closure. */
  closure?: ClosureContext
): ImplementationProblem | null {
  const members = record.members;
  const memberNames = Object.keys(members);
  /** Names the protocol in an unknown-member or missing-member message. */
  const unknownMember = (spelled: string): ImplementationProblem =>
    closure === undefined
      ? unknownMemberProblem(record.name, spelled, memberNames)
      : unknownMemberProblem(
          closure.statement,
          spelled,
          closure.members,
          ' or of the protocols it extends'
        );
  // Which property requirements the target's stored fields answer on their own
  // (Appendix B), read BEFORE the conditional widening below rewrites
  // `target`. Two verdicts come out of it: a name declared as both a stored
  // field and an explicit accessor is refused outright, and a name the fields
  // satisfy is not a hole for the completeness check at the end.
  const fieldBacked = fieldBackedProperties(ce, record, target, impl, params);
  if (fieldBacked.conflicts.length > 0) {
    const name = fieldBacked.conflicts[0]!;
    const accessor = Object.prototype.hasOwnProperty.call(
      impl,
      `${GET_PREFIX}${name}`
    )
      ? 'get'
      : 'set';
    return {
      code: 'object-property-conflict',
      message: `\`${name}\` is a stored field of \`${typeToString(target)}\` and also has an explicit \`${accessor}\` accessor in this implementation of \`${record.name}\`. A property is field-backed or computed, never both — drop the accessor, or rename the stored field.`,
    };
  }
  // How `Self` is SPELLED in this block's diagnostics: the target's own key, or
  // — for a conditional conformance — its head pattern alone (the key also
  // carries the clause, which is not part of the type).
  const selfName = typeToString(target);
  // A CONDITIONAL conformance is checked at its WIDEST instantiation (every
  // clause variable read as its bound): the check must stay a ground signature
  // comparison, and a signature that holds for the widest instantiation holds
  // for every narrower one — the parameters are contravariant.
  //
  // COVARIANT positions are the exception, and are checked against the head
  // PATTERN instead (`patternResolver`, clause variables opaque): at the widest
  // instantiation an implementation declaring `-> list<number>` satisfies
  // `-> Self`, while dispatch at a `list<integer>` receiver types the call
  // `list<integer>`. Against the pattern, `-> Self` and `-> list<T>` pass and
  // `-> list<number>` does not.
  const patternVariables = clauseVariablePattern(params);
  const patternTarget =
    params === undefined
      ? target
      : substituteTypeVariables(target, patternVariables);
  const patternResolver =
    params === undefined
      ? undefined
      : selfSubstitutingResolver(
          ce._typeResolver,
          patternTarget,
          selfName,
          params,
          { opaqueVariables: true }
        );
  if (params !== undefined) target = widestConditionalTarget(target, params);
  const resolver = selfSubstitutingResolver(
    ce._typeResolver,
    target,
    selfName,
    params
  );

  /** The requirement signature of a member, at `Self = target` — or, with `at`
   * supplied, at whatever that resolver makes of `Self` and the clause
   * variables (the head pattern, for the covariant checks). */
  const requirementOf = (
    member: string,
    accessor: 'get' | 'set' | null,
    at: TypeResolver = resolver
  ): FunctionSignature | ImplementationProblem => {
    const requirement = members[member]!;
    // The text of the requirement names the records its program resolved.
    at = storedTextResolver(at, recordNames(record));
    try {
      if (accessor === null) {
        const parsed = parseType(
          (requirement as { signature: string }).signature,
          at
        );
        if (typeof parsed !== 'object' || parsed.kind !== 'signature')
          throw Error('not a signature');
        return parsed;
      }
      const propertyType = parseType(
        (requirement as { type: string }).type,
        at
      );
      const self = { name: 'self', type: parseType(SELF_TYPE_NAME, at) };
      // The `set` handler's result rides as `any` here and is skipped by
      // `checkResult: false`: it is not the property's type, so the ordinary
      // covariant result check has nothing to say about it — and nothing else
      // constrains it either, because the store DISCARDS it (see the note where
      // the result check used to be, further down this function).
      return accessor === 'get'
        ? { kind: 'signature', args: [self], result: propertyType }
        : {
            kind: 'signature',
            args: [self, { name: 'value', type: propertyType }],
            result: 'any',
          };
    } catch (e) {
      return {
        code: 'protocol-signature-mismatch',
        message: `the requirement \`${record.name}.${member}\` does not parse at \`Self = ${selfName}\`: ${messageOf(e)}`,
      };
    }
  };

  for (const key of Object.keys(impl)) {
    const accessor = key.startsWith(GET_PREFIX)
      ? 'get'
      : key.startsWith(SET_PREFIX)
        ? 'set'
        : null;
    const member = accessor === null ? key : key.slice(GET_PREFIX.length); // Same length.
    const requirement = members[member];

    if (accessor === null) {
      // A member of the WRONG KIND is not "unknown" in the plain sense, so the
      // message steers to the spelling that would implement it instead of
      // proposing a near-miss name.
      if (requirement !== undefined && requirement.kind !== 'function')
        return {
          code: 'protocol-member-unknown',
          message: `\`${member}\` is a ${requirement.kind} PROPERTY of the \`${record.name}\` protocol, not a function; implement it with \`get ${member}(…)\``,
        };
      if (requirement === undefined) return unknownMember(member);
    } else {
      if (requirement?.kind === 'function')
        return {
          code: 'protocol-member-unknown',
          message: `\`${member}\` is a FUNCTION member of the \`${record.name}\` protocol, not a property; implement it with \`function ${member}(…)\``,
        };
      if (requirement === undefined) return unknownMember(member);
      // A `readonly` property has no `set` handler to implement.
      if (accessor === 'set' && requirement.kind === 'readonly')
        return {
          code: 'protocol-property-readonly-set',
          message: `the property \`${record.name}.${member}\` is \`readonly\`; it has no \`set\` handler`,
        };
    }

    // A host callback is trusted: there is no signature to check.
    const value = impl[key]!;
    if (!isExpressionImplementation(value)) continue;

    const expected = requirementOf(member, accessor);
    if (!('kind' in expected)) return expected;

    let declared: ReturnType<typeof declaredImplementationSignature>;
    try {
      declared = declaredImplementationSignature(value, resolver);
    } catch (e) {
      return {
        code: 'protocol-signature-mismatch',
        message: `the signature of \`${describeMember(accessor, member)}\` does not parse at \`Self = ${selfName}\`: ${messageOf(e)}`,
      };
    }
    // A CONDITIONAL conformance refuses an effect specifier outright, at
    // DECLARATION time (ruled 2026-08-16: fail closed at registration rather
    // than accept the block and fail at the call).
    //
    // The mechanism it would need is the one thing a conditional edge cannot
    // have. An effect specifier lowers to a full marker signature stamped on
    // the literal's body, and that signature mentions `Self` — which
    // `canonicalFunctionLiteral` cannot parse, so it replaces the body with an
    // error and every dispatch dies with "Function body must be a scoped Block
    // expression". `declareConformance` fixes that for a GROUND target by
    // substituting `Self` on the stored literal
    // ({@link groundedImplementationBlock}); a conditional target has no ground
    // substitution to make — its `Self` is a head pattern (`list<T>`), and the
    // widest instantiation P17 would have to use for it (`list<number>`) is
    // exactly what the covariant head-pattern check below must NOT see.
    //
    // Refusing here, before anything is stored, is what keeps that internal
    // failure off the author's screen.
    if (params !== undefined && declared?.effects !== undefined)
      return {
        code: 'protocol-conditional-member-effects',
        message: `a member of a conditional conformance cannot carry an effect specifier (\`${describeEffects(
          declared.effects
        )}\` on \`${describeMember(accessor, member)}\`); remove it — the member's effects are inferred. A conformance to a ground type (\`type Box = object{…} is ${record.name} { … }\`) accepts specifiers.`,
      };

    const detail =
      declared === null
        ? 'it is not a function literal'
        : signatureMismatch(declared, expected, `${record.name}.${member}`, {
            // A CONDITIONAL conformance's result is a covariant position: it is
            // checked against the head PATTERN below, not at the widest
            // instantiation.
            checkResult: accessor !== 'set' && patternResolver === undefined,
          });
    if (detail !== null)
      return {
        code: 'protocol-signature-mismatch',
        message: `the signature of \`${describeMember(accessor, member)}\` does not match \`${record.name}.${member}\` at \`Self = ${selfName}\` — expected \`${typeToString(expected)}\` (${detail})`,
      };

    // The INFERRED half of the effect ceiling. The clause above compares what
    // the implementation DECLARES, and a bare-marker implementation declares
    // nothing — so under a ceiling its BODY is what must be checked, or a
    // `pure` requirement would accept an implementation that calls `Random()`.
    // Function members only: the property signatures `requirementOf` builds are
    // synthesized here and carry no effect specifier, so they impose no
    // ceiling. (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is
    // an effect".)
    //
    // Like the rest of the loop this runs at `Self = target`; the walk reads
    // heads by name and needs no resolver.
    const ceiling = accessor === null ? signatureEffects(expected) : undefined;
    // The member's OWN effect specifier is a contract on its body, held to the
    // same `declared ⊇ inferred` rule as a top-level definition: writing
    // `function h() pure -> number { Random() }` at the top level is refused
    // with `incompatible-type`, and the same member inside an implementation
    // block must be refused the same way. Unlike the requirement ceiling above
    // this applies to a `get`/`set` accessor too — an accessor is where a
    // `pure` annotation could otherwise conceal a store into the receiver.
    //
    // PRECEDENCE: the requirement's ceiling is tested first, so a body that
    // breaks both bounds reports `protocol-signature-mismatch` naming the
    // protocol's ceiling — the outer contract, and the one whose fix site is
    // not this block. The member's own annotation is reported only once that
    // ceiling is satisfied or absent.
    const stated = declared?.effects;
    if (ceiling !== undefined || stated !== undefined) {
      let inferred: ReturnType<typeof inferFunctionLiteralEffects> | undefined;
      try {
        inferred = inferFunctionLiteralEffects(ce, value);
      } catch {
        // A walk that cannot run says nothing about the body; the declared
        // clause above has already had its say.
        inferred = undefined;
      }
      // An UNRESOLVED named head leaves the walk with `{any}` for a reason it
      // cannot distinguish from "not defined yet", so the check is skipped —
      // the same trusted posture the definition-annotation check takes for an
      // opaque head (`boxed-operator-definition.ts`, the trusted-annotation
      // escape).
      if (inferred !== undefined && !inferred.unresolvedHead) {
        if (ceiling !== undefined && !isEffectSubset(inferred.effects, ceiling))
          return {
            code: 'protocol-signature-mismatch',
            message: `the body of \`${describeMember(accessor, member)}\` ${effectCeilingDetail(
              'infers the effects',
              // Not `undefined`: the empty set fits every ceiling.
              inferred.effects!,
              ceiling,
              `${record.name}.${member}`
            )}`,
          };
        if (stated !== undefined && !isEffectSubset(inferred.effects, stated))
          return {
            code: 'incompatible-type',
            message: `the body of \`${describeMember(accessor, member)}\` infers the effects \`${describeEffects(
              inferred.effects
            )}\`, which the effects it declares (\`${describeEffects(stated)}\`) do not cover`,
            // The two arguments `incompatible-type` renders as
            // "expected `…`, got `…`" — the shape a violated top-level effect
            // annotation produces (`effectContractErrorValue`).
            errorArgs: [
              `${describeEffects(stated)} effects`,
              `${describeEffects(inferred.effects)} effects`,
            ],
          };
      }
    }

    // The COVARIANT positions of a CONDITIONAL conformance, at the head pattern
    // (the clause variables opaque). A result the implementation does not
    // declare stays trusted (P28), exactly as at the widest instantiation.
    const patternResult =
      patternResolver === undefined || declared === null
        ? undefined
        : declaredPatternResult(value, patternResolver, patternVariables);
    if (patternResolver !== undefined && accessor !== 'set') {
      const at = requirementOf(member, accessor, patternResolver);
      if (!('kind' in at)) return at;
      if (patternResult !== undefined && !isSubtype(patternResult, at.result))
        return {
          code: 'protocol-signature-mismatch',
          message: `the signature of \`${describeMember(accessor, member)}\` does not match \`${record.name}.${member}\` at \`Self = ${selfName}\` — expected \`${typeToString(at)}\` (the result is \`${typeToString(patternResult)}\`; expected \`${typeToString(at.result)}\` or a subtype at every instantiation of the clause)`,
        };
    }

    // A `set` handler's RESULT is unchecked, whether or not it is annotated.
    // The property store discards it: `p.name = v` stores through the handler
    // and evaluates to `v` (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B,
    // "Assigning to a property"). It used to be checked against the receiver,
    // because the assignment REBOUND the target to whatever the handler
    // returned; that lowering retired with Appendix A's rebinding sugar, and an
    // undeclared result is trusted here exactly as every other one is (P28).
  }

  // Completeness, last: a member is missing when the block provides no key for
  // it. A `readwrite` property needs BOTH accessors — a `set` without a `get`
  // is reported as the missing GETTER.
  const missing: string[] = [];
  const has = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(impl, key);
  for (const member of memberNames) {
    const kind = members[member]!.kind;
    if (kind === 'function') {
      if (!has(member)) missing.push(member);
      continue;
    }
    // A property a stored field of the target answers needs no accessor at
    // all: the engine synthesizes both halves for it.
    if (fieldBacked.satisfied.has(member)) continue;
    if (!has(`${GET_PREFIX}${member}`)) missing.push(`get ${member}`);
    if (kind === 'readwrite' && !has(`${SET_PREFIX}${member}`))
      missing.push(`set ${member}`);
  }
  if (missing.length > 0)
    return {
      code: 'protocol-implementation-missing',
      message:
        closure === undefined || closure.statement === record.name
          ? `the \`${record.name}\` protocol expects a definition of \`${missing.join('`, `')}\``
          : `the \`${record.name}\` protocol, which \`${closure.statement}\` extends, expects a definition of \`${missing.join('`, `')}\``,
    };

  return null;
}

/** See the `closure` parameter of {@link implementationProblem}. */
type ClosureContext = {
  /** The statement protocol. */
  statement: string;
  /** Every member name of its closure. */
  members: readonly string[];
};

/** `compare`, `get hash`, `set name` — how a member is spelled in a
 * diagnostic. */
function describeMember(
  accessor: 'get' | 'set' | null,
  member: string
): string {
  return accessor === null ? member : `${accessor} ${member}`;
}

/** An Epsil function literal, as opposed to a host callback (P10). */
function isExpressionImplementation(
  value: Expression | JSImplementation
): value is Expression {
  return typeof (value as JSImplementation).host !== 'function';
}

//
// ── Host implementation API ──────────────────────────────────────────────────
//

/**
 * `ce.declareProtocolImplementation()` — the HOST channel (Appendix A "Host
 * API"). THROWS on every error, where the Epsil statement route returns error
 * values; a second host implementation of the same (type, protocol) pair
 * throws rather than replacing (P5).
 *
 * The conformance edge is declared by this very call when it is not already
 * registered — a host implementation IS a conformance declaration.
 */
export function declareProtocolImplementationImpl(
  ce: IComputeEngine,
  targetSource: string,
  protocolName: string,
  impl: ProtocolImplementationInput,
  options?: { where?: string }
): void {
  assertDocumentRegistryWritable(ce);
  assertRegistryWriteContained(ce, protocolName);
  const whereText = options?.where;
  if (whereText !== undefined && typeof whereText !== 'string')
    throw Error(
      'protocol-conformance-target-invalid: the `where` option must be the clause source text, e.g. `{ where: "T is Comparable" }`'
    );

  const record = lookupRecord(ce._protocolRegistry, protocolName, ce);
  if (record === undefined)
    throw Error(
      `protocol-unknown: the protocol \`${protocolName}\` is unknown`
    );

  let target: Type;
  let params: TypeParameter[] | undefined;
  if (whereText !== undefined) {
    const conditional = parseConditionalTarget(ce, targetSource, whereText);
    if (conditional.problem !== undefined)
      throw Error(
        `protocol-conformance-target-invalid: ${conditional.problem}`
      );
    target = conditional.head;
    params = conditional.params;
  } else {
    const implicit = implicitConditionalTarget(ce, targetSource);
    if (implicit !== undefined) {
      target = implicit.head;
      params = implicit.params;
    } else {
      try {
        target = parseType(targetSource, ce._typeResolver);
      } catch {
        const generic = genericTargetProblem(ce, targetSource);
        if (generic !== null)
          throw Error(`protocol-conformance-target-invalid: ${generic}`);
        throw Error(
          `protocol-target-unknown: ${unknownTargetMessage(targetSource, 'host')}`
        );
      }
    }
  }
  const problem = conformanceTargetProblem(
    target,
    targetSource,
    [protocolName],
    params !== undefined
  );
  if (problem !== null)
    throw Error(`protocol-conformance-target-invalid: ${problem}`);

  // A host implementation IS a conformance declaration, so it is bound by the
  // same `type`-primitive prohibition as the statement route — reported by
  // throwing, this route's convention for every invalid target.
  const typeProblem = typePrimitiveConformanceProblem(ce, targetSource);
  if (typeProblem !== null)
    throw Error(`protocol-conformance-target-invalid: ${typeProblem}`);

  // The B1 mutability gate applies to the host channel on the same terms as
  // the statement route — a host implementation IS a conformance declaration.
  const gated = mutabilityGateProblem(ce, record, target, targetSource);
  if (gated !== null) throw Error(`protocol-requires-object: ${gated}`);

  const targetKey = conformanceTargetKey(target, params);
  const existing = edgesOf(ce, record).find((c) => c.targetKey === targetKey);
  // What P5 refuses to replace is an implementation somebody WROTE — an
  // AUTHORED block, empty or not. An edge carrying nothing but the accessors
  // the engine synthesized for its stored fields (Appendix B) has no author to
  // displace, so a host implementation may still land on it.
  if (existing?._authored !== undefined)
    throw Error(
      `protocol-implementation-duplicate: the type \`${displayTypeText(targetKey)}\` already has an implementation of the \`${protocolName}\` protocol`
    );
  // The overlap rules (`headConflictOf`, `overlapConflict`) are checked by
  // `registerConformance` below, for this protocol and for each ancestor that
  // the registration changes.

  // The three buckets flatten onto the internal keys — the `__get__x` /
  // `__set__x` mangling is not part of the public surface.
  const members: Record<string, JSImplementation> = Object.create(null);
  const add = (key: string, fn: unknown): void => {
    if (typeof fn !== 'function')
      throw Error(
        `The implementation of \`${protocolName}.${key}\` must be a function`
      );
    // The three buckets share one key space once mangled, so
    // `functions['__get__x']` and `getters['x']` collide — silently keeping
    // the last. Rejected rather than resolved: neither spelling is the
    // obvious winner.
    if (members[key] !== undefined)
      throw Error(
        `protocol-implementation-duplicate: the implementation of \`${protocolName}\` provides \`${key}\` more than once`
      );
    members[key] = { host: fn as ProtocolHostHandler };
  };
  for (const [name, fn] of Object.entries(impl.functions ?? {})) add(name, fn);
  for (const [name, fn] of Object.entries(impl.getters ?? {}))
    add(`${GET_PREFIX}${name}`, fn);
  for (const [name, fn] of Object.entries(impl.setters ?? {}))
    add(`${SET_PREFIX}${name}`, fn);

  // The registration, its validation and the declared-contract widening
  // guard are those of the statement route (see `registerConformance`),
  // including the expansion over the ancestors of the protocol. This route
  // reports by THROWING, its error convention throughout.
  //
  // The widening check cannot currently fire through this route's OWN inputs:
  // a `ProtocolImplementationInput` carries host callbacks only, and a host
  // callback contributes the empty set to a bare requirement's derived union
  // (see {@link derivedDispatcherEffects}), so nothing registered here widens
  // a dispatcher. It is kept because the guard belongs to the REGISTRATION,
  // not to the shape of one route's argument.
  const failure = registerConformance(ce, {
    host: true,
    target,
    targetKey,
    targetSource,
    params,
    records: [record],
    impl: members,
  });
  if (failure !== null) throw Error(`${failure.code}: ${failure.message}`);
}

//
// ── Dispatch (phase 3, rulings P1 / P13 / P14 / P20 / P29) ───────────────────
//
// A protocol's FUNCTION members become callable by installing, for each member
// NAME, one global operator definition — the DISPATCHER (P13). Its `evaluate`
// selects the most specific conformance implementation for the runtime type of
// the first argument (the `Self` position, P1); its `canonical`/`type` handlers
// perform P1's static half, binding `Self` to the conformance target dispatch
// would select for the first argument's STATIC type (`selfBindingTarget`) and
// checking every other `Self` position against that binding.
//
// The install pattern is `multi-clause.ts`'s `installClauseList`: build an
// `OperatorDefinition`, `ce.declare()` it (or `updateDef()` an existing one)
// and stamp a MARKER on the inner definition object. `updateDef` replaces that
// object wholesale, so a user definition of the same name drops the marker and
// the binding simply stops being ours — the "user shadow wins" half of the
// Appendix A name-resolution pipeline falls out for free.
//

/** Marker on the INNER operator definition object of a dispatcher, exactly
 * like `_mintedTypeConstructor` / `_multiClauseFunction`. It is NOT passed
 * through the `OperatorDefinition` record: `_`-prefixed keys are deliberately
 * exempt from `OPERATOR_DEF_KEYS` validation (a spread of a boxed definition
 * carries them), and every other marker in the engine is stamped post-install
 * for that reason. */
const DISPATCHER = PROTOCOL_DISPATCHER_MARK;

/** Second marker on a dispatcher installed in an Epsil batch: the standard
 * library operator whose Epsil spelling is the member name (`Fill` for
 * `fill`). A bare call falls back to it when no implementation of the member
 * applies to the first argument (CE-1552, {@link libraryTwinOf}). */
const LIBRARY_TWIN = PROTOCOL_LIBRARY_TWIN_MARK;

interface DispatcherMarker {
  [DISPATCHER]?: true;
  [LIBRARY_TWIN]?: string;
}

/** Is this binding a protocol dispatcher WE installed? Used by the
 * install/removal pass, and by `defineFunctionClause` (multi-clause.ts) to let
 * a user definition of the same name replace it. */
export function isProtocolDispatcher(
  def: BoxedDefinition | undefined
): boolean {
  if (def === undefined || !isOperatorDef(def)) return false;
  return (def.operator as unknown as DispatcherMarker)[DISPATCHER] === true;
}

/** The operator definition of a binding, or `undefined` for a value. */
function operatorOf(def: BoxedDefinition | undefined) {
  return def !== undefined && isOperatorDef(def) ? def.operator : undefined;
}

/** The library twin recorded on a dispatcher binding, if any. */
function recordedLibraryTwin(
  def: ReadonlyDefinitionView | undefined
): string | undefined {
  if (def?.operator === undefined) return undefined;
  return (def.operator as unknown as DispatcherMarker)[LIBRARY_TWIN];
}

/**
 * The standard-library operator a bare call of the protocol member `member`
 * falls back to when no implementation applies to its first argument, or
 * `undefined` when there is none (CE-1552, `docs/TYPE_SYSTEM_ROADMAP.md`,
 * Appendix A, name resolution, rule 1).
 *
 * Only a dispatcher installed in an Epsil batch records one, because the
 * lowercase spelling of a library name is a property of the Epsil language:
 * a member that only the host declares (`ce.declareProtocol`) has no twin.
 * Once recorded, the twin belongs to the dispatcher, so a MathJSON
 * `["fill", 7, 3]` boxed by the host after the batch falls back too, as the
 * body of an Epsil function that the host calls later must. The twin
 * must still name an operator, so a host that declares a constant `Fill`
 * removes the fallback rather than turning the call into an application of a
 * value.
 */
export function libraryTwinOf(
  ce: Pick<PureEngineView, 'lookupDefinition'>,
  member: string
): string | undefined {
  const twin = recordedLibraryTwin(ce.lookupDefinition(member));
  if (twin === undefined) return undefined;
  return ce.lookupDefinition(twin)?.operator !== undefined ? twin : undefined;
}

/**
 * The scope a dispatcher is installed in, for the protocols declared in
 * `owner` (by default the scope that declares now): the GLOBAL scope for a
 * protocol declared at the root, and the scope that declares the protocol
 * otherwise (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, rule R2:
 * a protocol of a pushed scope is seen in that scope and its descendants).
 *
 * Inside the Epsil static pre-pass, the surrogate frame, which is popped
 * afterwards — which is also what rolls a pre-pass dispatcher install back
 * (the protocol-registry rollback restores the registry; the frame pop
 * restores the bindings, exactly as it does for a pre-pass minted
 * constructor).
 */
function dispatcherScope(
  ce: IComputeEngine,
  owner: ScopeLike | undefined = declarationScope(ce)
): Scope {
  if (ce._staticTypeCheckDepth > 0 && ce.context.name === 'epsil:static-check')
    return ce.context.lexicalScope;
  if (owner !== undefined && !isRootDeclarationScope(ce, owner))
    return owner as Scope;
  return ce._evalContextStack[1]?.lexicalScope ?? ce.context.lexicalScope;
}

/** Every protocol that declares `member` as a FUNCTION requirement and that
 * code in the current scope sees, in registration order. */
export function protocolsWithMember(
  ce: ProtocolReadView,
  member: string
): readonly ProtocolRecord[] {
  return visibleRecords(
    ce as ProtocolReadView & ScopeHost,
    indexedProtocolsWithFunction(ce._protocolRegistry, member),
    member
  );
}

/** A resolver in which `Self` is an opaque `any`: the shape a requirement has
 * when no receiver is known (the dispatcher's stored signature and effects). */
function requirementShape(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  member: string
): FunctionSignature | null {
  return cachedRequirement(ce, record, member, '', () =>
    selfAwareResolver(ce._typeResolver)
  );
}

/** Every parameter of a requirement, in order: the required ones, then the
 * ones with a default value (`assertV1MemberShape` admits no other kind). An
 * implementation takes all of them, and a call of the member receives all of
 * them once the defaults are filled. */
function requirementParameters(
  signature: FunctionSignature
): ReadonlyArray<NamedElement> {
  const optional = signature.optArgs ?? [];
  if (optional.length === 0) return signature.args ?? [];
  return [...(signature.args ?? []), ...optional];
}

/**
 * The defaults of each function requirement that has parameters with a
 * default, aligned with its `optArgs`, and the scope that declares the
 * protocol. A default is boxed in that scope each time it is filled, as a
 * written operand of the call would be boxed there (R4 of
 * `docs/plans/2026-10-31-parameter-default-values.md`): a symbol default is
 * the constant that the declaring scope binds when the call is evaluated, so
 * a local of the same name where the member is called does not replace it,
 * and a constant that a later program declares again in that scope is read
 * with its new value (CE-1557). Boxing once at declaration kept the binding
 * of that moment for good.
 */
const REQUIREMENT_DEFAULTS = new WeakMap<
  ProtocolMember,
  /** The scope is held weakly: a protocol record outlives its scope (C3),
   * and must not keep a popped scope alive. */
  { scope: WeakRef<Scope>; defaults: ReadonlyArray<ParameterDefault> }
>();

/** The default operands of `record.member`, aligned with the `optArgs` of
 * its requirement `shape` ({@link REQUIREMENT_DEFAULTS}). */
function requirementDefaults(
  ce: IComputeEngine,
  record: ProtocolRecord,
  member: string,
  shape: FunctionSignature
): ReadonlyArray<Expression> {
  const requirement = record.members[member];
  const known =
    requirement === undefined
      ? undefined
      : REQUIREMENT_DEFAULTS.get(requirement);
  const scope = known?.scope.deref();
  if (known !== undefined && scope !== undefined)
    return ce._inScope(scope, () =>
      known.defaults.map((d) => boxParameterDefault(ce, d))
    );
  // A record that was not built by `declareProtocolImpl` has no declaring
  // scope, and the declaring scope of a record may have been collected: box
  // the defaults where the call is evaluated.
  return (shape.optArgs ?? []).map((a) => boxParameterDefault(ce, a.default!));
}

/** The numbers of arguments a call of a requirement may have: the required
 * parameters at least, every parameter at most. */
function requirementArity(signature: FunctionSignature): {
  min: number;
  max: number;
} {
  const min = signature.args?.length ?? 0;
  return { min, max: min + (signature.optArgs?.length ?? 0) };
}

/** The requirement of `record.member` at `Self = selfType` (P12: the
 * substitution is performed by the resolver, so `Self` and the target's own
 * name reach the same type and diagnostics quote the substituted spelling). */
function requirementAt(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  member: string,
  selfType: Type
): FunctionSignature | null {
  const self = typeToString(selfType);
  return cachedRequirement(ce, record, member, self, () =>
    selfSubstitutingResolver(ce._typeResolver, selfType, self)
  );
}

/**
 * Parsed requirements, per record, member and `Self`. The signature text
 * names `Self`, which the type parser's shared cache never admits, so without
 * this every dispatched call re-parses it (twice). Keyed on the engine's `any`
 * version, which every declaration and every scope pop that undoes one
 * advances: what the text resolves to depends on the types in scope, and on
 * nothing else. Not on `_cacheGeneration()`, whose low bit flips while the
 * assumptions are hidden and would empty the entry on every toggle.
 *
 * The entry also records the record's MEMBERS object, so that an entry never
 * answers for members the record no longer has (the registry rollback point
 * restores `record.members` by assignment).
 */
const REQUIREMENT_CACHE = new WeakMap<
  ProtocolRecord,
  {
    version: number;
    members: ProtocolRecord['members'];
    parsed: Map<string, FunctionSignature | null>;
  }
>();

/**
 * The most `(member, Self)` pairs kept per record. A generic conformance
 * (`list<T> is Sized`) meets a new `Self` for every element type and length it
 * is called with (`list<integer^3>`, `list<integer^4>`, …), so without a bound
 * the entry grows with the calls instead of with the declarations.
 */
const REQUIREMENT_CACHE_LIMIT = 256;

function cachedRequirement(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  member: string,
  self: string,
  resolver: () => TypeResolver
): FunctionSignature | null {
  // A read-only view has no version to invalidate on: parse every time.
  const version = ce._anyVersion;
  if (version === undefined)
    return parseRequirement(record, member, resolver());
  let entry = REQUIREMENT_CACHE.get(record);
  if (
    entry === undefined ||
    entry.version !== version ||
    entry.members !== record.members ||
    entry.parsed.size >= REQUIREMENT_CACHE_LIMIT
  ) {
    entry = { version, members: record.members, parsed: new Map() };
    REQUIREMENT_CACHE.set(record, entry);
  }
  const key = `${member}\u0000${self}`;
  if (entry.parsed.has(key)) return entry.parsed.get(key)!;
  const parsed = parseRequirement(record, member, resolver());
  entry.parsed.set(key, parsed);
  return parsed;
}

function parseRequirement(
  record: ProtocolRecord,
  member: string,
  resolver: TypeResolver
): FunctionSignature | null {
  const requirement = record.members[member];
  if (requirement === undefined || requirement.kind !== 'function') return null;
  try {
    // The text of the requirement names the records its program resolved.
    const parsed = parseType(
      requirement.signature,
      storedTextResolver(resolver, recordNames(record))
    );
    if (typeof parsed !== 'object' || parsed.kind !== 'signature') return null;
    return parsed;
  } catch {
    return null;
  }
}

//
// ── Dispatcher installation ──────────────────────────────────────────────────
//

/**
 * Bring the installed dispatchers in line with the registry (P13). Called
 * after each protocol declaration.
 *
 * - a member name with no binding (or a binding that is already OUR dispatcher)
 *   gets one installed/refreshed;
 * - a member name bound to anything else — a user definition or a builtin — is
 *   LEFT ALONE (Appendix A pipeline step 1: the user shadow wins for bare
 *   calls; the qualified form still reaches the protocol). A library FUNCTION
 *   is usually bound only under its capitalized name (`Floor`), not under its
 *   Epsil lowercase spelling (`floor`), so a member named `floor` gets a
 *   dispatcher. A lowercase library binding such as the constant `e` shadows
 *   a member of that name like any builtin, so that member gets no
 *   dispatcher. For a member that gets a dispatcher, the
 *   Epsil resolution pass does not rewrite a bare `floor(…)` written after
 *   the `protocol` statement to `Floor`, so that the call reaches the
 *   dispatcher (`resolveLibraryNames()` in `src/epsil/resolve-library-names.ts`).
 *   A dispatcher installed in an Epsil batch records that library twin, and
 *   a bare call that no implementation serves calls it
 *   ({@link libraryTwinOf});
 * - a dispatcher of `scope` whose member name no protocol of `scope` declares
 *   (its protocol was removed by a registry rollback) is removed.
 *
 * Only `scope` is consulted, never its parents: during the static pre-pass the
 * surrogate frame shadows the global one, so the pass can never mutate a
 * dispatcher the real program installed.
 */
export function syncProtocolDispatchers(ce: IComputeEngine): void {
  const scope = dispatcherScope(ce);

  // The members of the protocols whose dispatchers live in `scope`: a
  // declaration in an inner scope neither adds nor removes a dispatcher of
  // an outer one.
  const needed = new Set<string>();
  for (const record of Object.values(ce._protocolRegistry).flatMap((head) =>
    recordsOfName(head)
  )) {
    const owner = liveRecordScope(record);
    // A protocol whose scope was collected has no dispatcher anywhere: it is
    // not a protocol of the global scope.
    if (owner === undefined && recordScope(record) !== undefined) continue;
    if (
      dispatcherScope(ce, owner ?? ce._evalContextStack[1]?.lexicalScope) !==
      scope
    )
      continue;
    for (const [member, requirement] of Object.entries(record.members))
      if (requirement.kind === 'function') needed.add(member);
  }

  // Orphans first: a member that no protocol of `scope` declares must stop
  // being callable before the others are refreshed.
  for (const [id, binding] of [...scope.bindings])
    if (!needed.has(id) && isProtocolDispatcher(binding)) {
      scope.bindings.delete(id);
      // Removing a binding is a context change the generation caches must see
      // (the same note `removeMintedTypeConstructor` makes).
      ce._noteStateEvent({ kind: 'binding-repair' });
    }

  for (const member of needed) installDispatcher(ce, scope, member);
}

/** True of a binding that is merely an AUTO-declaration from usage (a call
 * site canonicalized before the protocol was declared): value-less and
 * inferred, so `ce.declare()` is licensed to overwrite it. Mirrors the upgrade
 * rule in `declareFn()`. */
function isUpgradableShell(def: BoxedDefinition): boolean {
  if (isValueDef(def))
    return def.value.inferredType && def.value.value === undefined;
  if (isOperatorDef(def)) return isReplaceableOperatorShell(def.operator);
  return false;
}

function installDispatcher(
  ce: IComputeEngine,
  scope: Scope,
  member: string
): void {
  const own = scope.bindings.get(member);
  const ours = isProtocolDispatcher(own);
  if (own !== undefined && !ours && !isUpgradableShell(own)) return; // shadowed

  if (!ours) {
    // A builtin (system scope) or an outer user definition also shadows: the
    // bare name keeps its established meaning, and only the qualified form
    // reaches the protocol. An outer DISPATCHER does not shadow — that is the
    // static pre-pass seeing the real program's install, which this pass must
    // neither reuse nor mutate.
    const outer =
      scope.parent === null ? undefined : lookup(member, scope.parent);
    if (outer !== undefined && !isProtocolDispatcher(outer)) return;
  }

  const def = dispatcherDefinition(ce, member);
  if (def === null) return;

  // The library twin survives a refresh outside an Epsil batch (a host
  // conformance): the name it stands for does not change.
  const twin =
    ce._epsilLibraryName?.(member) ??
    (ours ? recordedLibraryTwin(own) : undefined);

  try {
    if (ours) updateDef(ce, member, own!, def);
    else ce.declare(member, def, scope);
  } catch {
    return; // A name the engine refuses to bind stays uncallable; never throw.
  }

  const installed = scope.bindings.get(member);
  if (installed !== undefined && isOperatorDef(installed)) {
    const marker = installed.operator as unknown as DispatcherMarker;
    marker[DISPATCHER] = true;
    if (twin !== undefined && twin !== member) marker[LIBRARY_TWIN] = twin;
    // The stored signature carries the DECLARED ceilings, which are fixed at
    // declaration time; the BARE requirements' contribution is the union over
    // the conformers registered at the moment the effects are read, so it is
    // derived lazily rather than baked in here.
    installed.operator._deriveEffects = makeDispatcherDeriver(
      ce,
      member,
      () => marker[LIBRARY_TWIN]
    );
  }
}

/**
 * The dispatcher's LIVE effect set for `member`: what
 * `_BoxedOperatorDefinition._deriveEffects` returns.
 *
 * Per protocol declaring `member` as a function requirement:
 *
 * - A requirement with a DECLARED effect specifier is a CEILING. Conformers
 *   may only be purer, and callers are entitled to rely on the bound durably,
 *   so the declared set — not what the conformers happen to do today — is that
 *   protocol's contribution.
 * - A requirement with a BARE specifier imposes no bound, and its
 *   contribution is the union over the registered conforming implementations
 *   of what each of them actually does (`docs/TYPE_SYSTEM_ROADMAP.md`,
 *   Appendix B, "Changing a field is an effect"). A host callback contributes
 *   the empty set — the same trust extended to a host operator handler, which
 *   also declares its own effects or none. An Epsil function literal
 *   contributes its DECLARED marker effects unioned with the effects inferred
 *   from its body, the honest latent set (the rule `valueBindingEffects`
 *   applies to ordinary bindings).
 *
 * A literal whose `Self`-mentioning annotations fail to parse contributes
 * `'any'` rather than crashing the deriver: conservative top is always sound.
 */
function derivedDispatcherEffects(
  ce: IComputeEngine,
  member: string,
  twin: string | undefined
): EffectSet | undefined {
  // A bare call may fall back to the library twin (CE-1552), so its
  // effects are in the union too.
  let union: EffectSet | undefined =
    twin === undefined
      ? undefined
      : operatorOf(ce.lookupDefinition(twin))?.effects;
  if (union === 'any') return 'any';
  for (const record of protocolsWithMember(ce, member)) {
    union = unionEffectSets(union, recordMemberEffects(ce, record, member));
    if (union === 'any') return 'any';
  }
  return union;
}

/**
 * The effects of a call of the function member `member` that dispatch
 * restricted to the protocol `record` can make: the declared effects of the
 * requirement when it states them, else the union over the implementations
 * of the conformances of `record`. The rules are those of
 * {@link derivedDispatcherEffects}, for one protocol.
 */
function recordMemberEffects(
  ce: IComputeEngine,
  record: ProtocolRecord,
  member: string
): EffectSet | undefined {
  const shape = requirementShape(ce, record, member);
  if (shape === null) return undefined;

  const declared = signatureEffects(shape);
  if (declared !== undefined) return declared;

  let union: EffectSet | undefined = undefined;
  for (const edge of edgesOf(ce, record)) {
    // A PENDING edge is not a dispatch candidate — `bestCandidates` skips it,
    // which is what makes a call through one the
    // `protocol-implementation-missing` runtime error — so its
    // implementation is never invoked and must not widen the union.
    if (edge.pending) continue;
    const impl = edge.impl?.[member];
    if (impl === undefined) continue;
    if (!isExpressionImplementation(impl)) continue;
    try {
      union = unionEffectSets(
        union,
        inferFunctionLiteralEffects(ce, impl).effects
      );
      union = unionEffectSets(
        union,
        declaredImplementationSignature(
          impl,
          selfAwareResolver(ce._typeResolver)
        )?.effects
      );
    } catch {
      union = 'any';
    }
    if (union === 'any') return 'any';
  }
  return union;
}

/** The memo of {@link qualifiedMemberEffects}, per protocol record and
 * member, stamped as `makeDispatcherDeriver` stamps its memo. */
const QUALIFIED_MEMBER_EFFECTS = new WeakMap<
  ProtocolRecord,
  Map<
    string,
    {
      conformance: number;
      callable: number;
      scope: WeakRef<object> | undefined;
      value: EffectSet | undefined;
    }
  >
>();

/** The `(record, member)` pairs whose effects are being computed, each with
 * the start of its computation (`startEffectsComputation()`). */
const qualifiedMemberEffectsInFlight: {
  record: ProtocolRecord;
  member: string;
  start: number;
}[] = [];

/**
 * The effects of a qualified protocol call, `ProtocolMember(P, "m", args…)`
 * (`x.(P.m)()`, and a dot call `x.m()` whose bare name `m` is taken by a
 * definition of the author): {@link recordMemberEffects} of the
 * protocol that `protocol` names in the current scope, or `undefined` when
 * the scope sees no such protocol. The effect channels read it through
 * `protocol-member-effects-hook.ts`.
 *
 * A request for a pair that is being computed (an implementation that calls
 * the member again through the same protocol) contributes nothing, as the
 * in-flight case of `makeDispatcherDeriver` does. A result computed while
 * another pair or a dispatcher derivation is in flight (either can give a
 * partial set), that read the partial answer of an older computation in
 * progress (`EffectsDerivation.cut`), or while a result may be discarded, is
 * not kept.
 */
function qualifiedMemberEffects(
  ce: IComputeEngine,
  protocol: string,
  member: string
): EffectSet | undefined {
  const record = qualifiedProtocolRecord(ce, protocol, member);
  if (record === undefined) return undefined;
  const inFlight = qualifiedMemberEffectsInFlight.find(
    (x) => x.record === record && x.member === member
  );
  if (inFlight !== undefined) {
    notePartialEffects(inFlight.start);
    return undefined;
  }
  let perRecord = QUALIFIED_MEMBER_EFFECTS.get(record);
  if (perRecord === undefined) {
    perRecord = new Map();
    QUALIFIED_MEMBER_EFFECTS.set(record, perRecord);
  }
  // Which edges of the record the scope sees depends on the scope when the
  // record holds edges of a scope.
  const scope = hasProtocolHeldEdges(record)
    ? ce.context?.lexicalScope
    : undefined;
  const cached = perRecord.get(member);
  if (
    cached !== undefined &&
    cached.conformance === ce._conformanceVersion &&
    cached.callable === ce._callableVersion &&
    cached.scope?.deref() === scope
  )
    return cached.value;
  // Learns whether the value read the partial answer of an older
  // computation.
  const frame = beginEffectsDerivation(false);
  qualifiedMemberEffectsInFlight.push({ record, member, start: frame.start });
  let value: EffectSet | undefined;
  try {
    value = recordMemberEffects(ce, record, member);
  } finally {
    qualifiedMemberEffectsInFlight.pop();
    endEffectsDerivation(frame);
  }
  if (
    frame.cut === undefined &&
    qualifiedMemberEffectsInFlight.length === 0 &&
    dispatcherDerivationsInFlight === 0 &&
    !ce._resultMayBeDiscarded()
  )
    perRecord.set(member, {
      conformance: ce._conformanceVersion,
      callable: ce._callableVersion,
      scope: scope === undefined ? undefined : new WeakRef(scope),
      value,
    });
  return value;
}

setProtocolMemberEffectsHook((ce, protocol, member, scope) => {
  const engine = ce as IComputeEngine;
  const run = () => qualifiedMemberEffects(engine, protocol, member);
  // The scope that the call reads its names from: the protocol and the
  // conformances that it sees are those of that scope.
  return scope === undefined || scope === engine.context?.lexicalScope
    ? run()
    : engine._inScope(scope as Scope, run);
});

/**
 * The memoized, re-entrancy-guarded deriver installed on the dispatcher
 * definition of `member` — see {@link derivedDispatcherEffects} for what it
 * computes and Appendix B, "Changing a field is an effect", for why the value
 * is derived rather than fixed at protocol-declaration time.
 *
 * The memo is stamped on the two monotone counters that can change the answer:
 * the conformance-registry version (a new conformer enters the union) and the
 * `callable` version (a conformer's body calls a global function that was
 * reassigned). Appendix B's implementation note requires exactly the first of
 * those — "the effects cache's key must include the conformance registry among
 * its axes". The memo is also stamped with what the reading scope sees
 * (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 4.2): the
 * protocols that dispatch reaches and the definition of the library twin. It
 * is stamped with the scope itself only when a protocol record holds edges
 * for one of those protocols, as which of those edges the scope sees depends
 * on the scope. So a new scope that sees the same protocols reads the memo.
 *
 * While a computation is in flight the closure returns the set it last
 * produced. That is sound: a conformer whose body calls back through this very
 * dispatcher contributes the union under construction, and each of its other,
 * direct contributions has already been unioned in by the time the cycle
 * closes.
 *
 * While a result may be discarded (`_resultMayBeDiscarded()`: the Epsil
 * static check, or the trial of an overload arm) the closure computes but
 * does NOT stamp: a memo stamped then would keep serving a union derived
 * from a discarded world afterwards. The first read afterwards recomputes.
 * Nor does it stamp a union that read the partial answer of a computation
 * that started before it (`notePartialEffects()`, `effects-derivations.ts`).
 */
function makeDispatcherDeriver(
  ce: IComputeEngine,
  member: string,
  /** The library twin recorded on the dispatcher the deriver belongs to. */
  twin: () => string | undefined
): () => EffectSet | undefined {
  let stampedConformance = -1;
  let stampedCallable = -1;
  /** The protocols that the reading scope of the memo sees, and the
   * definition of the twin there: re-entering a kept scope, or entering a
   * new one, advances neither counter. */
  let stampedRecords: readonly ProtocolRecord[] = [];
  let stampedTwin: unknown;
  /** The reading scope of the memo, held weakly, when a protocol record holds
   * edges for one of the protocols. */
  let stampedScope: WeakRef<object> | undefined;
  let memo: EffectSet | undefined = undefined;
  /** The derivation in progress, if any. */
  let inFlight: EffectsDerivation | undefined = undefined;
  return (): EffectSet | undefined => {
    if (inFlight !== undefined) {
      notePartialEffects(inFlight);
      return memo;
    }
    const records = protocolsWithMember(ce, member);
    const name = twin();
    const twinDef = name === undefined ? undefined : ce.lookupDefinition(name);
    const scope = records.some(hasProtocolHeldEdges)
      ? ce.context?.lexicalScope
      : undefined;
    if (
      stampedConformance === ce._conformanceVersion &&
      stampedCallable === ce._callableVersion &&
      stampedTwin === twinDef &&
      (stampedRecords === records ||
        (stampedRecords.length === records.length &&
          stampedRecords.every((r, i) => r === records[i]))) &&
      stampedScope?.deref() === scope
    )
      return memo;
    const derivation = beginEffectsDerivation();
    inFlight = derivation;
    dispatcherDerivationsInFlight += 1;
    try {
      memo = derivedDispatcherEffects(ce, member, name);
      // A union that read a qualified call whose effects were in flight
      // (`qualifiedMemberEffects()`), or the partial set of a derivation
      // that started before this one (`notePartialEffects()`), saw a partial
      // set: it is returned, and computed again at the next read.
      if (
        !ce._resultMayBeDiscarded() &&
        qualifiedMemberEffectsInFlight.length === 0 &&
        derivation.cut === undefined
      ) {
        stampedConformance = ce._conformanceVersion;
        stampedCallable = ce._callableVersion;
        stampedRecords = records;
        stampedTwin = twinDef;
        if (stampedScope?.deref() !== scope)
          stampedScope = scope === undefined ? undefined : new WeakRef(scope);
      } else {
        // `memo` holds the new union: the stamps of the previous one must
        // not serve it, in this scope or in another.
        stampedConformance = -1;
      }
      return memo;
    } finally {
      inFlight = undefined;
      endEffectsDerivation(derivation);
      dispatcherDerivationsInFlight -= 1;
    }
  };
}

/** The number of dispatcher derivations (`makeDispatcherDeriver()`) in
 * progress: while one is, a dispatcher read by a nested derivation can give
 * the partial set of its last memo. */
let dispatcherDerivationsInFlight = 0;

/**
 * The dispatcher's `OperatorDefinition`.
 *
 * The stored signature is deliberately WIDE in its parameters (`any`): the
 * real parameter types depend on `Self`, which is only known per call site, so
 * the checking happens in the `canonical` handler (P1's static half) and the
 * result in the `type` handler. What the signature DOES carry is the
 * requirement's parameter NAMES, so that a named call can be permuted into
 * declaration order ({@link sharedParameterName}), and its EFFECTS.
 *
 * The effects are a two-part rule (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B,
 * "Changing a field is an effect"):
 *
 * - A requirement that DECLARES an effect specifier states a CEILING —
 *   conformers may be purer, never more effectful — so callers may rely on it
 *   durably. Those ceilings are static, and their union across the protocols
 *   sharing the name is what this function stamps here, as the initial value.
 * - A requirement with a BARE specifier imposes no bound at all. Its
 *   contribution is the union of the effects of the conforming
 *   implementations registered right now, which changes as conformances
 *   register. That part is refreshed on read, through the `_deriveEffects`
 *   hook {@link installDispatcher} attaches — see
 *   {@link derivedDispatcherEffects}.
 */
function dispatcherDefinition(
  ce: IComputeEngine,
  member: string
): OperatorDefinition | null {
  const records = protocolsWithMember(ce, member);
  if (records.length === 0) return null;

  const shapes = records
    .map((r) => requirementShape(ce, r, member))
    .filter((s): s is FunctionSignature => s !== null);
  if (shapes.length === 0) return null;

  const ranges = new Set(
    shapes.map((s) => {
      const { min, max } = requirementArity(s);
      return `${min}:${max}`;
    })
  );
  const signature: FunctionSignature =
    ranges.size === 1
      ? agreedDispatcherSignature(shapes)
      : {
          kind: 'signature',
          variadicArg: { type: 'any' },
          variadicMin: 1,
          result: 'unknown',
        };

  let effects: EffectSet | undefined = undefined;
  for (const s of shapes)
    effects = unionEffectSets(effects, signatureEffects(s));
  if (effects !== undefined && !isPureEffectSet(effects))
    signature.effects = effects;

  const names = records.map((r) => r.name);
  return {
    description: `Protocol member \`${member}\` (${names.map((n) => `\`${n}\``).join(', ')}); dispatches on the runtime type of its first argument.`,
    ...(effects !== undefined && !isPureEffectSet(effects)
      ? { effects }
      : { pure: true }),
    lazy: false,
    signature,
    canonical: (ops, { engine, operator }) =>
      dispatcherCanonical(engine, member, operator ?? member, ops),
    type: (ops, { engine }) =>
      BoxedType.forResult(
        // A call that may fall back to the library twin has the type of
        // neither alone: it is left to the signature's `unknown`.
        libraryTwinOf(engine, member) !== undefined &&
          !ops.some((x) => x.type === 'error') &&
          !conformsForMember(engine, member, receiverTypeOfDescriptors(ops))
          ? undefined
          : dispatcherResultTypeOfDescriptors(engine, member, null, ops),
        engine._typeResolver
      ),
    evaluate: (ops, options) =>
      dispatchMember(options.engine, member, null, ops, options),
  };
}

/**
 * The parameter name that EVERY requirement shape declares at position
 * `index`, or `undefined` when they disagree or any of them leaves the
 * position unnamed.
 *
 * The dispatcher erases the requirement's parameter TYPES (they depend on
 * `Self`, known only per call site) but must keep its parameter NAMES: a call
 * that names its arguments — `tag(prefix: "p", self: x)` — is permuted into
 * the callee's declaration order at canonicalization, and the dispatcher's
 * synthesized signature is the only declaration that call has to match names
 * against. Without the names, no name matches and the call is rejected instead
 * of dispatched; with them, `dispatcherCanonical` keeps reading the receiver as
 * `ops[0]` unchanged, whatever position the author wrote it in. See
 * `docs/LANGUAGE-MODEL.md` (ruling C6).
 *
 * Several protocols may declare a member of the same name with differently
 * named parameters. One dispatcher serves them all, so a position they do not
 * agree on is left unnamed — positional-only, exactly as before.
 */
function sharedParameterName(
  shapes: ReadonlyArray<FunctionSignature>,
  index: number
): string | undefined {
  const name = requirementParameters(shapes[0])[index]?.name;
  if (name === undefined) return undefined;
  for (let i = 1; i < shapes.length; i++)
    if (requirementParameters(shapes[i])[index]?.name !== name)
      return undefined;
  return name;
}

/**
 * The dispatcher's signature when every requirement shape takes the same
 * numbers of arguments: one `any` parameter per position, the positions
 * after the required ones optional.
 *
 * The default of an optional position is the placeholder
 * {@link PROTOCOL_DEFAULT}, not a value. The requirement owns the default,
 * and {@link dispatchMember} replaces the placeholder with the default of the
 * requirement it selects when the call is evaluated (the v2 rule of R9 of
 * `docs/plans/2026-10-31-parameter-default-values.md`). A value filled at
 * canonicalization would stay in the canonical call after a program in a
 * nested scope declares the protocol again with another default, and would
 * reach the
 * library twin of the member ({@link dispatcherCanonical}). The placeholder
 * lets a named argument skip a position (`sc(x, b: 5)`): the named-argument
 * normalization fills the hole with it. {@link dispatcherCanonical} drops a
 * placeholder after the last written argument, so a positional call keeps
 * the operands it was written with.
 */
function agreedDispatcherSignature(
  shapes: ReadonlyArray<FunctionSignature>
): FunctionSignature {
  const { min, max } = requirementArity(shapes[0]);
  const param = (i: number): NamedElement => {
    const name = sharedParameterName(shapes, i);
    return name === undefined
      ? { type: 'any' as Type }
      : { name, type: 'any' as Type };
  };
  const args = Array.from({ length: min }, (_, i) => param(i));
  if (max === min) return { kind: 'signature', args, result: 'unknown' };
  const optArgs = Array.from({ length: max - min }, (_, i) => ({
    ...param(min + i),
    default: { kind: 'symbol', name: PROTOCOL_DEFAULT } as const,
  }));
  return { kind: 'signature', args, optArgs, result: 'unknown' };
}

/** The engine-internal symbol that stands for the default value of a
 * parameter in a call of a protocol member ({@link agreedDispatcherSignature}).
 * It is a constant of the core library. */
const PROTOCOL_DEFAULT = 'ProtocolDefault';

function isProtocolDefault(x: Expression | undefined): boolean {
  return isSymbol(x, PROTOCOL_DEFAULT);
}

/** `ops` without the {@link PROTOCOL_DEFAULT} placeholders after the last
 * other operand: the operands that the call was written with, up to the
 * last one. `ops` itself when it ends with no placeholder. */
function withoutTrailingDefaults(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  let n = ops.length;
  while (n > 0 && isProtocolDefault(ops[n - 1])) n -= 1;
  return n === ops.length ? ops : ops.slice(0, n);
}

//
// ── Static half (P1) ─────────────────────────────────────────────────────────
//

/**
 * The static type of the receiver of a call, or `undefined` when there is no
 * receiver to read one from (no operands, or an operand that is already an
 * error).
 */
function receiverType(ops: ReadonlyArray<Expression>): Type | undefined {
  const self = ops[0];
  if (self === undefined || !self.isValid) return undefined;
  // `Self` is a type-variable binding, so a literal receiver binds its TIER,
  // not its value type (the solver-boundary rule of `solveArm`): with
  // `Self = 3`, `compare(3, 4)` would check argument 2 against the declared
  // `Self` — the value type `3` — and refute `4` as provably disjoint, where
  // the pre-O9 receiver type `integer` admitted it. A literal
  // projects ALL the way to its tier (`stripNumericRanges`) — an
  // over-double-range literal's sign range (`integer<0..> & !0`
  // for `10⁴⁰⁰`) is an intersection, which `isDecidedReceiverType` treats
  // as undecided, so leaving it would turn a decided pre-O9 receiver into
  // an undispatched one. Conformance lookups
  // widen the same way: conformances are declared against tiers.
  return self._literalType !== undefined
    ? stripNumericRanges(self.type.type)
    : widenValueTypes(self.type.type);
}

/**
 * Does a value of type `receiver` conform to a protocol that declares
 * `member`? True when the type is decided for dispatch and a conformance
 * edge of such a protocol applies to it: registered on the type or on a
 * supertype, with an implementation of the member, inherited, or still
 * pending. A conforming value calls the member, and a pending edge then
 * reports `protocol-implementation-missing`, as it does with no library twin
 * (P3). A value that conforms to none calls the library twin (CE-1552).
 */
function conformsForMember(
  ce: ProtocolReadView,
  member: string,
  receiver: Type | undefined
): boolean {
  if (receiver === undefined || !isDecidedReceiverType(receiver)) return false;
  return protocolsWithMember(ce, member).some((record) =>
    edgesOf(ce, record).some(
      (edge) => edgeTargetAt(ce, edge, receiver) !== null
    )
  );
}

/**
 * The library twin of the member `member` when every call of the member
 * with the receiver `receiver` reaches the twin, or `undefined`. It does
 * when the static type of the receiver is decided and no conformance of a
 * protocol that declares the member applies to it or to a subtype of it
 * ({@link candidateRecords} is `null`), the case that
 * {@link dispatcherCanonical} rewrites to the twin.
 *
 * A call that names its arguments takes the names of the function that it
 * reaches: `take([1, 2, 3], count: 2)` is the call `Take([1, 2, 3], 2)`
 * when a protocol has a member `take(self, n)`. Any other receiver can
 * conform when the call is evaluated, and keeps the names of the member: a
 * receiver that conforms, one whose type is not decided, one of a type with
 * a subtype that conforms (`real` when `integer` conforms), and any
 * receiver while the member has no conformance (the body of a `function`
 * is boxed before the conformances of its batch are registered).
 *
 * With `fallback`, the names do not fit the member: the twin is returned
 * also for such a receiver, unless its static type conforms. The caller
 * calls the twin when the names fit it. A call with names that fit neither
 * function, or with a receiver that conforms, keeps the error of the
 * member. A value that conforms when the call runs then reaches the twin,
 * where the member would refuse the names: the fallback turns an error
 * into the value of the twin, and never changes a value.
 *
 * A `function` boxed before the conformances of its batch keeps the names
 * of the member also for a receiver that conforms to none: in that batch,
 * `function h() { take([1, 2], n: 1) }` dispatches when it runs, and the
 * call reaches the twin with its arguments by position.
 *
 * `receiver` gives the receiver, made canonical, or `undefined` when the
 * call has none. It is called with the twin, and only when the member has
 * one.
 */
export function namedCallLibraryTwin(
  ce: ProtocolReadView & Pick<PureEngineView, 'lookupDefinition'>,
  member: string,
  receiver: (twin: string) => Expression | undefined,
  fallback = false
): string | undefined {
  const twin = libraryTwinOf(ce, member);
  if (twin === undefined) return undefined;
  const self = receiver(twin);
  const type = self === undefined ? undefined : receiverType([self]);
  if (type !== undefined && candidateRecords(ce, member, type) === null)
    return twin;
  return fallback && !conformsForMember(ce, member, type) ? twin : undefined;
}

/**
 * Does a call of the member `member` with a receiver of the static type
 * `type` reach the library twin of the member for every value of that
 * type? The test of {@link namedCallLibraryTwin}, for a receiver known by
 * its type only (the editor's view of a call).
 */
export function receiverTypeReachesTwin(
  ce: ProtocolReadView & Pick<PureEngineView, 'lookupDefinition'>,
  member: string,
  type: Type
): boolean {
  return (
    libraryTwinOf(ce, member) !== undefined &&
    candidateRecords(ce, member, widenValueTypes(type)) === null
  );
}

/**
 * Can the run time fall back to the library operator `twin`? Only when it
 * evaluates its operands and has a synchronous evaluation, since the
 * dispatcher is synchronous and hands it evaluated operands: a `lazy` twin
 * (`Solve`, which needs the unevaluated equation) and an asynchronous-only
 * one keep the dispatcher's `protocol-implementation-missing`. Their call is
 * still the twin's when the receiver has a type that no conformance of the
 * member could serve, because canonicalization rewrites it before anything
 * is evaluated ({@link dispatcherCanonical}). A member with no conformance
 * yet is not rewritten, so that a later conformance reaches it: its call to
 * a lazy twin is the error (`docs/TYPE_SYSTEM_ROADMAP.md`, name
 * resolution, rule 1).
 */
function isEagerTwin(ce: IComputeEngine, twin: string): boolean {
  const def = operatorOf(ce.lookupDefinition(twin));
  return (
    def !== undefined &&
    !def.lazy &&
    !(def.evaluateAsync !== undefined && def.evaluate === undefined)
  );
}

/**
 * The protocols declaring `member` that could apply to a receiver of static
 * type `receiver` — Appendix A's "the first argument's static type neither
 * conforms nor has any conforming subtype": a record applies when one of its
 * conformance targets is comparable with the receiver type (the receiver
 * conforms, or some conforming subtype of it does).
 *
 * Every record survives when applicability is UNDECIDABLE — when the receiver
 * type is not decided for dispatch ({@link isDecidedReceiverType}), and when
 * NO candidate protocol carries a conformance at all: an entirely unconformed
 * member refutes nothing, since conformance is monotone and arrives in later
 * batches (Appendix A's notebook posture, "declare in one cell, implement in
 * the next").
 *
 * A conformance that the program being canonicalized declares, and has not
 * registered yet, counts as one ({@link announceConformance}).
 *
 * `null` is the remaining case — a decided receiver that conforms to none of
 * the protocols that DO have conformances: Appendix A's static
 * `protocol-implementation-missing`.
 */
function candidateRecords(
  ce: ProtocolReadView,
  member: string,
  receiver: Type | undefined
): readonly ProtocolRecord[] | null {
  const all = protocolsWithMember(ce, member);
  if (all.length === 0) return all;
  if (receiver === undefined || !isDecidedReceiverType(receiver)) return all;

  const applicable = all.filter((r) =>
    [...edgesOf(ce, r), ...announcedOf(r)].some(
      (x) =>
        edgeCouldApply(ce, x, receiver) ||
        programTargetAt(ce, x, receiver) !== null
    )
  );
  if (applicable.length > 0) return applicable;
  return all.every((r) => edgesOf(ce, r).length === 0) ? all : null;
}

/**
 * The conformance target `Self` binds to for `record` at a receiver whose
 * static type is `receiver` — the MOST SPECIFIC applicable edge, the same
 * specificity rule dispatch itself uses ({@link bestCandidates}), so the
 * static check and the runtime selection never disagree about what `Self`
 * means. With `compare` implemented on `real`, `Self` is `real` for
 * `compare(5, 1/2)`: bound to the receiver's own type (`integer`) instead,
 * the call would reject `1/2` while `compare(1/2, 5)` passes.
 *
 * Only the edges dispatch can SELECT for `member` compete: non-pending ones
 * that carry an implementation of it, the filter {@link bestCandidates}
 * applies. A block-less `type integer is P` written after `real`'s
 * implementation applies to an integer receiver, but the call is served by
 * the `real` edge, so `Self` is `real` there too; reading the inheriting
 * edge as the binding rejected `compare(5, 1/2)` statically while the run
 * time accepted it. When no edge is selectable yet, every applicable edge
 * counts — a pending edge is still declared conformance (P3), so its target
 * is a known contract and an argument outside it is an `incompatible-type`
 * at canonical time, before the run time reports
 * `protocol-implementation-missing` for the still-missing implementation
 * (unless another candidate protocol serves the same member name, in which
 * case `dispatchMember` selects that one). A canonicalized call keeps the
 * binding it was checked against: an implementation landing later on a
 * WIDER target does not re-check it, as with every canonical-time verdict.
 *
 * A conformance that the program being canonicalized declares counts as a
 * registered one ({@link announceConformance}).
 *
 * `receiver` itself when the record carries no applicable conformance yet —
 * there is nothing to be more specific than, and a member declared before
 * any conformance is implemented refutes nothing. `null` when two
 * incomparable edges are both most specific: left unchecked here, exactly as
 * an undecided binding is, since the true ambiguity is `dispatchMember`'s to
 * report.
 */
function selfBindingTarget(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  member: string,
  receiver: Type
): Type | null {
  const served: Type[] = [];
  const declared: Type[] = [];
  for (const edge of edgesOf(ce, record)) {
    const target = programTargetAt(ce, edge, receiver);
    if (target === null) continue;
    declared.push(target);
    if (!edge.pending && edge.impl?.[member] !== undefined) served.push(target);
  }
  for (const conformance of announcedOf(record)) {
    const target = programTargetAt(ce, conformance, receiver);
    if (target === null) continue;
    declared.push(target);
    if (conformance.keys.has(member)) served.push(target);
  }
  const admitted = served.length > 0 ? served : declared;
  if (admitted.length === 0) return receiver;
  const minimal = admitted.filter(
    (t) => !admitted.some((u) => u !== t && isSubtype(u, t) && !isSubtype(t, u))
  );
  const distinct = [
    ...new Map(minimal.map((t) => [typeToIdentityKey(t), t])).values(),
  ];
  return distinct.length === 1 ? distinct[0]! : null;
}

/**
 * How `Pipe` completes a call of the protocol member `member` by its bare
 * name with a piped value (`g |> tint(2)`), or `undefined` when the
 * signature installed under the name decides: `member` is not bound to the
 * dispatcher of a member, or the last case below.
 *
 * `Pipe` gives the piped value a parameter whose type it fits, and the last
 * such parameter. The signature of a dispatcher cannot tell: it declares
 * every parameter as `any` ({@link dispatcherDefinition}), so it places
 * every piped value last, and `g |> tint(2)` would be `tint(2, g)`. The
 * call is completed for the function that it reaches instead:
 *
 * - A piped value whose type conforms to a protocol that declares the
 *   member is the receiver of the member, its first argument:
 *   `g |> tint(2)` is `tint(g, 2)`, as `g.tint(2)` is. `signatures` are the
 *   requirements of the protocols that the type conforms to.
 * - Any other piped value reaches the library twin of the member when it
 *   has one ({@link libraryTwinOf}), and takes the parameter that the
 *   signatures of the twin give it: `[1, 2, 3] |> take(2)` is
 *   `take([1, 2, 3], 2)` and `xs |> map(f)` is `map(f, xs)`, with or
 *   without a protocol that declares a member `take` or `map`.
 * - With no twin, a piped value whose type is not decided (a parameter
 *   with no declared type) is the receiver too: only the member can serve
 *   the call, and the value can conform when the call is evaluated.
 * - With no twin, a piped value of a type that conforms to no such protocol
 *   is not the receiver. The signature of the dispatcher places it.
 *
 * `signatures` also tell whether the written call is complete, in which
 * case it takes no piped value. `topic` is the type of the piped value, and
 * `literal` says that the piped value is a number literal, which conforms
 * by its tier, as the receiver of a call does ({@link receiverType}).
 *
 * `valueOf`, when given, reads the value of the piped value, and is called
 * only when `topic` is not decided. The value then takes the place of the
 * piped value in the rules above, so that the parameter `s` of
 * `function f(s) { s |> map(g) }` is placed in the call as the value that
 * `f` receives is placed. Only the evaluate handler of `Pipe` gives it: a
 * static reader has no value to read.
 */
export function pipedMemberCall(
  ce: ProtocolReadView & Pick<PureEngineView, 'lookupDefinition'>,
  member: string,
  topic: Type,
  literal: boolean,
  valueOf?: () => { type: Type; literal: boolean } | undefined
):
  | { signatures: ReadonlyArray<FunctionSignature>; receiver: boolean }
  | undefined {
  const marks = ce.lookupDefinition(member)?.operator as
    DispatcherMarker | undefined;
  if (marks?.[DISPATCHER] !== true) return undefined;
  const requirementsOf = (
    records: readonly ProtocolRecord[]
  ): FunctionSignature[] =>
    records
      .map((record) => requirementShape(ce, record, member))
      .filter((shape): shape is FunctionSignature => shape !== null);
  const all = protocolsWithMember(ce, member);

  let type = literal ? stripNumericRanges(topic) : widenValueTypes(topic);
  let decided = type !== 'error' && isDecidedReceiverType(type);
  const value = !decided && type !== 'error' ? valueOf?.() : undefined;
  if (value !== undefined) {
    type = value.literal
      ? stripNumericRanges(value.type)
      : widenValueTypes(value.type);
    decided = type !== 'error' && isDecidedReceiverType(type);
  }
  if (decided) {
    const conformed = requirementsOf(
      all.filter((record) =>
        edgesOf(ce, record).some(
          (edge) => edgeTargetAt(ce, edge, type) !== null
        )
      )
    );
    if (conformed.length > 0) return { signatures: conformed, receiver: true };
  }

  const twin = libraryTwinOf(ce, member);
  if (twin !== undefined) {
    const signatures = signatureArms(
      ce.lookupDefinition(twin)?.operator?.signature.type
    );
    return signatures === undefined
      ? undefined
      : { signatures, receiver: false };
  }

  if (decided || type === 'error') return undefined;
  const signatures = requirementsOf(all);
  return signatures.length > 0 ? { signatures, receiver: true } : undefined;
}

/**
 * Whether `Pipe` evaluates the piped value `topic` before it places it in a
 * call of `member` by its bare name ({@link pipedMemberCall}), and which
 * value it places then. The placement depends on the value when `member` is
 * bound to the dispatcher of a member that has a library twin, and the type
 * of `topic` is not decided: a value that conforms is the receiver of the
 * member, any other value takes the parameter of the twin. With
 * `function same(x) { x }`, `same(s) |> map(f)` is `s.map(f)` when `s`
 * conforms and `map(f, s)` when it is a list.
 *
 * - `'value'`: the value is placed in every case. The twin evaluates its
 *   arguments ({@link isEagerTwin}), as the member does, or `topic` has
 *   effects, which must occur once.
 * - `'conforming'`: the twin is lazy (`Map`, `Solve`), and `topic` is pure.
 *   The value is placed only when it conforms
 *   ({@link pipedValueConforms}); the twin receives `topic` as it is
 *   written, and evaluates it a second time when it evaluates it.
 * - `undefined`: the placement does not depend on the value (no
 *   dispatcher, no twin, a decided type). The type of `topic` places it.
 */
export function pipedMemberTopicRule(
  ce: IComputeEngine,
  member: string,
  topic: Expression
): 'value' | 'conforming' | undefined {
  const marks = operatorOf(ce.lookupDefinition(member)) as
    DispatcherMarker | undefined;
  if (marks?.[DISPATCHER] !== true) return undefined;
  const type = receiverType([topic]);
  if (type === undefined || type === 'error' || isDecidedReceiverType(type))
    return undefined;
  const twin = libraryTwinOf(ce, member);
  if (twin === undefined) return undefined;
  return !isEagerTwin(ce, twin) && topic.isPure ? 'conforming' : 'value';
}

/** The requirements of `member` in every protocol that declares it: the
 * signatures that a call of the member can take when the receiver conforms
 * ({@link pipedMemberTopicRule}). */
export function pipedMemberRequirements(
  ce: ProtocolReadView,
  member: string
): FunctionSignature[] {
  return protocolsWithMember(ce, member)
    .map((record) => requirementShape(ce, record, member))
    .filter((shape): shape is FunctionSignature => shape !== null);
}

/** Whether the value `value`, piped into a call of `member`, is the
 * receiver of the member: its type conforms to a protocol that declares
 * `member` ({@link pipedMemberTopicRule}). */
export function pipedValueConforms(
  ce: ProtocolReadView,
  member: string,
  value: Expression
): boolean {
  return conformsForMember(ce, member, receiverType([value]));
}

/**
 * P1's static check, shared by the bare dispatcher and the qualified
 * `ProtocolMember` form: exact arity (when the candidate requirements agree on
 * one), then EVERY argument against the requirement's parameter type with
 * `Self` bound to the conformance target dispatch would select for the
 * receiver ({@link selfBindingTarget}), not the receiver's own static type —
 * so a `Self` position is checked against that binding (no joining of `Self`
 * across arguments: both positions are checked against the same target,
 * never a join of what each argument itself contributes), and an ordinary
 * parameter against its own declared type. A mismatch is reported the way
 * every other signature violation is: the offending ARGUMENT is replaced by
 * an `incompatible-type` error (`checkType`), so `compare("a", 3)` names
 * argument 2. An argument whose type is `unknown` or `any` is not checked
 * here: its value is checked when the call is evaluated.
 *
 * With SEVERAL candidate protocols, a position is checked against the JOIN of
 * what they declare there — the same widening {@link dispatcherResultTypeOfDescriptors}
 * applies to the result: any of the candidates may be the one that applies, so
 * a call the qualified form would accept must not be rejected here.
 */
function checkMemberArguments(
  ce: IComputeEngine,
  records: readonly ProtocolRecord[],
  member: string,
  ops: ReadonlyArray<Expression>
): Expression[] {
  // The arity range, when every candidate has the same one: a call may
  // leave out the parameters with a default value.
  const ranges = records.map((r) => {
    const shape = requirementShape(ce, r, member);
    return shape === null ? undefined : requirementArity(shape);
  });
  const range = ranges[0];
  let xs: Expression[] = [...ops];
  if (
    range !== undefined &&
    ranges.every((r) => r?.min === range.min && r.max === range.max)
  ) {
    const count = flatten(xs).length;
    xs = [
      ...checkArity(ce, xs, Math.min(Math.max(count, range.min), range.max)),
    ];
  }

  const selfType = receiverType(xs);
  // An indeterminate receiver binds nothing: every position stays unchecked
  // and the call is decided at run time (Appendix A: "if conformance cannot be
  // decided statically … the call is checked dynamically").
  if (selfType === undefined || !isDecidedReceiverType(selfType)) return xs;

  // Each candidate's own conformance target, the type dispatch binds `Self`
  // to. A binding that comes back `null` (an unresolved ambiguity between
  // equally specific edges) decides nothing about ANY position: leave them
  // all to the run time rather than check against a partial set.
  const bindings = records.map((r) =>
    selfBindingTarget(ce, r, member, selfType)
  );
  if (bindings.some((b) => b === null)) return xs;

  const requirements = records.map((r, i) =>
    requirementAt(ce, r, member, bindings[i]!)
  );
  if (requirements.some((s) => s === null)) return xs;

  for (let i = 1; i < xs.length; i++) {
    // A placeholder stands for the default of the requirement that dispatch
    // selects, not for an argument of type `unknown`.
    if (!xs[i]!.isValid || isProtocolDefault(xs[i])) continue;
    // An argument whose type is `unknown` or `any` says nothing about its
    // value: `c` in `function f(c) { u.move(c) }`. It is accepted at every
    // parameter type, as it is at a parameter of a function
    // (`validateArguments`), and `dispatchMember` checks the value when the
    // call is evaluated. An argument that has no value then (a symbol with
    // no value) reaches the implementation as it is, as a function call
    // passes it (`argumentTypeError` checks a decided type only).
    // `checkType` alone accepts an `unknown` argument only at a parameter
    // that the run-time check of a function covers (`real`, `string`), and
    // refuses it at a tuple, a collection or a function type.
    const argumentType = xs[i]!.type;
    if (argumentType.isUnknown || argumentType.type === 'any') continue;
    const declared = requirements.map(
      (s) => requirementParameters(s!)[i]?.type
    );
    // A position beyond some candidate's arity is not one they agree on (their
    // arities differed, so `checkArity` let the call through): unchecked.
    if (declared.some((t) => t === undefined)) continue;
    xs[i] = checkArgumentType(ce, xs[i], joinOf(declared as Type[]), member);
  }

  return xs;
}

/** The JOIN of the types several candidate requirements declare at one
 * position. Deduplicated first, so the overwhelmingly common single-candidate
 * (and unanimous-candidates) case keeps the declared type — and its spelling —
 * verbatim in the diagnostic. */
function joinOf(types: readonly Type[]): Type {
  const distinct = [
    ...new Map(types.map((t) => [typeToIdentityKey(t), t])).values(),
  ];
  return distinct.length === 1 ? distinct[0]! : (widen(...distinct) as Type);
}

/**
 * The dispatcher's `canonical` handler: the protocols that could apply to the
 * receiver's static type, then {@link checkMemberArguments} against those.
 *
 * A receiver that is DECIDED and matches no candidate is Appendix A's static
 * `protocol-implementation-missing`, reported through the same convention as
 * the `Self` mismatch: the offending argument — here the RECEIVER — carries
 * the error, so the application types `error`.
 */
function dispatcherCanonical(
  ce: IComputeEngine,
  member: string,
  // The protocols use the declared member name. The call must keep the
  // name bound to this dispatcher in the caller's scope (area as measure).
  operator: string,
  ops: ReadonlyArray<Expression>
): Expression {
  // The default of an optional position of the dispatcher is a placeholder
  // (`agreedDispatcherSignature`). After the last written argument it is
  // dropped, on every return of this handler: `stroke(p, "red")` stays as
  // written, and the twin receives the written arguments. A placeholder
  // before a written argument (a position that a named argument skipped)
  // stays, and the library twin cannot express it: the call is the member's.
  ops = withoutTrailingDefaults(ops);

  if (protocolsWithMember(ce, member).length === 0)
    return ce._fn(operator, [...ops]);
  const selfType = receiverType(ops);
  const records = candidateRecords(ce, member, selfType);
  const twin = ops.some(isProtocolDefault)
    ? undefined
    : libraryTwinOf(ce, member);
  // A receiver that no protocol could serve is the library twin's call. So
  // is a decided receiver that conforms to none, with an arity that no
  // requirement admits (from its required parameters to all of them): a
  // value of a subtype that conforms at run time would only get the member's
  // arity error. An undecided receiver may conform at run time, where the
  // member's arity check reports the call.
  if (
    twin !== undefined &&
    (records === null ||
      (selfType !== undefined &&
        isDecidedReceiverType(selfType) &&
        !conformsForMember(ce, member, selfType) &&
        !protocolsWithMember(ce, member).some((r) => {
          const shape = requirementShape(ce, r, member);
          if (shape === null) return false;
          const { min, max } = requirementArity(shape);
          return ops.length >= min && ops.length <= max;
        })))
  )
    return ce.function(twin, [...ops]);
  // A receiver that is not known to conform (an undecided type, a supertype
  // of a conformance target, or a member with no conformance yet) is decided
  // at run time, between the member and the twin: the argument check of the
  // member would reject a call the twin accepts.
  if (twin !== undefined && !conformsForMember(ce, member, selfType))
    return ce._fn(operator, [...ops]);
  if (records === null)
    return ce._fn(operator, [
      ce.error(
        [
          'protocol-implementation-missing',
          `no implementation of \`${member}\` applies to a value of type \`${typeToString(selfType!)}\``,
        ],
        ops[0]!.toString()
      ),
      ...ops.slice(1),
    ]);

  return ce._fn(operator, checkMemberArguments(ce, records, member, ops));
}

/**
 * `ProtocolMember`'s `canonical` handler (P14/P30): the SAME static half as
 * the bare dispatcher, restricted to the named protocol. Without it a
 * qualified call reached the implementation with neither an arity nor a
 * `Self`-position check.
 *
 * No applicability filtering here: the author named the protocol, so there is
 * nothing to select between — an inapplicable receiver is the ordinary runtime
 * `protocol-implementation-missing`.
 */
export function canonicalProtocolMember(
  ce: IComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  const parts = protocolMemberOperandsOf(ops);
  if (parts === null) return ce._fn('ProtocolMember', [...ops]);
  const record = qualifiedProtocolRecord(ce, parts.protocol, parts.member);
  if (record === undefined || record.members[parts.member]?.kind !== 'function')
    return ce._fn('ProtocolMember', [...ops]);

  return ce._fn('ProtocolMember', [
    ops[0]!,
    ops[1]!,
    ...checkMemberArguments(ce, [record], parts.member, parts.args),
  ]);
}

/**
 * The static result of a dispatched member call, from operand DESCRIPTORS —
 * the form a `'types'`-shape `type` handler holds. The expression-taking
 * {@link dispatcherResultType} above is the same computation over described
 * operands, kept for the bare dispatcher's own (expressions-shape) handler.
 *
 * Each read is the descriptor twin of the expression read it replaces: an
 * invalid operand is one whose type is `error`, and a number literal is
 * recognized from its structural view, its value travelling in the
 * handler-visible type.
 */
function dispatcherResultTypeOfDescriptors(
  ce: ProtocolReadView,
  member: string,
  only: ProtocolRecord | null,
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  if (ops.some((x) => x.type === 'error')) return 'error';
  const records =
    only !== null
      ? [only]
      : candidateRecords(ce, member, receiverTypeOfDescriptors(ops));
  if (records === null || records.length === 0) return undefined;

  const self = ops[0];
  // Same tier-binding rule as `receiverType`: `Self` never binds a literal's
  // value type, and a literal projects to its bare tier.
  const selfType: Type =
    self === undefined ? 'unknown' : selfTypeOfDescriptor(self);

  const results: Type[] = [];
  for (const record of records) {
    // A `-> Self` result binds to the record's conformance target, as an
    // argument does.
    const binding = selfBindingTarget(ce, record, member, selfType);
    if (binding === null) return undefined;
    const requirement = requirementAt(ce, record, member, binding);
    if (requirement === null) return undefined;
    results.push(unwrapIndeterminateSelf(requirement.result));
  }
  if (results.length === 0) return undefined;
  return results.length === 1 ? results[0] : (widen(...results) as Type);
}

/** The tier a receiver DESCRIPTOR binds `Self` to — the descriptor twin of
 * the projection {@link receiverType} performs. A number literal (which the
 * structural view names) projects all the way to its tier; anything else has
 * its embedded value types widened. */
function selfTypeOfDescriptor(d: OperandDescriptor): Type {
  return d.structureOf?.()?.kind === 'number'
    ? stripNumericRanges(d.type)
    : widenValueTypes(d.type);
}

/** {@link receiverType} over descriptors: `undefined` when there is no
 * receiver, or the receiver is an error. */
function receiverTypeOfDescriptors(
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const self = ops[0];
  if (self === undefined || self.type === 'error') return undefined;
  return selfTypeOfDescriptor(self);
}

/**
 * A `Self`-typed RESULT at an INDETERMINATE receiver, unwrapped to the
 * primitive. `requirementAt` substitutes `Self` as an alias `TypeReference`
 * whose `def` is the receiver's static type (P12 — so diagnostics quote the
 * substituted spelling); when that type is `unknown` or `any` the wrapper is
 * a trap: the reference PRINTS like the primitive but defeats every
 * primitive-keyed acceptance gate downstream — `BoxedType.isUnknown` is
 * false for it, so e.g. `checkNumericArgs` (which admits a primitive
 * `unknown` operand as "infer later") rejected `negated(_) * 10` with
 * `incompatible-type number/unknown` while the identical shape through a
 * plain function worked. There is no diagnostic-spelling benefit to keep the
 * wrapper for: its name IS "unknown"/"any". Only the top level needs
 * unwrapping — a reference nested inside a composite (`list<Self>`) is
 * consumed by subtyping, where alias references are transparent.
 */
function unwrapIndeterminateSelf(t: Type): Type {
  if (
    typeof t !== 'string' &&
    t.kind === 'reference' &&
    t.alias &&
    (t.def === 'unknown' || t.def === 'any')
  )
    return t.def;
  return t;
}

//
// ── Dynamic half (P1, P29) ───────────────────────────────────────────────────
//

/** One applicable implementation: the edge that carries it and the protocol it
 * belongs to. */
type Candidate = {
  record: ProtocolRecord;
  edge: ConformanceRecord;
  impl: Expression | JSImplementation;
  /** The GROUND target the edge stands for at this receiver — the edge's own
   * target, or the INSTANTIATED head of a conditional edge. Specificity is
   * compared on this, never on `edge.target` (which may be open). */
  target: Type;
};

/** Longest argument list that {@link ambiguousCallAdvice} writes in full. */
const ADVICE_ARGUMENTS_LENGTH = 30;

/** Whether Epsil reads `name` as a name with no backquotes around it. A
 * message cannot show the backquotes: they mark its code. */
function isPlainEpsilName(name: string): boolean {
  return (
    /^[A-Za-z]\w*$/.test(name) &&
    name !== 'let' &&
    !HARD_RESERVED_WORDS.has(name)
  );
}

/**
 * The Epsil text of an argument of a call, or `undefined` when the text form
 * of the engine may not be Epsil: only a name, `true`, `false`, a decimal
 * number and a string with no escape have a text here. The text form writes a
 * name of several letters between double quotes, so a name is read from the
 * symbol.
 */
function simpleArgumentText(x: Expression): string | undefined {
  if (isProtocolDefault(x)) return undefined;
  if (isSymbol(x)) {
    const name = x.symbol;
    if (name === 'True' || name === 'False') return name.toLowerCase();
    return isPlainEpsilName(name) ? name : undefined;
  }
  const text = x.toString();
  if (isString(x)) return /^"[^"`\\{}]*"$/.test(text) ? text : undefined;
  return /^-?\d+(\.\d+)?$/.test(text) ? text : undefined;
}

/**
 * The sentence of a `protocol-call-ambiguous` error that says what to write:
 * the qualified call of each protocol, `Monoid.mul(3, 4)`.
 *
 * The arguments are those of the call node `expression`, as the program
 * wrote them (`mul(k, 4)`), or else the values `ops`. A call is written
 * `Monoid.mul(…)` when an argument has no simple text, when the list is long,
 * or when the member of that protocol does not take these arguments: the
 * candidates are chosen by the first argument only.
 *
 * A protocol with two conformances that apply (an empty list, with
 * implementations for `list<string>` and `list<integer>`) is not named: its
 * qualified call is ambiguous too. When no protocol is left, the advice is
 * about the value.
 */
function ambiguousCallAdvice(
  ce: IComputeEngine,
  best: readonly Candidate[],
  member: string,
  runtime: Type,
  ops: ReadonlyArray<Expression>,
  expression: Expression | undefined,
  reader: EdgeReader | undefined
): string {
  // `best` leaves out a candidate that a more specific one of ANOTHER protocol
  // replaces, so the candidates of the qualified call are found on their own.
  const single = best.filter(
    (c) => bestCandidates(ce, [c.record], member, runtime, reader).length === 1
  );
  if (single.length === 0)
    return 'Call it with a value that only one of them accepts.';
  if (![member, ...single.map((c) => c.record.name)].every(isPlainEpsilName))
    return 'Write the name of the protocol and a dot before the name of the function.';

  const written =
    isFunction(expression) && expression.operator !== 'ProtocolMember'
      ? withoutTrailingDefaults(expression.ops)
      : ops;
  const args = written.length === ops.length ? written : ops;
  const texts = args.map(simpleArgumentText);
  const list = texts.includes(undefined) ? undefined : texts.join(', ');

  const calls = single.map(({ record, target }) => {
    const shape = requirementShape(ce, record, member);
    const arity = shape === null ? undefined : requirementArity(shape);
    const fits =
      arity !== undefined &&
      ops.length >= arity.min &&
      ops.length <= arity.max &&
      argumentTypeError(
        ce,
        requirementAt(ce, record, member, target),
        ops,
        member
      ) === null;
    const inside =
      fits && list !== undefined && list.length <= ADVICE_ARGUMENTS_LENGTH
        ? list
        : '…';
    return `\`${record.name}.${member}(${inside})\``;
  });
  return `Write ${[...new Set(calls)].join(' or ')} to name the one you meant.`;
}

/**
 * Dispatch `member` on the runtime type of `ops[0]` (P1).
 *
 * Only IMPLEMENTATION-CARRYING, non-pending edges are candidates: an edge that
 * merely INHERITS its completeness from a supertype's implementation (phase
 * 2's `refreshInheritedPending`) has nothing of its own to call, and
 * inheritance falls out of subtyping anyway — an `integer` value against an
 * implementation registered on `number` admits through `isSubtype`, so the
 * `number` edge is selected. A PENDING edge is likewise not a candidate, which
 * is what makes dispatch through one the `protocol-implementation-missing`
 * runtime error the diagnostics table promises.
 *
 * `only` restricts the search to a single protocol — the qualified call
 * (`Comparable.compare(x, y)`, P14).
 */
function dispatchMember(
  ce: IComputeEngine,
  member: string,
  only: ProtocolRecord | null,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions> & { expression?: Expression },
  /** The scope whose edges are read, when it is not the current scope. */
  reader?: EdgeReader
): Expression | undefined {
  // The placeholders after the last written argument (`dispatcherCanonical`
  // drops them; a call boxed without that handler can hold them).
  ops = withoutTrailingDefaults(ops);
  const self = ops[0];
  if (self === undefined) return undefined;

  const records = only !== null ? [only] : protocolsWithMember(ce, member);
  if (records.length === 0) return undefined;

  // An operand that is already an error, or one whose type is still open, is
  // not a receiver dispatch can key on: stay symbolic (the engine's "not yet").
  if (!self.isValid) return undefined;
  // Tier-binding rule again (`receiverType`): conformance edges are declared
  // against tiers, so a literal receiver dispatches on its tier, not on its
  // value type — and a literal's range (or its over-double-range sign
  // intersection) must not read as an undecided receiver here.
  const runtime =
    self._literalType !== undefined
      ? stripNumericRanges(self.type.type)
      : widenValueTypes(self.type.type);
  if (!isDecidedReceiverType(runtime)) return undefined;

  const best = bestCandidates(ce, records, member, runtime, reader);

  if (best.length === 0) {
    // The bare call of a member with a library twin, on a value that
    // conforms to no protocol of the member, is the twin's call (CE-1552).
    // The qualified call names the protocol: no fallback. Nor has a call
    // with a placeholder before a written argument, which the twin cannot
    // express (`dispatcherCanonical`).
    const twin =
      only === null && !ops.some(isProtocolDefault)
        ? libraryTwinOf(ce, member)
        : undefined;
    if (
      twin !== undefined &&
      !conformsForMember(ce, member, runtime) &&
      isEagerTwin(ce, twin)
    )
      return ce.function(twin, [...ops]).evaluate(options);
  }

  if (best.length === 0)
    return ce.error(
      [
        'protocol-implementation-missing',
        `no implementation of \`${member}\` applies to a value of type \`${typeToString(runtime)}\``,
      ],
      ce.function(member, [...ops], { form: 'raw' }).toString()
    );

  if (best.length > 1) {
    const where = [
      ...new Set(
        best.map(
          (c) => `${c.record.name}(${displayTypeText(c.edge.targetKey)})`
        )
      ),
    ];
    return ce.error(
      [
        'protocol-call-ambiguous',
        `\`${member}\` applies to a value of type \`${typeToString(runtime)}\` through ${where.map((w) => `\`${w}\``).join(' and ')}. ${ambiguousCallAdvice(ce, best, member, runtime, ops, options.expression, reader)}`,
      ],
      ce.function(member, [...ops], { form: 'raw' }).toString()
    );
  }

  // The SELECTED requirement's arity, enforced here and not only in
  // `checkMemberArguments`: the static check runs on the CANDIDATE set, and
  // when the candidates disagree on arity — or the receiver was undecided —
  // it lets the call through to be decided at run time. Selection has now
  // named one requirement, so its arity range is known; without this, a
  // short call reached `apply` and came back a PARTIAL APPLICATION rather
  // than an error.
  const selected = best[0]!;
  const shape = requirementShape(ce, selected.record, member);
  let exactSources: ReadonlyArray<Expression | undefined> | undefined;
  if (shape !== null) {
    const { min, max } = requirementArity(shape);
    if (ops.length < min || ops.length > max) {
      const takes = min === max ? `${max}` : `from ${min} to ${max}`;
      return ce.error(
        [
          'protocol-signature-mismatch',
          `\`${selected.record.name}.${member}\` takes ${takes} argument${max === 1 ? '' : 's'}; it was called with ${ops.length}`,
        ],
        ce.function(member, [...ops], { form: 'raw' }).toString()
      );
    }
    // The requirement owns its defaults, and every implementation takes the
    // full argument list (CE-1554): a parameter that the call leaves out
    // receives the default of the SELECTED requirement, evaluated as the
    // written arguments were, so that a host callback receives the value of
    // a constant, not its symbol. A supplied argument is passed as it is,
    // also an absent value (`Missing`), as for every other function. A
    // position that a named argument skipped holds the placeholder
    // `ProtocolDefault` (`agreedDispatcherSignature`), and receives the
    // default too.
    if (ops.length < max || ops.some(isProtocolDefault)) {
      const defaults = requirementDefaults(ce, selected.record, member, shape);
      // Under `.N()` an expression implementation reads the exact value of
      // an argument near a jump of its body from the argument's source
      // (`ApplyOptions.exactSources`): the source of a default is the boxed
      // default.
      const written =
        options.numericApproximation === true &&
        isExpressionImplementation(selected.impl)
          ? writtenExactSources(ce, ops, options.expression)
          : undefined;
      const filled: Expression[] = [];
      const sources: (Expression | undefined)[] = [];
      for (let i = 0; i < max; i++) {
        const op = ops[i];
        if (op !== undefined && !isProtocolDefault(op)) {
          filled.push(op);
          sources.push(written?.[i]);
          continue;
        }
        const d = i < min ? undefined : defaults[i - min];
        // A placeholder written at a position without a default: the
        // implementation must not receive it.
        if (d === undefined) {
          const name = requirementParameters(shape)[i]?.name;
          return ce.error(
            [
              'missing',
              name !== undefined
                ? `no value for parameter \`${name}\``
                : `no value for argument ${i + 1}`,
            ],
            ce.function(member, [...ops], { form: 'raw' }).toString()
          );
        }
        filled.push(d.evaluate(operandOptions(options)));
        sources.push(defaultExactSource(ce, d));
      }
      if (written !== undefined) exactSources = sources;
      ops = filled;
    }
  }

  // …and the SELECTED requirement's parameter types, for the same reason: the
  // static check runs on the candidate set (and not at all when the receiver
  // was undecided or the operands arrived raw), so this is the only place an
  // implementation — a host callback in particular, which is trusted with
  // whatever it is handed — is guaranteed to be called within its contract.
  // `Self` binds to the selected edge's target (`selected.target`, from
  // `bestCandidates`), not the receiver's runtime type, as it does in
  // `checkMemberArguments`.
  const mismatch = argumentTypeError(
    ce,
    requirementAt(ce, selected.record, member, selected.target),
    ops,
    member
  );
  if (mismatch !== null) return mismatch;

  const impl = implementationAtReceiver(
    ce,
    selected.edge,
    selected.impl,
    runtime
  );
  const result = invokeImplementation(
    ce,
    impl,
    ops,
    options,
    exactSources ?? writtenExactSources(ce, ops, options.expression)
  );
  // When the type of an argument does not decide a parameter type of the
  // implementation, the call keeps its name over the evaluated arguments, as
  // a call of a function does, and a later evaluation dispatches again and
  // checks the value: `U("a", 1).move(q)` stays for `q` with no value.
  return isExpressionImplementation(impl) &&
    isUndecidedLiteralApplication(result, impl)
    ? undefined
    : result;
}

/**
 * The exact source of the boxed default `d` of a requirement under `.N()`,
 * read from what `d` is bound to, never from its name where the call is
 * made: a local of the same name in the caller is not the default
 * ({@link REQUIREMENT_DEFAULTS}). A symbol default gives the value of the
 * definition it was bound to when the protocol was declared, when that
 * definition is constant; that value then gets the rules of a written
 * argument (`exactArgumentSources`), except that a value that is itself a
 * symbol records nothing. `undefined` when there is no such source: the
 * evaluated default is used.
 */
function defaultExactSource(
  ce: IComputeEngine,
  d: Expression
): Expression | undefined {
  if (!isSymbol(d)) return exactArgumentSources(ce, [d])[0];
  const def = d.valueDefinition;
  if (def === undefined || !def.isConstant) return undefined;
  const value = def.value;
  if (value === undefined || isSymbol(value)) return undefined;
  return exactArgumentSources(ce, [value])[0];
}

/**
 * The sources of the written arguments `ops` of a dispatched call under
 * `.N()` (`exactArgumentSources`), read from the call node `expression`:
 * the bare call `m(args…)`, or the qualified `ProtocolMember(P, m, args…)`.
 * `undefined` at each position when the node does not hold them.
 */
function writtenExactSources(
  ce: IComputeEngine,
  ops: ReadonlyArray<Expression>,
  expression: Expression | undefined
): ReadonlyArray<Expression | undefined> {
  const written = !isFunction(expression)
    ? undefined
    : expression.operator === 'ProtocolMember'
      ? expression.ops.slice(2)
      : withoutTrailingDefaults(expression.ops);
  if (written === undefined || written.length !== ops.length)
    return ops.map(() => undefined);
  return exactArgumentSources(ce, written);
}

/**
 * The first argument that the SELECTED requirement refuses, as the ordinary
 * `incompatible-type` error VALUE — or `null` when every one of them fits.
 *
 * The receiver (position 0) is not re-checked: it is `Self` by construction
 * (`assertSelfFirstParameter`), and the edge was selected by admitting it.
 *
 * Only a DECIDED argument type refutes, the same posture the receiver gate
 * (P32) and the setter's result check take: a still-symbolic operand is no more
 * of an answer here than it is anywhere else.
 */
function argumentTypeError(
  ce: IComputeEngine,
  requirement: FunctionSignature | null,
  ops: ReadonlyArray<Expression>,
  member: string
): Expression | null {
  if (requirement === null) return null;
  const expected = requirementParameters(requirement);
  for (let i = 1; i < ops.length; i++) {
    const arg = ops[i];
    const type = expected[i]?.type;
    if (arg === undefined || type === undefined || !arg.isValid) continue;
    if (!isDecidedReceiverType(arg.type.type)) continue;
    const checked = checkArgumentType(ce, arg, type, member);
    if (!checked.isValid) return checked;
  }
  return null;
}

/**
 * The MOST SPECIFIC implementations of `implKey` admitting a receiver of type
 * `runtime` — the selection BOTH dispatch and property access run (P1).
 *
 * Only IMPLEMENTATION-CARRYING, non-pending edges are candidates; the survivors
 * are the minimal targets under subtyping. Several survivors are either two
 * protocols answering the same name, or two incomparable targets a single value
 * inhabits (P29's empty collection, `list<never>` against `list<string>` and
 * `list<integer>`) — the caller reports that as its own ambiguity error.
 *
 * `implKey` is the key the implementation block stores the handler under: a
 * member name for a function, `__get__x` / `__set__x` for a property accessor.
 *
 * A CONDITIONAL edge is admitted through the same {@link edgeTargetAt} gate,
 * and competes for specificity as the INSTANTIATED head it stands for at this
 * receiver (`list<T>` at a `list<string>` receiver competes as `list<string>`)
 * — which is also what keeps an open type out of `isSubtype`.
 */
function bestCandidates(
  ce: ProtocolReadView,
  records: readonly ProtocolRecord[],
  implKey: string,
  runtime: Type,
  /** The scope whose edges are read, when it is not the current scope. */
  reader?: EdgeReader
): Candidate[] {
  const admitted: Candidate[] = [];
  // A nominal receiver: the edges its own record holds first
  // (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 4.2). An
  // edge of its own record that admits it has the receiver's own type as its
  // target, which no other edge of the protocol is more specific than, so
  // the scan of the protocol's edges is skipped, unless a protocol record
  // holds edges of the protocol: one of them may have the same target and
  // shadow the edge of the type record ({@link shadowsEdge}).
  const own =
    typeof runtime === 'object' && runtime.kind === 'reference'
      ? runtime
      : undefined;
  for (const record of records) {
    if (own !== undefined) {
      const before = admitted.length;
      for (const edge of heldEdges(own, record)) {
        if (edge.pending) continue;
        const impl = edge.impl?.[implKey];
        if (impl === undefined) continue;
        const target = edgeTargetAt(ce, edge, runtime);
        if (target !== null) admitted.push({ record, edge, impl, target });
      }
      if (admitted.length > before) {
        if (!hasProtocolHeldEdges(record)) continue;
        admitted.length = before;
      }
    }
    for (const edge of reader === undefined
      ? edgesOf(ce, record)
      : protocolEdges(record, reader)) {
      if (edge.pending) continue;
      const impl = edge.impl?.[implKey];
      if (impl === undefined) continue;
      const target = edgeTargetAt(ce, edge, runtime);
      if (target !== null) admitted.push({ record, edge, impl, target });
    }
  }
  return admitted.filter(
    (c) =>
      !admitted.some(
        (d) =>
          d !== c &&
          (shadowsEdge(d, c) ||
            (isSubtype(d.target, c.target) && !isSubtype(c.target, d.target)))
      )
  );
}

/**
 * Whether the candidate `c` shadows `d`: two edges of one protocol with the
 * same target key, where `c` is held by a protocol record of a scope inside
 * the scope of the record that holds `d` (an edge in the protocol's own list
 * or held by a type record counts as outside every protocol holder). Such an
 * edge is made where a program that owns only a protocol extending the
 * edge's protocol implements it for a type that an outer edge already
 * covers (`registerConformance`).
 */
function shadowsEdge(c: Candidate, d: Candidate): boolean {
  if (c.record !== d.record || c.edge.targetKey !== d.edge.targetKey)
    return false;
  const holder = edgeHolder(c.edge);
  if (holder === undefined || !('members' in holder)) return false;
  const other = edgeHolder(d.edge);
  if (other === undefined || !('members' in other)) return true;
  const outer = recordScope(other as ProtocolRecord);
  let scope = recordScope(holder as ProtocolRecord)?.parent;
  for (; scope !== undefined && scope !== null; scope = scope.parent)
    if (scope === outer) return true;
  return false;
}

/**
 * Can this receiver type key a dispatch decision? The ONE gate both halves of
 * P1 consult — the static one in {@link dispatcherCanonical} /
 * {@link checkMemberArguments} and the dynamic one in
 * {@link dispatchMember} — so the two can never drift apart on what counts as
 * an answer.
 *
 * Undecided (→ stay symbolic, Appendix A's "if conformance cannot be decided
 * statically … the call is checked dynamically"):
 * - the TOP types (`unknown`, `any`, `value`, `expression`): they answer
 *   "anything", so a value carrying one may still turn out to conform;
 * - COMPOUND types — a `union` (Appendix A's own example: "a union only some
 *   arms of which conform"), an `intersection`, and a type `variable`.
 *   `isSubtype(string | integer, string)` is false for EVERY candidate
 *   target, so committing here would report a miss for a receiver that
 *   conforms on one of its arms.
 *
 * Decided: a single ground primitive, reference or application type — the
 * shape an EVALUATED receiver's synthesized (principal) type has, where a
 * failed subtype test is a genuine refutation (P32).
 */
function isDecidedReceiverType(t: Type): boolean {
  if (typeof t === 'string')
    return (
      t !== 'unknown' && t !== 'any' && t !== 'value' && t !== 'expression'
    );
  return (
    t.kind !== 'union' && t.kind !== 'intersection' && t.kind !== 'variable'
  );
}

/** Invoke one implementation. An Epsil function literal goes through the
 * engine's standard application (`apply`, as `multi-clause.ts`'s
 * `selectAndApply` does); a host callback is called with the boxed operands
 * and its result is boxed. */
function invokeImplementation(
  ce: IComputeEngine,
  impl: Expression | JSImplementation,
  ops: ReadonlyArray<Expression>,
  options: { numericApproximation?: boolean },
  exactSources?: ReadonlyArray<Expression | undefined>
): Expression | undefined {
  if (isExpressionImplementation(impl))
    return atImplementationHome(ce, impl, () =>
      apply(impl, ops, {
        numericApproximation: options.numericApproximation,
        exactSources:
          options.numericApproximation === true ? exactSources : undefined,
      })
    );

  // A host callback is host code that cannot state its purity: no memo
  // keeps a result computed while it ran (`host-handler-changes.ts`).
  noteUncachedHostEvaluation(ce);
  let result: unknown;
  try {
    result = impl.host(...ops);
  } catch (e) {
    return ce.error(['protocol-implementation-missing', messageOf(e)]);
  }
  return boxHostResult(ce, result);
}

/** Box the result of a host implementation. A JS string is a STRING value
 * here, not a symbol: a host callback returns data, and `ce.box("<")` would
 * read it as a symbol name. */
function boxHostResult(ce: IComputeEngine, value: unknown): Expression {
  if (isExpression(value)) return value;
  if (typeof value === 'string') return ce.string(value);
  if (typeof value === 'boolean') return value ? ce.True : ce.False;
  if (typeof value === 'number' || typeof value === 'bigint')
    return ce.number(value);
  if (value === undefined || value === null) return ce.Nothing;
  return ce.box(value as Parameters<IComputeEngine['box']>[0]);
}

//
// ── Qualified calls (P14) ────────────────────────────────────────────────────
//
// `Comparable.compare(x, y)` reaches the engine as `Apply(Field(Comparable,
// "compare"), x, y)`: the parse is a `MemberCall` on the protocol name, and
// its canonical handler (`library/collections.ts`) produces this shape
// whenever the receiver names a protocol. The canonical handler of `Apply`
// (`qualifiedMemberCall()`, `library/core.ts`) then makes the call of a
// function member `ProtocolMember("Comparable", "compare", x, y)`, the form
// of `x.(Comparable.compare)(y)`. `Field` recognizes a base symbol that
// names a protocol and hands back a FUNCTION VALUE — a literal whose body is
// the `ProtocolMember` application that dispatches inside that one protocol.
// So the qualified name is also a first-class value (`[a, b] |> Map(…)`), and
// it works whether or not the bare name is shadowed or ambiguous.
//

/** The protocol a base operand names, or `undefined`. Keyed off the REGISTRY
 * (never off a declaration): a protocol name is not a value, and a bare
 * `Comparable` elsewhere stays an ordinary undeclared symbol. */
export function protocolOfSymbol(
  ce: ProtocolReadView,
  base: Expression
): ProtocolRecord | undefined {
  const name = sym(base);
  if (name === undefined) return undefined;
  // A symbol that HOLDS a value is that value, not a protocol name: the
  // evaluate route never sees one (the operand evaluated to the value), and
  // this keeps the `type` route agreeing with it.
  if (base.valueDefinition?.value !== undefined) return undefined;
  return registryRecord(ce, name);
}

/** `protocolOfSymbol` for a caller that holds the symbol's NAME and knows
 * whether it holds a value (a `'types'`-shape `type` handler reading a
 * symbol structure and its definition), not the symbol expression. */
export function protocolOfName(
  ce: ProtocolReadView,
  name: string,
  holdsValue: boolean
): ProtocolRecord | undefined {
  if (holdsValue) return undefined;
  return registryRecord(ce, name);
}

/** The signature of `P.m` — the requirement with `Self` left opaque. `null`
 * when `m` is not a FUNCTION member of `P`. */
export function protocolMemberSignature(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  member: string
): FunctionSignature | null {
  return requirementShape(ce, record, member);
}

/**
 * The requirement signature behind a QUALIFIED protocol call, for the
 * named-argument seam (`makeCanonicalFunction`, box.ts): given the two names
 * of a raw `Apply(Field(P, "m"), …)` or `ProtocolMember(P, m, …)` callee,
 * the signature whose parameter names a named call is checked against —
 * `compare(self, other: Self)` carries `self`/`other`, so
 * `Comparable.compare(other: y, self: x)` can be permuted into declaration
 * order before the carriers canonicalize (a carrier that reaches
 * canonicalization reports `argument-names-unavailable`).
 *
 * `null` when the names do not designate a protocol requirement: `P` is not
 * in the registry, `m` is not one of its FUNCTION members, or — when
 * `shadowScope` is given (the `Field` route, whose base is a SYMBOL) — the
 * symbol `P` holds a value, in which case `Field` reads that value's field at
 * evaluation instead of the protocol ({@link protocolOfSymbol}'s guard,
 * mirrored here by name because the seam runs before anything is boxed). A
 * `null` leaves the call exactly as it was: the carriers decline as before.
 *
 * `receiverHoldsValue` is given when the base of the `Field` is an
 * already-boxed symbol bound to a CONSTANT (`['Field', P, "'m'"]` where `P`
 * was boxed before, in another scope): whether that binding holds a value.
 * It is used in place of the lookup of the name in `shadowScope`, because a
 * symbol bound to a constant reads that binding when the call is evaluated,
 * even in a scope that declares the same name again. Any other symbol reads
 * the innermost binding of its name when it is evaluated, which the lookup
 * of the name mirrors.
 */
export function qualifiedMemberRequirementShape(
  ce: IComputeEngine,
  protocolName: string,
  member: string,
  shadowScope?: Scope,
  receiverHoldsValue?: boolean
): FunctionSignature | null {
  const record = qualifiedProtocolRecord(ce, protocolName, member);
  if (record === undefined) return null;
  if (record.members[member]?.kind !== 'function') return null;
  if (receiverHoldsValue !== undefined) {
    if (receiverHoldsValue) return null;
  } else if (shadowScope !== undefined) {
    const def = lookup(protocolName, shadowScope);
    if (def !== undefined && isValueDef(def) && def.value.value !== undefined)
      return null;
  }
  return requirementShape(ce, record, member);
}

/**
 * The error of a QUALIFIED name `P.m` (a call, a value, or a property read
 * or write) whose member `m` the protocol `P` does not declare. A qualified
 * name names only a member that `P` itself declares: its value dispatches
 * inside `P` only, over the edges of `P`, and an inherited member would need
 * the edges of the ancestor restricted to the conformers of `P`, which no
 * reader of the registry computes. When an ancestor of `P` declares `m`, the
 * error is `protocol-member-unknown` and says which qualified name to write
 * (`PartialOrder.compare` for `FloorRing.compare`); otherwise it is the
 * ordinary `unknown-field`.
 */
function qualifiedMemberError(
  ce: IComputeEngine,
  record: ProtocolRecord,
  member: string
): Expression {
  for (const ancestor of closureRecords(ce, parentRecordsOf(ce, record))) {
    const name = ancestor.name;
    if (ancestor.members[member] === undefined) continue;
    return ce.error([
      'protocol-member-unknown',
      `\`${member}\` is a member of \`${name}\`, which \`${record.name}\` extends; write \`${name}.${member}\``,
    ]);
  }
  return ce.error(['unknown-field', member], record.name);
}

/** The value of `P.m`: a function literal that dispatches inside `P` only.
 * `undefined` when `m` is not a function member of `P`, except that a member
 * an ancestor of `P` declares gives the error of
 * {@link qualifiedMemberError}. */
export function protocolMemberValue(
  ce: IComputeEngine,
  record: ProtocolRecord,
  member: string
): Expression | undefined {
  const shape = requirementShape(ce, record, member);
  if (shape === null)
    return record.members[member] === undefined && record.extends.length > 0
      ? qualifiedMemberError(ce, record, member)
      : undefined;
  const parameters = requirementParameters(shape);
  const params = parameterNames(shape, parameters.length);
  // A parameter with a default value is an `Optional` parameter of the
  // literal whose default is the placeholder {@link PROTOCOL_DEFAULT}, so
  // `Figure.rotate(r, a)` calls the member with the full argument list and
  // dispatch fills the requirement's default when the call is evaluated, in
  // the scope that declares the protocol ({@link REQUIREMENT_DEFAULTS}). A
  // value of `P.m` stored before a later program declares the constant again
  // then reads its new value, as a call of the member does (CE-1557). The
  // type of the filled default is checked by dispatch.
  const required = shape.args?.length ?? 0;
  const declared = params.map((name, i) => {
    const p = parameters[i]!;
    if (i < required || p.default === undefined) return { sym: name };
    return ['Optional', { sym: name }, PROTOCOL_DEFAULT];
  });
  // Boxed in the scope of the dispatchers of the protocol, the scope that
  // declares it or the global scope, so that a local of the caller cannot
  // shadow the placeholder, and the call names the protocol that its scope
  // sees (`record`), wherever the value is called. Its body chooses among
  // the edges that the caller sees ({@link qualifiedCallReader}).
  const literal = ce._inScope(
    dispatcherScope(
      ce,
      liveRecordScope(record) ?? ce._evalContextStack[1]?.lexicalScope
    ),
    () =>
      ce.box([
        'Function',
        [
          'ProtocolMember',
          { str: qualifiedProtocolKey(ce, record) },
          { str: member },
          ...params.map((name) => ({ sym: name })),
        ] as unknown as Parameters<IComputeEngine['box']>[0],
        ...declared,
      ] as unknown as Parameters<IComputeEngine['box']>[0])
  );
  // The body is a `Block` of one statement, the `ProtocolMember` call.
  const body = isFunction(literal, 'Function') ? literal.op1 : undefined;
  for (const statement of isFunction(body, 'Block') ? body.ops : [])
    QUALIFIED_BODIES.add(statement);
  return literal;
}

/** The `ProtocolMember` call of the body of each value of `P.m`
 * ({@link protocolMemberValue}). */
const QUALIFIED_BODIES = new WeakSet<Expression>();

/** What a scope reads of the edges of a protocol: the scope is the top of
 * `_evalContextStack` (`conformance-store.ts`). */
type EdgeReader = ScopeHost & { readonly _protocolRegistry: object };

/**
 * The reader of the edges for the evaluation of `expression`, a
 * `ProtocolMember` call, when it is the body of a value of `P.m`: the
 * scope of the caller, the context under the call frame of the value.
 * The body runs in the scope of the dispatchers of `P`, which does not see
 * the edges that a protocol of the caller's scope holds; the unqualified
 * call, which runs in the caller's scope, sees them. `undefined` otherwise:
 * the current scope reads.
 */
function qualifiedCallReader(
  ce: IComputeEngine,
  expression: Expression | undefined
): EdgeReader | undefined {
  if (expression === undefined || !QUALIFIED_BODIES.has(expression))
    return undefined;
  const stack = ce._evalContextStack;
  if (stack.length < 2 || ce.context.name !== 'call') return undefined;
  return {
    _evalContextStack: stack.slice(0, -1),
    _protocolRegistry: ce._protocolRegistry,
  };
}

/** Parameter names for the wrapper literal: the requirement's own names when
 * they are all present and distinct (so `Comparable.compare` reads as
 * `(self, other) => …`), else positional placeholders. The body mentions
 * nothing else, so no capture is possible either way. */
function parameterNames(shape: FunctionSignature, arity: number): string[] {
  const declared = requirementParameters(shape).map((a) => a.name);
  const fallback = Array.from({ length: arity }, (_, i) => `x${i + 1}`);
  if (declared.length !== arity) return fallback;
  if (declared.some((n) => n === undefined)) return fallback;
  const names = declared as string[];
  if (new Set(names).size !== names.length) return fallback;
  return names;
}

/** The three parts of a `ProtocolMember(P, m, args…)` application — the
 * lowering of a qualified protocol call. */
function protocolMemberOperandsOf(
  ops: ReadonlyArray<Expression>
): { protocol: string; member: string; args: Expression[] } | null {
  const protocol = isString(ops[0]) ? ops[0].string : sym(ops[0]);
  const member = isString(ops[1]) ? ops[1].string : sym(ops[1]);
  if (protocol === undefined || member === undefined) return null;
  return { protocol, member, args: ops.slice(2) };
}

/** `ProtocolMember`'s `evaluate`: P1 dispatch restricted to one protocol. */
export function evaluateProtocolMember(
  ce: IComputeEngine,
  ops: ReadonlyArray<Expression>,
  options: Partial<EvaluateOptions> & { expression?: Expression }
): Expression | undefined {
  const parts = protocolMemberOperandsOf(ops);
  if (parts === null) return undefined;
  const record = qualifiedProtocolRecord(ce, parts.protocol, parts.member);
  if (record === undefined)
    return ce.error([
      'protocol-unknown',
      `the protocol \`${keyName(parts.protocol)}\` is unknown`,
    ]);
  if (record.members[parts.member] === undefined)
    return qualifiedMemberError(ce, record, parts.member);
  if (record.members[parts.member]?.kind !== 'function')
    return ce.error(['unknown-field', parts.member], record.name);
  const reader = qualifiedCallReader(ce, options.expression);
  // The value of `P.m` is one literal for every caller, and its application
  // memo does not key on the scope of the caller: when a protocol record of
  // a live scope holds edges of `P`, the choice depends on that scope, and no
  // memo keeps the result. Also when the caller does not see that record: a
  // result kept for it would be served to a caller that sees it.
  if (reader !== undefined && hasProtocolHeldEdges(record))
    noteUncachedHostEvaluation(ce);
  return dispatchMember(ce, parts.member, record, parts.args, options, reader);
}

/** The name an operand DESCRIPTOR spells: a string literal's text, or a
 * symbol's name — the descriptor twin of `isString(x) ? x.string : sym(x)`.
 * Shared by the two `ProtocolMember`/`ProtocolProperty` descriptor readers
 * below. */
function nameOfDescriptor(
  d: OperandDescriptor | undefined
): string | undefined {
  const s = d?.structureOf?.();
  if (s?.kind === 'string') return s.text;
  if (s?.kind === 'symbol') return s.name;
  return undefined;
}

/** {@link protocolMemberOperandsOf} over descriptors. */
function protocolMemberOperandsOfDescriptors(
  ops: ReadonlyArray<OperandDescriptor>
): { protocol: string; member: string; args: OperandDescriptor[] } | null {
  const protocol = nameOfDescriptor(ops[0]);
  const member = nameOfDescriptor(ops[1]);
  if (protocol === undefined || member === undefined) return null;
  return { protocol, member, args: ops.slice(2) };
}

/** `ProtocolMember`'s `type`: the requirement's result at `Self` = the static
 * type of the first argument. Reads operand DESCRIPTORS, so the derivation
 * cannot canonicalize, declare or evaluate anything. */
export function protocolMemberResultType(
  ce: ProtocolReadView,
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const parts = protocolMemberOperandsOfDescriptors(ops);
  if (parts === null) return undefined;
  const record = qualifiedProtocolRecord(
    ce as ScopeHost & ProtocolReadView,
    parts.protocol,
    parts.member
  );
  if (record === undefined) return undefined;
  return dispatcherResultTypeOfDescriptors(
    ce,
    parts.member,
    record,
    parts.args
  );
}

//
// ── Properties (phase 4, rulings P18 / P2 / P6) ──────────────────────────────
//
// A protocol PROPERTY rides the `Field` operator: `person.name` resolves
// through the conformance registry when the ordinary field routes (a record
// body, a named-tuple body, a dictionary) have nothing to say. Selection is
// P1's — the most specific non-pending conformance whose implementation
// carries `__get__<name>`, inheritance included — and several applicable
// protocols are `protocol-property-ambiguous`.
//
// Assignment is REBINDING SUGAR (P2): `p.name = v` canonicalizes to
// `p = «__set__name»(p, v)`, so the immutable value model is preserved.
//

/** How `(receiver type, property name)` resolved against the registry. */
type PropertyResolution =
  | {
      status: 'found';
      record: ProtocolRecord;
      edge: ConformanceRecord;
      /** `readonly` or `readwrite` — the requirement's own kind. */
      kind: 'readonly' | 'readwrite';
      /** The property's declared type, as source text (with `Self`). */
      declared: string;
    }
  /** Several protocols answer the same property name for this receiver. */
  | { status: 'ambiguous'; through: string[] }
  /** The receiver's type cannot decide the question (P32's gate): stay
   * symbolic, exactly as a dispatched call does. */
  | { status: 'undecided' }
  /** No protocol declares this property, or none applies. */
  | { status: 'none' };

/** Every protocol declaring `name` as a PROPERTY requirement. `only`
 * restricts the search to one protocol — the qualified form `p.(P.name)`.
 *
 * Exported so a caller can ask the CHEAP half of the question — "could any
 * protocol claim this name at all?" — without paying for the full resolution
 * in {@link protocolPropertyStore}, which needs the evaluated right-hand side
 * in order to type-check it. `Assign` uses it to refuse a hopeless field target
 * before evaluating that right-hand side. */
export function protocolsWithProperty(
  ce: ProtocolReadView,
  name: string,
  only?: ProtocolRecord
): readonly ProtocolRecord[] {
  if (only === undefined)
    return visibleRecords(
      ce as ProtocolReadView & ScopeHost,
      indexedProtocolsWithProperty(ce._protocolRegistry, name),
      name
    );
  const m = only.members[name];
  return m !== undefined && m.kind !== 'function' ? [only] : [];
}

/**
 * The protocol that declares `name` as a FUNCTION requirement and has a
 * SETTLED conformance covering `receiver` — or `undefined` when none does.
 *
 * Exists for one diagnostic. A protocol's two member kinds are spelled
 * differently — a function member is called (`span(b)`), a property is read
 * with a dot (`b.area`) — so `b.span` is a spelling mistake, not a missing
 * field. Without this the field-access path reported `unknown-field span
 * (w, h)`, which is true of the LAYOUT and useless to the author: the name
 * they wrote does exist, on a protocol the value conforms to.
 *
 * Conformance is required, not merely a declaration of the name somewhere:
 * naming a protocol the receiver does NOT conform to would advertise
 * `span(b)`, a call that then fails to dispatch. Only a settled edge carries
 * an implementation, so a PENDING conformance answers `undefined` here and
 * keeps the layout message — which is accurate while nothing implements the
 * member, and is accompanied by its own pending diagnostic.
 *
 * ALL the owners are returned, not just one, because the advice differs when
 * there are several: a bare `span(b)` is what the caller should write when one
 * protocol answers, but with two it is itself an error — the dispatcher
 * reports `protocol-call-ambiguous` and asks for a qualified name. A message
 * naming only the first would recommend the very call that then fails.
 */
export function protocolFunctionMemberOwners(
  ce: IComputeEngine,
  receiver: Type,
  name: string
): string[] {
  return [
    ...new Set(
      protocolFunctionMemberOwnerRecords(ce, receiver, name).map((r) => r.name)
    ),
  ];
}

/** The records of {@link protocolFunctionMemberOwners}: two records of one
 * name are two owners. */
export function protocolFunctionMemberOwnerRecords(
  ce: IComputeEngine,
  receiver: Type,
  name: string
): ProtocolRecord[] {
  const records = protocolsWithMember(ce, name);
  if (records.length === 0) return [];
  if (!isDecidedReceiverType(receiver)) return [];
  // A function member's implementation is keyed on the bare member name; the
  // `__get__`/`__set__` prefixes are the PROPERTY mangling.
  return [
    ...new Set(
      bestCandidates(ce, records, name, receiver).map((c) => c.record)
    ),
  ];
}

/**
 * Resolve the property `name` on a receiver of type `receiver` (P18).
 *
 * The getter is what makes a candidate: an edge whose implementation carries
 * `__get__<name>`. A `readwrite` property's edge always carries the setter too
 * — validation demands both accessors — so the setter is read off the same
 * winning edge.
 */
function resolveProtocolProperty(
  ce: ProtocolReadView,
  receiver: Type,
  name: string,
  only?: ProtocolRecord
): PropertyResolution {
  const records = protocolsWithProperty(ce, name, only);
  if (records.length === 0) return { status: 'none' };
  if (!isDecidedReceiverType(receiver)) return { status: 'undecided' };

  const best = bestCandidates(ce, records, `${GET_PREFIX}${name}`, receiver);
  if (best.length === 0) return { status: 'none' };
  if (best.length > 1)
    return {
      status: 'ambiguous',
      through: [
        ...new Set(
          best.map(
            (c) => `${c.record.name}(${displayTypeText(c.edge.targetKey)})`
          )
        ),
      ],
    };

  const winner = best[0]!;
  const requirement = winner.record.members[name]!;
  if (requirement.kind === 'function') return { status: 'none' };
  return {
    status: 'found',
    record: winner.record,
    edge: winner.edge,
    kind: requirement.kind,
    declared: requirement.type,
  };
}

/**
 * Is the property `name`, on a receiver of type `receiver`, answered by an
 * accessor the ENGINE synthesized from a stored field rather than by one an
 * author wrote?
 *
 * Consulted only when a read has already declined, to tell "this conformance
 * has no implementation" from "this field-backed property had no slot to
 * load" — the two need opposite answers, an error and staying symbolic.
 */
function isFieldBackedProperty(
  ce: IComputeEngine,
  receiver: Type,
  name: string,
  only?: ProtocolRecord
): boolean {
  const resolved = resolveProtocolProperty(ce, receiver, name, only);
  if (resolved.status !== 'found') return false;
  const getter = resolved.edge.impl?.[`${GET_PREFIX}${name}`];
  return getter !== undefined && isFieldBacked(getter);
}

/** `protocol-property-ambiguous`, the shared error value. */
function ambiguousPropertyError(
  ce: IComputeEngine,
  name: string,
  receiver: Type,
  through: string[]
): Expression {
  return ce.error([
    'protocol-property-ambiguous',
    `the property \`${name}\` applies to a value of type \`${typeToString(receiver)}\` through ${through.map((w) => `\`${w}\``).join(' and ')}. Qualify it — \`x.(${through[0]?.split('(')[0] ?? 'Protocol'}.${name})\` — to narrow the one you meant.`,
  ]);
}

/**
 * The declared type of the protocol property `base.name`, or `undefined` when
 * no protocol answers for it (the caller's existing `unknown-field` path).
 *
 * `Self` is substituted by the RECEIVER's type (P12), so a property declared
 * `readonly clone: Self` types as the receiver.
 */
export function protocolPropertyType(
  ce: IComputeEngine,
  base: Expression,
  name: string,
  only?: ProtocolRecord
): Type | undefined {
  if (!base.isValid) return undefined;
  return protocolPropertyTypeOfReceiver(ce, base.type.type, name, only);
}

/** `protocolPropertyType` for a caller that holds only the receiver's TYPE
 * (a `'types'`-shape `type` handler). An `error`-typed receiver answers
 * `undefined`, as an invalid receiver expression does. */
export function protocolPropertyTypeOfReceiver(
  ce: ProtocolReadView,
  receiver: Type,
  name: string,
  only?: ProtocolRecord
): Type | undefined {
  if (receiver === 'error') return undefined;
  const records = protocolsWithProperty(ce, name, only);
  if (records.length === 0) return undefined;
  if (!isDecidedReceiverType(receiver)) return 'unknown';

  // The selection of `resolveProtocolProperty`, over the registered
  // conformances and the announced ones together: an announced conformance
  // can be more specific than a registered one, or make the read ambiguous.
  const key = `${GET_PREFIX}${name}`;
  const candidates = [
    ...bestCandidates(ce, records, key, receiver).map((c) => ({
      record: c.record,
      targetKey: c.edge.targetKey,
      target: c.target,
    })),
    ...announcedCandidates(ce, records, key, receiver),
  ];
  const best = candidates.filter(
    (c) =>
      !candidates.some(
        (d) => isSubtype(d.target, c.target) && !isSubtype(c.target, d.target)
      )
  );
  if (best.length === 0) return undefined;
  const { record, targetKey } = best[0];
  // A conformance that the program declares again is both registered and
  // announced: one candidate.
  if (best.some((c) => c.record !== record || c.targetKey !== targetKey))
    return 'error';
  const requirement = record.members[name]!;
  if (requirement.kind === 'function') return undefined;
  try {
    return parseType(
      requirement.type,
      storedTextResolver(
        selfSubstitutingResolver(
          ce._typeResolver,
          receiver,
          typeToString(receiver)
        ),
        recordNames(record)
      )
    );
  } catch {
    return 'error';
  }
}

/**
 * Read the protocol property `base.name` — the `evaluate` half of P18.
 *
 * `undefined` means "not a protocol property": the caller keeps its existing
 * behavior (`unknown-field`, or staying symbolic).
 */
export function evaluateProtocolProperty(
  ce: IComputeEngine,
  base: Expression,
  name: string,
  options: { numericApproximation?: boolean },
  only?: ProtocolRecord
): Expression | undefined {
  if (!base.isValid) return undefined;
  const receiver = base.type.type;
  const resolved = resolveProtocolProperty(ce, receiver, name, only);
  // The ONLY decline: no protocol claims this name for this receiver, so the
  // caller's remaining rungs own the verdict (`unknown-field` on an object).
  if (resolved.status === 'none') return undefined;
  // Not reachable for an object receiver — a nominal object type is a decided
  // type — but the "cannot decide" posture is to stay symbolic, never to
  // report a defect.
  if (resolved.status === 'undecided') return undefined; // stay symbolic
  if (resolved.status === 'ambiguous')
    return ambiguousPropertyError(ce, name, receiver, resolved.through);

  const getter = resolved.edge.impl?.[`${GET_PREFIX}${name}`];
  if (getter === undefined) return undefined;
  // A FIELD-BACKED property is a slot load, and only an actual object value
  // has slots. The receiver's static type is not enough to promise one: a
  // nominal object type is a DECIDED type, so a declared-but-unassigned
  // binding, or a call that stayed symbolic, reaches here typed `Person` while
  // its value is a symbol. Loading the slot directly — rather than through the
  // host callback, whose `undefined` the boxing layer would turn into
  // `Nothing` — lets both that case and a name the instance has no slot for
  // stay SYMBOLIC, which is what every other undecided receiver does. The load
  // records the per-object cache dependency, exactly as a `Field` read does.
  if (isFieldBacked(getter)) {
    if (!isObject(base)) return undefined;
    return base._field(getter._fieldBacked);
  }
  return invokeImplementation(
    ce,
    implementationAtReceiver(ce, resolved.edge, getter, receiver),
    [base],
    options
  );
}

//
// ── The `ProtocolProperty` operator (P6 / D16 amendment) ─────────────────────
//
// `person.(Nameable.name)` lowers to `ProtocolProperty("Nameable", "name",
// person)` — the qualified READ, restricted to the named protocol. A fourth
// operand makes it the qualified WRITE: `person.(Nameable.name) = v` lowers to
// `ProtocolProperty("Nameable", "name", person, v)`, the same store the
// unqualified `person.name = v` performs, restricted to the named protocol.
//

/** The parts of a `ProtocolProperty(P, name, base, value?)` application. */
function protocolPropertyOperandsOf(ops: ReadonlyArray<Expression>): {
  protocol: string;
  name: string;
  base: Expression;
  value?: Expression;
} | null {
  const protocol = isString(ops[0]) ? ops[0].string : sym(ops[0]);
  const name = isString(ops[1]) ? ops[1].string : sym(ops[1]);
  const base = ops[2];
  if (protocol === undefined || name === undefined || base === undefined)
    return null;
  return { protocol, name, base, value: ops[3] };
}

/** {@link protocolPropertyOperandsOf} over descriptors. */
function protocolPropertyOperandsOfDescriptors(
  ops: ReadonlyArray<OperandDescriptor>
): {
  protocol: string;
  name: string;
  base: OperandDescriptor;
  value?: OperandDescriptor;
} | null {
  const protocol = nameOfDescriptor(ops[0]);
  const name = nameOfDescriptor(ops[1]);
  const base = ops[2];
  if (protocol === undefined || name === undefined || base === undefined)
    return null;
  return { protocol, name, base, value: ops[3] };
}

/** `ProtocolProperty`'s `type` handler. Reads operand DESCRIPTORS: the
 * protocol and property names come from the operands' structural view, the
 * receiver contributes only its type, and the registry is reached through the
 * read-only engine view. */
export function protocolPropertyResultType(
  ce: ProtocolReadView,
  ops: ReadonlyArray<OperandDescriptor>
): Type | undefined {
  const parts = protocolPropertyOperandsOfDescriptors(ops);
  if (parts === null) return undefined;
  const record = qualifiedProtocolRecord(
    ce as ScopeHost & ProtocolReadView,
    parts.protocol,
    parts.name
  );
  if (record === undefined) return 'error';
  // A SET evaluates to the value ASSIGNED, not to whatever the `set` handler
  // returns (which is discarded) and not to the receiver — the same answer
  // `storeObjectField()` in `library/collections.ts` gives for a stored field.
  // So its type is the VALUE's own type, exactly as `Assign`'s type handler
  // reports the type of its right-hand side: `p.(P.value) = 1` types `integer`,
  // not the `number` the property is declared as. (The value still has to FIT
  // the property, but that check belongs to evaluation, and widening the static
  // type to the declared one would throw away what the operand actually is.)
  if (parts.value !== undefined) return parts.value.type;
  return (
    protocolPropertyTypeOfReceiver(ce, parts.base.type, parts.name, record) ??
    'error'
  );
}

/** `ProtocolProperty`'s `evaluate` handler: the qualified property READ
 * (`p.(P.name)`), or — with a fourth operand — the qualified property STORE
 * (`p.(P.name) = v`). */
export function evaluateProtocolPropertyOperator(
  ce: IComputeEngine,
  ops: ReadonlyArray<Expression>,
  options: { numericApproximation?: boolean }
): Expression | undefined {
  const parts = protocolPropertyOperandsOf(ops);
  if (parts === null) return undefined;
  const record = qualifiedProtocolRecord(ce, parts.protocol, parts.name);
  if (record === undefined)
    return ce.error([
      'protocol-unknown',
      `the protocol \`${keyName(parts.protocol)}\` is unknown`,
    ]);
  const requirement = record.members[parts.name];
  if (requirement === undefined)
    return qualifiedMemberError(ce, record, parts.name);
  if (requirement.kind === 'function')
    return ce.error(['unknown-field', parts.name], record.name);

  if (parts.value === undefined) {
    // An operand whose type cannot decide the question leaves the call
    // symbolic (P32), exactly as a qualified CALL does; only a settled
    // receiver with no implementation is the missing-implementation error.
    if (!parts.base.isValid) return undefined;
    if (!isDecidedReceiverType(parts.base.type.type)) return undefined;
    const read = evaluateProtocolProperty(
      ce,
      parts.base,
      parts.name,
      options,
      record
    );
    if (read !== undefined) return read;
    // The read declined. For a FIELD-BACKED property that means the receiver
    // never produced the slot to load — its static type is the object type
    // (decided, so resolution committed) while its VALUE is still a symbol, or
    // the instance carries no such slot. Nothing is wrong with the conformance
    // in either case, so the call stays SYMBOLIC, exactly as an undecided
    // receiver does above; reporting a missing implementation would be a
    // verdict on a conformance that is in fact complete.
    if (isFieldBackedProperty(ce, parts.base.type.type, parts.name, record))
      return undefined;
    return missingPropertyError(ce, parts.base, parts.name, record);
  }

  // The SET half — a property STORE, written through the protocol view.
  const base = parts.base;
  if (!base.isValid) return undefined;
  const receiver = base.type.type;
  // A receiver whose TYPE is `error` — a binding whose initializer failed —
  // has a real diagnostic of its own, and calling it "not an object type" would
  // report a second, wrong defect on top of it. Stay symbolic, the same posture
  // `fieldAssignmentVerdict` (`library/collections.ts`) takes for it.
  if (receiver === 'error') return undefined;
  const decided = isDecidedReceiverType(receiver);
  // Assigning to a property is a MODIFICATION, and only a mutable object can be
  // modified (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Assigning to a
  // property"). A value receiver is nonetheless reachable here — this operator
  // is applied directly by the box route, and the receiver is re-read at every
  // evaluation — so it is REFUSED rather than assumed away, with the refusal
  // `Assign` makes for the same target (`immutableValueAssignmentError()` in
  // `library/collections.ts`).
  //
  // Asked BEFORE `readonly`, so that the two spellings of the same write agree:
  // the unqualified `x.name = v` reports the target's type without ever
  // consulting a protocol, and a reader who reaches for the qualified form must
  // not be told the property is read-only when the real obstacle is that
  // nothing about `x` can be written.
  if (decided && !isObjectType(receiver))
    return immutableValueAssignmentError(ce, parts.name, receiver);
  // `readonly` is a property of the REQUIREMENT, not of the receiver, so it is
  // answered whatever the receiver's type turns out to be — including an
  // undecided one, which the dispatch below has to leave symbolic.
  if (requirement.kind === 'readonly')
    return readonlyPropertyError(ce, record.name, parts.name);
  if (!decided) return undefined;
  // A store needs an actual object to store INTO, and the receiver's static
  // type does not promise one: a nominal object type is a decided type, so a
  // declared-but-unassigned binding, or a call that stayed symbolic, arrives
  // here typed `Person` while its value is still a symbol. Invoking an authored
  // setter on that would run the handler against a symbol and then answer as if
  // the store had happened. Stay SYMBOLIC instead — exactly what the READ path
  // does for the same receiver (see {@link evaluateProtocolProperty}).
  if (!isObject(base)) return undefined;
  // Resolution is restricted to the protocol NAMED, exactly as the qualified
  // read is: `p.(Nameable.name) = v` means "write the `Nameable` view of `p`",
  // and a receiver that does not conform to `Nameable` is a missing
  // implementation of THAT protocol, never a silent redirection to some other
  // protocol that happens to declare a property of the same name.
  //
  // It did once fall back across every protocol declaring the property (ruling
  // P41, 2026-08-12). That existed for the retired rebinding sugar, which
  // resolved a winner off the receiver's type at CANONICALIZATION and baked its
  // name into this node, while the receiver was re-read at every evaluation: a
  // canonical `Assign` re-run after its root was rebound to a type conforming
  // through a different protocol would otherwise have kept targeting the stale
  // one. Nothing bakes a protocol name any more — the unqualified `p.name = v`
  // keeps its `Field` target and resolves from the receiver at every
  // evaluation (`protocolPropertyStore`) — so the only remaining source of a
  // name here is an author who wrote one, and honouring it is the whole point
  // of writing it. Ruling: 2026-08-16, with the sugar's retirement.
  const best = bestCandidates(
    ce,
    [record],
    `${SET_PREFIX}${parts.name}`,
    receiver
  );
  if (best.length === 0)
    return missingPropertyError(ce, base, parts.name, record);
  if (best.length > 1)
    return ambiguousPropertyError(
      ce,
      parts.name,
      receiver,
      best.map((c) => `${c.record.name}(${displayTypeText(c.edge.targetKey)})`)
    );
  // The value the setter is handed must fit the PROPERTY's declared type at
  // `Self` = the receiver: the handler is written against that type (and a host
  // setter is trusted with whatever it is given), so an out-of-contract write is
  // refused here rather than passed on.
  const winner = best[0]!;
  const declared = winner.record.members[parts.name];
  const refused =
    declared === undefined || declared.kind === 'function'
      ? null
      : propertyValueError(
          ce,
          receiver,
          declared.type,
          parts.value,
          winner.record
        );
  if (refused !== null) return refused;

  const result = invokeImplementation(
    ce,
    implementationAtReceiver(ce, winner.edge, winner.impl, receiver),
    [base, parts.value],
    options
  );

  // The handler's result is DISCARDED: a store evaluates to the value assigned,
  // exactly as `storeObjectField()` (`library/collections.ts`) answers for a
  // stored field, and `protocolPropertyResultType` types this application that
  // way. Two results are not discarded: a FAILED handler still has something to
  // say, and an implementation that DECLINED (`undefined` — an expression
  // implementation that could not be applied) never performed the store, so
  // this application stays symbolic rather than claiming a write happened.
  if (result === undefined) return undefined;
  if (!result.isValid) return result;
  return parts.value;
}

/**
 * `immutable-value-assignment` — a property store into something that cannot
 * hold one.
 *
 * The message names both ways out that Appendix B names, because the fix
 * depends on what the author meant: a record is a value (build an updated
 * copy), and an object is the shape that supports stores (declare the type as
 * one). `immutableTargetError()` in `library/collections.ts` phrases the same
 * refusal for the `Assign` route and delegates to this builder, so the two
 * routes cannot drift; the builder lives HERE because that module already
 * imports this one and the reverse import would close a dependency cycle.
 */
export function immutableValueAssignmentError(
  ce: IComputeEngine,
  name: string,
  t: Type
): Expression {
  return ce.error([
    'immutable-value-assignment',
    `\`${typeToString(t)}\` is not an object type, and only an object's fields can be assigned. Build an updated copy with the new \`${name}\`, or declare the type as \`object{…}\``,
  ]);
}

/**
 * The value of a property WRITE, checked against the property's declared type
 * at `Self` = the receiver (P12): the ordinary `incompatible-type` error value
 * when it is refused, `null` when it fits — or when nothing decides the
 * question (an invalid or still-symbolic value, a requirement that does not
 * parse at this receiver), the same posture the argument check takes.
 */
function propertyValueError(
  ce: IComputeEngine,
  receiver: Type,
  declared: string,
  value: Expression,
  /** The protocol that declares the property: its text names the records
   * that its program resolved (`storedTextResolver`). */
  record: ProtocolRecord
): Expression | null {
  if (!value.isValid || !isDecidedReceiverType(value.type.type)) return null;
  let expected: Type;
  try {
    expected = parseType(
      declared,
      storedTextResolver(
        selfSubstitutingResolver(
          ce._typeResolver,
          receiver,
          typeToString(receiver)
        ),
        recordNames(record)
      )
    );
  } catch {
    return null;
  }
  const checked = checkType(ce, value, expected);
  return checked.isValid ? null : checked;
}

/** No conformance of `record` carries an implementation of the property for
 * this receiver — the property analog of a missed dispatch. */
function missingPropertyError(
  ce: IComputeEngine,
  base: Expression,
  name: string,
  record: ProtocolRecord
): Expression {
  return ce.error([
    'protocol-implementation-missing',
    `no implementation of the \`${record.name}.${name}\` property applies to a value of type \`${typeToString(base.type.type)}\``,
  ]);
}

//
// ── Property STORE ───────────────────────────────────────────────────────────
//

/**
 * Perform `p.name = v` through a protocol's `set` accessor, from `Assign`'s
 * EVALUATE handler — the route where a real receiver is in hand.
 *
 * Only an OBJECT receiver is served. Assignment to a property is a
 * modification, and a modification is meaningful on nothing but a mutable
 * object (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Assigning to a
 * property"); the conformance registry cannot even hold a `readwrite` property
 * on a value type, since registration refuses one (`protocol-requires-object`).
 * A non-object receiver therefore DECLINES here rather than refusing, and the
 * caller's last rung — `fieldStoreRefusal()` in `library/collections.ts` —
 * makes the `immutable-value-assignment` refusal, so that the answer is the
 * same whether the target's type was settled at canonicalization or only at
 * evaluation.
 *
 * `rhs` is the ALREADY EVALUATED right-hand side: the setter receives the
 * evaluated value, exactly as a stored field does (Appendix B, "A store writes
 * the evaluated value").
 *
 * The handler's own result is DISCARDED. It used to rebind the receiver, and
 * that is what retired: the assignment stores, and its value is the value
 * assigned — the same answer `storeObjectField()` gives for a stored field.
 *
 * `undefined` means "no protocol property answers here"; every other outcome
 * is the expression the assignment evaluates to.
 */
/** `protocol-property-readonly-set` — the shared wording for a write to a
 * property the protocol declares `readonly`. One builder, so the three routes
 * that can reach the refusal (the qualified operator, the store, and the
 * value-independent pre-check `Assign` runs) cannot phrase it differently. */
function readonlyPropertyError(
  ce: IComputeEngine,
  protocol: string,
  name: string
): Expression {
  return ce.error([
    'protocol-property-readonly-set',
    `the property \`${protocol}.${name}\` is \`readonly\`; it cannot be assigned`,
  ]);
}

/**
 * The refusal a QUALIFIED property write earns from the NAME alone: the
 * protocol does not exist, or it declares no property by that name.
 *
 * Asked by `Assign` before it evaluates the right-hand side, for the same
 * reason as {@link protocolPropertyWriteRefusal} — neither verdict can change
 * once the value is known, so neither may cost the value its effects. The two
 * checks mirror the ones the `ProtocolProperty` operator makes first.
 */
export function protocolNamedPropertyRefusal(
  ce: IComputeEngine,
  protocol: string,
  name: string
): Expression | undefined {
  const record = qualifiedProtocolRecord(ce, protocol, name);
  if (record === undefined)
    return ce.error([
      'protocol-unknown',
      `the protocol \`${keyName(protocol)}\` is unknown`,
    ]);
  const requirement = record.members[name];
  if (requirement === undefined) return qualifiedMemberError(ce, record, name);
  if (requirement.kind === 'function')
    return ce.error(['unknown-field', name], record.name);
  return undefined;
}

/**
 * The refusal a property write earns from the RECEIVER and the requirement
 * alone, before any value is in hand.
 *
 * Asked by `Assign` BEFORE it evaluates the right-hand side, on both spellings
 * of the write: a refusal that does not depend on the value must not fire the
 * value's effects, so `b.name = bump()` on a `readonly` property reports the
 * refusal and never calls `bump()`.
 *
 * Two refusals qualify. A receiver whose type is DECIDED and is not an object
 * cannot be written at all, whichever property is named. And a `readonly`
 * property is read-only whatever value is offered — `only` restricts that
 * question to one protocol, which is what the qualified spelling
 * `p.(P.name) = v` means. AMBIGUITY is deliberately NOT reported here: it is
 * value-independent too, but it is the unqualified route's error and reporting
 * it before the store route has had its turn would pre-empt an object whose own
 * layout owns the name (a slot store never consults a protocol at all).
 *
 * `undefined` means "nothing refuses it here", which includes every case that
 * is not this check's to answer: a receiver that is not an object VALUE yet
 * (its type may still promise one — the write stays symbolic), a name no
 * protocol declares, an ambiguous one.
 */
export function protocolPropertyWriteRefusal(
  ce: IComputeEngine,
  receiver: Expression,
  name: string,
  only?: ProtocolRecord
): Expression | undefined {
  if (!receiver.isValid) return undefined;
  const t = receiver.type.type;
  // A receiver whose type is `error` has a real diagnostic of its own; calling
  // it "not an object type" would bury it under a second, wrong one.
  if (t !== 'error' && isDecidedReceiverType(t) && !isObjectType(t))
    return immutableValueAssignmentError(ce, name, t);
  if (!isObject(receiver)) return undefined;
  const resolved = resolveProtocolProperty(ce, t, name, only);
  if (resolved.status !== 'found') return undefined;
  if (resolved.kind === 'readonly')
    return readonlyPropertyError(ce, resolved.record.name, name);
  return undefined;
}

export function protocolPropertyStore(
  ce: IComputeEngine,
  receiver: Expression,
  name: string,
  rhs: Expression,
  options: { numericApproximation?: boolean }
): Expression | undefined {
  if (!receiver.isValid || !isObject(receiver)) return undefined;
  const type = receiver.type.type;
  const resolved = resolveProtocolProperty(ce, type, name);
  if (resolved.status === 'none') return undefined;
  if (resolved.status === 'undecided') return undefined;
  if (resolved.status === 'ambiguous')
    return ambiguousPropertyError(ce, name, type, resolved.through);
  if (resolved.kind === 'readonly')
    return readonlyPropertyError(ce, resolved.record.name, name);

  // The value the setter is handed must fit the PROPERTY's declared type at
  // `Self` = the receiver: the handler is written against that type (and a host
  // setter is trusted with whatever it is given), so an out-of-contract write is
  // refused before the handler runs.
  const refused = propertyValueError(
    ce,
    type,
    resolved.declared,
    rhs,
    resolved.record
  );
  if (refused !== null) return refused;

  // Past this point a protocol DOES claim the name, so declining would send the
  // caller's last rung (`fieldStoreRefusal`) to report `unknown-field` — which
  // would be false: the object has the property, its implementation is what
  // could not be applied. That is a missed dispatch, and it gets the property
  // analog of one. Only `status === 'none'` above declines, and only that case
  // is genuinely "this object has no such name".
  const setter = resolved.edge.impl?.[`${SET_PREFIX}${name}`];
  if (setter === undefined)
    return missingPropertyError(ce, receiver, name, resolved.record);
  const result = invokeImplementation(
    ce,
    implementationAtReceiver(ce, resolved.edge, setter, type),
    [receiver, rhs],
    options
  );
  // A handler that FAILED still has something to say; one that DECLINED
  // (`undefined` — an expression implementation that could not be applied)
  // performed no store.
  if (result === undefined)
    return missingPropertyError(ce, receiver, name, resolved.record);
  if (!result.isValid) return result;
  return rhs;
}

//
// ── Compilation planning ─────────────────────────────────────────────────────
//
// Read-only views over the registry for `compilation/protocol-dispatch.ts`
// (the JS dispatch planner). They reuse the SAME selection machinery the
// interpreter runs (`bestCandidates`, `edgeTargetAt`), so the compiled tier
// cannot drift from `dispatchMember` on what applies. Everything here is a
// SNAPSHOT of the registry at compile time: a later conformance is a `config`
// state event, and compiled artifacts bake the candidate set they saw (the
// sum-representation posture).
//

/** The property name of a mangled accessor key, or `null` for a function
 * member key. */
function propertyNameOfKey(implKey: string): string | null {
  if (implKey.startsWith(GET_PREFIX)) return implKey.slice(GET_PREFIX.length);
  if (implKey.startsWith(SET_PREFIX)) return implKey.slice(SET_PREFIX.length);
  return null;
}

/** One conformance edge as the compilation planner sees it. */
export type DispatchCandidate = {
  record: ProtocolRecord;
  edge: ConformanceRecord;
  /** Index of the edge in `record.conformances` — stable within a compile,
   * used to mint a deterministic helper name. */
  edgeIndex: number;
  /** The edge's own target. OPEN for a conditional edge — specificity and
   * guard planning must use `widest` or an instantiation, never this. */
  target: Type;
  /** The widest GROUND type the edge can stand for
   * ({@link edgeComparisonTarget}). */
  widest: Type;
  conditional: boolean;
  host: boolean;
};

/**
 * Every non-pending conformance edge carrying an implementation of `implKey`
 * (a function member name, or a mangled `__get__x`/`__set__x` accessor key),
 * across every protocol declaring the member — or only `only`, the qualified
 * form. Returns `null` when NO protocol declares such a member (or `only` is
 * unknown / declares it with the wrong kind): "not a protocol call at all",
 * as opposed to `[]`, "a protocol call with nothing to dispatch to".
 */
export function protocolDispatchCandidates(
  ce: IComputeEngine,
  implKey: string,
  only?: string
): DispatchCandidate[] | null {
  const propertyName = propertyNameOfKey(implKey);
  const memberName = propertyName ?? implKey;
  let records: readonly ProtocolRecord[];
  if (only !== undefined) {
    const record = lookupRecord(ce._protocolRegistry, only, ce);
    const m = record?.members[memberName];
    if (m === undefined) return null;
    if (propertyName === null ? m.kind !== 'function' : m.kind === 'function')
      return null;
    records = [record!];
  } else {
    records =
      propertyName === null
        ? protocolsWithMember(ce, memberName)
        : protocolsWithProperty(ce, memberName);
    if (records.length === 0) return null;
  }

  const out: DispatchCandidate[] = [];
  for (const record of records) {
    edgesOf(ce, record).forEach((edge, edgeIndex) => {
      if (edge.pending) return;
      const impl = edge.impl?.[implKey];
      if (impl === undefined) return;
      out.push({
        record,
        edge,
        edgeIndex,
        target: edge.target,
        widest: edgeComparisonTarget(edge),
        conditional: edge.where !== undefined,
        host: !isExpressionImplementation(impl),
      });
    });
  }
  return out;
}

/**
 * The function literals that implement the function member `name` on every
 * conformance edge (`protocolDispatchCandidates()`), for a call of its
 * dispatcher: the bodies that the call can run. A host implementation has
 * no literal and is left out: it reads no symbol of the engine by name.
 */
export function memberImplementationLiterals(
  ce: IComputeEngine,
  name: string
): Expression[] {
  const literals: Expression[] = [];
  for (const candidate of protocolDispatchCandidates(ce, name) ?? []) {
    const impl = candidate.edge.impl?.[name];
    if (
      impl !== undefined &&
      isExpressionImplementation(impl) &&
      isFunction(impl, 'Function')
    )
      literals.push(impl);
  }
  return literals;
}

/**
 * The stored implementation of `implKey` on `edge`, rebuilt as a RAW function
 * literal whose type annotations are GROUND — every `Self`-bearing annotation
 * re-parsed at `Self = edge.target` (P12's substitution, via the same
 * {@link selfSubstitutingResolver} the P17 validation uses) and re-serialized.
 *
 * The interpreter does not enforce these annotations either: `apply()` runs the
 * stored literal after `dispatchMember` has checked the arguments at
 * `Self = runtime type`. Substituting the edge's target — a SUPERTYPE of every
 * runtime receiver the edge admits — is therefore sound for the compiled body:
 * it admits everything the interpreter admits.
 *
 * The pass below is a SECOND grounding: `declareConformance` already grounds
 * the block it stores ({@link groundedImplementationBlock}), so for a ground
 * edge this normally finds nothing left to substitute. It is kept because it is
 * the one that FAILS CLOSED — an annotation that does not re-parse makes the
 * whole literal `null`, so the compiler declines instead of emitting a body
 * whose contract it could not read, whereas the registration-time rewrite
 * deliberately leaves such a text verbatim for P17 to report.
 *
 * Returns `null` for a host callback, a conditional edge (the v1 compiler
 * declines those before asking), or an annotation that fails to re-parse.
 */
export function implementationLiteralAt(
  ce: IComputeEngine,
  edge: ConformanceRecord,
  implKey: string
): Expression | null {
  const impl = edge.impl?.[implKey];
  if (impl === undefined) return null;
  if (!isExpressionImplementation(impl)) return null;
  if (edge.where !== undefined) return null;
  if (!isFunction(impl, 'Function')) return null;

  const resolver = selfSubstitutingResolver(
    ce._typeResolver,
    edge.target,
    edge.targetKey
  );
  // GROUPING is preserved: a fully parenthesized annotation says "this value IS
  // a function", and `typeToString` emits the ungrouped spelling, which
  // `bodySlotSignature` would re-read as the literal's OWN contract. Same rule
  // as {@link groundTypeText}.
  const ground = (text: string): string | null => {
    try {
      const s = typeToString(parseType(text, resolver));
      return isGroupedTypeText(text) ? `(${s})` : s;
    } catch {
      return null;
    }
  };

  const params: Expression[] = [];
  for (const operand of impl.ops.slice(1)) {
    // A parameter with a default value is grounded inside its `Optional`,
    // which keeps its default operand.
    const optional = isFunction(operand, 'Optional') ? operand : undefined;
    const param = optional?.ops[0] ?? operand;
    if (!isFunction(param, 'Typed')) {
      params.push(operand);
      continue;
    }
    const text = typeTextOf(param.ops[1]);
    if (text === undefined) {
      params.push(operand);
      continue;
    }
    const g = ground(text);
    if (g === null) return null;
    const grounded = ce._fn('Typed', [param.ops[0], ce.string(g)], {
      canonical: false,
    });
    params.push(
      optional === undefined
        ? grounded
        : ce._fn('Optional', [grounded, ...optional.ops.slice(1)], {
            canonical: false,
          })
    );
  }

  // The body-slot return ascription (`["Typed", body, text]`) may be a plain
  // return type or the literal's full marker signature — both re-parse and
  // re-serialize the same way.
  let body = impl.ops[0];
  if (isFunction(body, 'Typed')) {
    const text = typeTextOf(body.ops[1]);
    if (text !== undefined) {
      const g = ground(text);
      if (g === null) return null;
      body = ce._fn('Typed', [body.ops[0], ce.string(g)], {
        canonical: false,
      });
    }
  }

  return ce._fn('Function', [body, ...params], { canonical: false });
}

/**
 * The requirement of the function member `member` of `record` at `Self =
 * self`, the edge's target: the types that {@link dispatchMember} checks the
 * arguments of a call against once it has selected an edge. For the
 * compiler, which dispatches a call at compile time (CE-1652). `null` when
 * `member` is not a function member of `record`.
 */
export function protocolRequirementAt(
  ce: ProtocolReadView,
  record: ProtocolRecord,
  member: string,
  self: Type
): FunctionSignature | null {
  return requirementAt(ce, record, member, self);
}

/**
 * The arguments that {@link dispatchMember} passes to the implementation of
 * `record.member` for the operands `ops` of a call: the written ones, and,
 * at each parameter that the call leaves out or that a `ProtocolDefault`
 * placeholder stands for, the default of the requirement, boxed in the
 * scope that declares the protocol and evaluated, as the interpreter fills
 * it; `defaults` holds, at each such parameter, the boxed default before
 * its evaluation (a symbol default is the symbol). For the compiler
 * (CE-1652). A string, the reason, where the interpreter gives an error: a
 * number of arguments that the requirement does not admit, or a
 * placeholder at a parameter with no default.
 */
export function protocolCallArguments(
  ce: IComputeEngine,
  record: ProtocolRecord,
  member: string,
  ops: ReadonlyArray<Expression>
): { args: Expression[]; defaults: (Expression | undefined)[] } | string {
  ops = withoutTrailingDefaults(ops);
  const shape = requirementShape(ce, record, member);
  if (shape === null) return `${member} is not a function of ${record.name}`;
  const { min, max } = requirementArity(shape);
  if (ops.length < min || ops.length > max)
    return `${record.name}.${member} called with ${ops.length} arguments`;
  if (ops.length === max && !ops.some(isProtocolDefault))
    return { args: [...ops], defaults: [] };
  const defaults = requirementDefaults(ce, record, member, shape);
  const filled: Expression[] = [];
  const boxed: (Expression | undefined)[] = [];
  for (let i = 0; i < max; i++) {
    const op = ops[i];
    if (op !== undefined && !isProtocolDefault(op)) {
      filled.push(op);
      boxed.push(undefined);
      continue;
    }
    const d = i < min ? undefined : defaults[i - min];
    if (d === undefined)
      return `no value for the parameter ${i + 1} of ${record.name}.${member}`;
    filled.push(d.evaluate());
    boxed.push(d);
  }
  return { args: filled, defaults: boxed };
}
