import type {
  DeclarationOrigin,
  EffectSet,
  FunctionSignature,
  Type,
} from '../common/type/types.js';
import { isSubtype } from '../common/type/subtype.js';
import {
  beforeDefinitionWrite,
  registerDefinitionSideTable,
} from './boxed-expression/definition-restore-point.js';

/**
 * CLAUSE IDENTITY — when two clauses of a multi-clause function are the SAME
 * clause, so that defining the second one REPLACES the first instead of adding
 * an arm to the dispatch
 * (`docs/TYPE-SYSTEM.md`).
 *
 * Extracted into this module because two tiers need the answer and they live on
 * opposite sides of the engine boundary: `multi-clause.ts` applies it when it
 * installs a clause, and the Epsil static checker (`src/epsil/
 * static-diagnostics.ts`) applies it to report a duplicated clause BEFORE the
 * program runs (the redefinition discipline's static tier —
 * `docs/TYPE-SYSTEM.md`). The checker may only
 * import engine-free leaves at runtime, since the engine itself is injected
 * there, so the shared test cannot live in `multi-clause.ts`.
 *
 * This module is therefore a LEAF: it imports the type layer and
 * `boxed-expression/definition-restore-point.ts`, whose own imports are
 * types and two modules with no imports.
 */

/**
 * Definition records whose canonicalization-time clause install was SKIPPED.
 *
 * Skipping one clause of a name obliges the canonical route to skip every
 * later clause of that name too, or its picture of the definition diverges
 * from what the program will actually build. Concretely: a generic first
 * clause is skipped (see `isGenericTarget`, `multi-clause.ts`); if a plain
 * second clause were then installed, canonicalization would believe the target
 * is that plain clause, while the run rejects the second clause under rule G2
 * and keeps the generic one — and every later call would be checked against a
 * signature the program never has. Skipping both leaves the target at the top
 * `function` type, which checks nothing and so cannot be wrong.
 *
 * The Epsil static checker reads the same marker for a related reason: a clause
 * the canonical route refused to install (`x := 5` then `x(n) = …`) is not this
 * program's first definition of anything, so a SECOND clause at the same
 * parameter list must not be reported as a redefinition of it — the run reports
 * both clauses under the real cause instead.
 *
 * Weakly keyed on the definition RECORD, which is mutated in place across
 * installs and dies with its scope. Typed on `object` rather than on
 * `BoxedDefinition` to keep this module free of expression types; the engine
 * re-exports both functions from `multi-clause.ts`.
 */
const CANON_INSTALL_SKIPPED = new WeakSet<object>();
registerDefinitionSideTable(CANON_INSTALL_SKIPPED);

export function noteCanonInstallSkipped(def: object | undefined): void {
  if (def === undefined) return;
  beforeDefinitionWrite(def);
  CANON_INSTALL_SKIPPED.add(def);
}

/** Remove the mark of `noteCanonInstallSkipped()`, before every clause of the
 * name is canonicalized again (`callersBetweenClauses()`,
 * `library/control-structures.ts`). */
export function clearCanonInstallSkipped(def: object | undefined): void {
  if (def === undefined || !CANON_INSTALL_SKIPPED.has(def)) return;
  beforeDefinitionWrite(def);
  CANON_INSTALL_SKIPPED.delete(def);
}

export function canonInstallSkipped(def: object | undefined): boolean {
  return def !== undefined && CANON_INSTALL_SKIPPED.has(def);
}

/**
 * The names whose canonicalization-time clause install was skipped while the
 * name had no definition, by the scope that the install would have gone in.
 * Boxing declares no name, so a generic
 * first clause (`function f<T>(x: T) { … }`) that the canonical route skips
 * leaves no definition to mark (`noteCanonInstallSkipped()`): the skip is
 * recorded under the name, so that a later clause of the name skips its
 * install too. Weakly keyed on the scope, which dies with its record.
 */
const CANON_INSTALL_SKIPPED_NAMES = new WeakMap<object, Set<string>>();

export function noteCanonInstallSkippedName(scope: object, name: string): void {
  let names = CANON_INSTALL_SKIPPED_NAMES.get(scope);
  if (names === undefined)
    CANON_INSTALL_SKIPPED_NAMES.set(scope, (names = new Set()));
  names.add(name);
}

/**
 * The generic clause literal that a skip by name (`noteCanonInstallSkippedName()`)
 * left uninstalled, by the scope and the name, with the Epsil batch
 * (`_epsilBatchId`) of the program that holds it. The run installs it when
 * its `function` statement runs; until then the name has no definition, and
 * the effects of a call of the name are read from this literal
 * (`Walker.applyNamed()`, `effects-inference.ts`), not taken as unknown.
 *
 * An entry is read only in the batch that recorded it: a program that does
 * not define the name reads no clause of another program. In one batch the
 * first clause of a name is kept: the run installs it and refuses a later
 * generic clause (rule G2). A program with no batch (a host that boxes a
 * program) records nothing, and a call of the name keeps the effects of an
 * unresolved head. Weakly keyed on the scope.
 */
const SKIPPED_GENERIC_CLAUSES = new WeakMap<
  object,
  Map<string, { literal: object; batch: number }>
>();

export function noteSkippedGenericClause(
  scope: object,
  name: string,
  literal: object,
  batch: number | undefined
): void {
  if (batch === undefined) return;
  let clauses = SKIPPED_GENERIC_CLAUSES.get(scope);
  if (clauses === undefined)
    SKIPPED_GENERIC_CLAUSES.set(scope, (clauses = new Map()));
  if (clauses.get(name)?.batch === batch) return;
  clauses.set(name, { literal, batch });
}

/** The literal that `noteSkippedGenericClause()` recorded for `name` in the
 * batch `batch`, in the nearest scope of the chain of `scope` that has an
 * entry for the name. */
export function skippedGenericClause(
  scope: object,
  name: string,
  batch: number | undefined
): object | undefined {
  if (batch === undefined) return undefined;
  for (
    let s: object | null | undefined = scope;
    s;
    s = (s as { parent?: object | null }).parent
  ) {
    const entry = SKIPPED_GENERIC_CLAUSES.get(s)?.get(name);
    if (entry !== undefined)
      return entry.batch === batch ? entry.literal : undefined;
  }
  return undefined;
}

/** True when `noteCanonInstallSkippedName()` recorded `name` in `scope` or
 * in a scope up its chain (`parent`). */
export function canonInstallSkippedName(scope: object, name: string): boolean {
  for (
    let s: object | null | undefined = scope;
    s;
    s = (s as { parent?: object | null }).parent
  )
    if (CANON_INSTALL_SKIPPED_NAMES.get(s)?.has(name) === true) return true;
  return false;
}

/**
 * Each canonical `function` statement whose clause was installed, with how
 * to read its body a second time.
 *
 * `DefineFunction` reads the body of a function that has no declared
 * signature before it installs the clause, so a call of the function in that
 * body is typed `unknown`: `let y = f(t - 1)` then `y + 1` under `-> nothing`
 * holds no error in the canonical statement. A call of a function that a
 * later statement defines has no result type either, also in the body of a
 * function with a declared signature. The Epsil static checker reads the
 * body of a recorded statement a second time, after every statement of the
 * program is installed, when each call has the type that the installed
 * clauses give it, and only when the body calls the function itself
 * (`selfCallUntyped`) or a function that a later statement defines.
 *
 * A statement is recorded only when its clause was installed: a clause that
 * the canonical route skipped or refused leaves the name without a signature
 * to type the call against. Weakly keyed on the canonical statement.
 */
export interface BodyReadBeforeInstall {
  /** `true` when a call of the function itself was typed `unknown`: the
   * function has no declared signature. */
  readonly selfCallUntyped: boolean;
  /** Boxes the literal of the statement again, with the parameter types of
   * the declared signature ascribed, as the first read did, in the scope
   * where the literal was defined. It gives `undefined` when the declared
   * signature ascribes no parameter type. Absent when the function has no
   * declared signature. In both cases the literal is boxed as written. */
  readonly readAgain?: () => object | undefined;
}

const BODY_READ_BEFORE_INSTALL = new WeakMap<object, BodyReadBeforeInstall>();

export function noteBodyReadBeforeInstall(
  statement: object,
  read: BodyReadBeforeInstall
): void {
  BODY_READ_BEFORE_INSTALL.set(statement, read);
}

export function bodyReadBeforeInstall(
  statement: object | undefined
): BodyReadBeforeInstall | undefined {
  return statement === undefined
    ? undefined
    : BODY_READ_BEFORE_INSTALL.get(statement);
}

/**
 * The error value of each canonical `function` statement whose clause the
 * canonical route refused because the body breaks the effects that the
 * definition allows: an effect contract that the author wrote
 * (`incompatible-type`), or a write outside the function with no `scope`
 * effect declared (`scope-not-declared`). The evaluate route refuses the same
 * clause and returns the same error value, but the Epsil static checker runs
 * no statement, so it reads the refusal here. A `function` statement of a
 * block or of a function body installs no clause: it is recorded here when
 * its literal states effects that its body breaks, which the evaluate route
 * refuses too. A clause whose install the canonical route skips (a generic
 * clause, or a clause after a refused one) is recorded by the static checker
 * (`installClauseForCheck()`, `library/core.ts`). Weakly keyed on the canonical
 * statement.
 *
 * The contract that the body breaks is recorded with the error when the
 * refusal is an effect contract (not `incompatible-clause-effects`): the
 * effects that the definition declares, or `scopeDefault` for a definition
 * with no effect specifier, which refuses a write outside the function. The
 * Epsil static check reads it to tell whether the refusal remains when it
 * leaves out the writes to a constant (`effectContractRefusalContract()`).
 */
export type EffectContract = {
  declared: EffectSet | undefined;
  scopeDefault: boolean;
};

const EFFECT_CONTRACT_REFUSAL = new WeakMap<
  object,
  { error: object; contract: EffectContract | undefined }
>();

export function noteEffectContractRefusal(
  statement: object,
  error: object,
  contract?: EffectContract
): void {
  EFFECT_CONTRACT_REFUSAL.set(statement, { error, contract });
}

export function effectContractRefusal(
  statement: object | undefined
): object | undefined {
  return statement === undefined
    ? undefined
    : EFFECT_CONTRACT_REFUSAL.get(statement)?.error;
}

export function effectContractRefusalContract(
  statement: object | undefined
): EffectContract | undefined {
  return statement === undefined
    ? undefined
    : EFFECT_CONTRACT_REFUSAL.get(statement)?.contract;
}

/**
 * The message of the `incompatible-clause-effects` error of a clause of `name`
 * whose own body has more effects than the clauses of `name` allow. The same
 * code is also given to a clause whose effect specifier is not that of the
 * other clauses; the Epsil run compares the message to tell them apart.
 */
export function clauseEffectsExceededMessage(name: string): string {
  return `The clause's body has effects exceeding the established effects of \`${name}\``;
}

/**
 * CLAUSE PROVENANCE — the two side-channels that describe a LONE clause, which
 * `multi-clause.ts` §4.2 keeps in the plain single-function representation
 * rather than in clause storage, so neither has anywhere else to live:
 * which statement defined it ({@link singleClauseOrigin}) and which declaration
 * governs it ({@link singleClauseDeclared}).
 *
 * They live here, beside {@link CANON_INSTALL_SKIPPED}, because all three are
 * keyed on the same object and share one lifetime rule — see
 * {@link clearClauseProvenance}, which the assignment path in
 * `engine-declarations.ts` calls when an `Assign` replaces the whole
 * definition (design rule D6).
 */
const SINGLE_CLAUSE_ORIGIN = new WeakMap<object, DeclarationOrigin>();
const SINGLE_CLAUSE_DECLARED = new WeakMap<object, FunctionSignature>();
registerDefinitionSideTable(SINGLE_CLAUSE_ORIGIN);
registerDefinitionSideTable(SINGLE_CLAUSE_DECLARED);

export function noteSingleClauseOrigin(
  def: object | undefined,
  origin: DeclarationOrigin | undefined
): void {
  if (def === undefined) return;
  beforeDefinitionWrite(def);
  if (origin === undefined) SINGLE_CLAUSE_ORIGIN.delete(def);
  else SINGLE_CLAUSE_ORIGIN.set(def, origin);
}

export function singleClauseOrigin(
  def: object | undefined
): DeclarationOrigin | undefined {
  return def === undefined ? undefined : SINGLE_CLAUSE_ORIGIN.get(def);
}

export function noteSingleClauseDeclared(
  def: object | undefined,
  declared: FunctionSignature | undefined
): void {
  if (def === undefined) return;
  beforeDefinitionWrite(def);
  if (declared === undefined) SINGLE_CLAUSE_DECLARED.delete(def);
  else SINGLE_CLAUSE_DECLARED.set(def, declared);
}

export function singleClauseDeclared(
  def: object | undefined
): FunctionSignature | undefined {
  return def === undefined ? undefined : SINGLE_CLAUSE_DECLARED.get(def);
}

/**
 * Drop everything this module remembers about a definition record, because the
 * definition it described has been REPLACED.
 *
 * Called from the assignment path in `engine-declarations.ts` when an
 * `Assign` replaces a binding's definition wholesale. The clause LIST needs no
 * such call — it hangs off the inner operator object and dies when
 * `updateDef()` (`boxed-expression/utils.ts`) swaps that half, which is what
 * makes `Assign`'s full-replace semantics (design rule D6) fall out for free.
 * These three hang off the OUTER record instead, which `updateDef()` mutates in
 * place and therefore survives, so without this they describe a definition that
 * no longer exists. Hooking the clearing into `updateDef()` itself — the
 * tidier-looking choke point — was rejected: `DefineFunction`'s recursion-knot
 * machinery retypes the target through that path while a clause is being
 * installed, so clearing there wiped the stamp mid-definition and let a
 * genuine duplicate clause through. Only ASSIGNMENT means full replacement.
 *
 * The bug that motivated it: `g(n) = 1` then `g = x ↦ 2` then `g(n) = 3` left
 * the first statement's origin stamp on the record, so the third statement was
 * read as REDEFINING a clause that the assignment had already thrown away. It
 * raised a spurious `function-redefinition` and — the part that made this
 * urgent — refused to install, so the program answered 2 where it should
 * answer 3. A stale remembered DECLARATION is the same class of error: it would
 * arm-check a later clause against a contract the binding no longer carries.
 */
export function clearClauseProvenance(def: object | undefined): void {
  if (def === undefined) return;
  beforeDefinitionWrite(def);
  SINGLE_CLAUSE_ORIGIN.delete(def);
  SINGLE_CLAUSE_DECLARED.delete(def);
  CANON_INSTALL_SKIPPED.delete(def);
}

/**
 * The clause signature carried by a canonical `Function` literal's TYPE: its
 * arrow with the effects specifier removed (D5 — effects are a property of the
 * SYMBOL, not of an individual clause, so two clauses that differ only in their
 * effects are still the same clause).
 *
 * Takes the type rather than the literal so that this module needs no
 * expression types. A literal always types as a signature; the fallback is a
 * conservative degradation for a literal that somehow does not.
 */
export function clauseSignatureOf(literalType: Type): FunctionSignature {
  if (typeof literalType === 'object' && literalType.kind === 'signature') {
    const sig = { ...literalType };
    delete sig.effects;
    return sig;
  }
  return {
    kind: 'signature',
    variadicArg: { type: 'any' },
    variadicMin: 0,
    result: 'unknown',
  };
}

/**
 * Two clauses are the SAME clause iff their parameter domains coincide:
 * identical arity structure and mutually-subtyped parameter types. Result type
 * and effects are deliberately excluded — a body edit that changes the inferred
 * result must REPLACE its clause, not append one.
 *
 * Parameter NAMES play no part, which is why `g(n) = 1` followed by
 * `g(m) = 2` is a redefinition: dispatch never sees the names.
 */
export function sameParameterDomain(
  a: FunctionSignature,
  b: FunctionSignature
): boolean {
  const aReq = a.args?.length ?? 0;
  const bReq = b.args?.length ?? 0;
  const aOpt = a.optArgs?.length ?? 0;
  const bOpt = b.optArgs?.length ?? 0;
  if (aReq !== bReq || aOpt !== bOpt) return false;
  if ((a.variadicArg === undefined) !== (b.variadicArg === undefined))
    return false;
  if (a.variadicArg && (a.variadicMin ?? 0) !== (b.variadicMin ?? 0))
    return false;

  const mutual = (x: Type, y: Type) => isSubtype(x, y) && isSubtype(y, x);
  for (let i = 0; i < aReq; i++)
    if (!mutual(a.args![i].type, b.args![i].type)) return false;
  for (let i = 0; i < aOpt; i++)
    if (!mutual(a.optArgs![i].type, b.optArgs![i].type)) return false;
  if (a.variadicArg && !mutual(a.variadicArg.type, b.variadicArg!.type))
    return false;
  return true;
}
