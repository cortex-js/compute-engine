import { writtenName } from '../common/program-names.js';
import type { DeclarationOrigin } from '../common/type/types.js';

/**
 * The REDEFINITION DISCIPLINE's runtime tier, shared by the type registry
 * (`engine-declarations.ts`) and the protocol registry (`engine-protocols.ts`)
 * — `docs/TYPE-SYSTEM.md`.
 *
 * The rule: within ONE compilation unit (one Epsil program, i.e. one
 * `executeEpsil` batch) a second declaration of a name is an error, with the
 * message of this module. A type or a protocol declared again by a later
 * program in the same scope is an error too (rule R2,
 * `docs/plans/2026-11-30-scoped-types-and-protocols.md`), reported by the
 * registries; a function clause stays last-wins across units. The two cases
 * are told apart by the origin stamp ({@link DeclarationOrigin}) an accepted
 * statement leaves on the registry record.
 *
 * This module is a LEAF: it imports nothing but the origin type, so both
 * registries can use it without an import edge between them.
 */

/** The diagnostic codes the discipline mints — the SAME codes on both tiers
 * (the static pass emits them as `ParsingDiagnostic`s, the statement route as
 * error VALUES), so one problem reads the same wherever it is reported. */
export type RedefinitionCode =
  'type-redefinition' | 'protocol-redefinition' | 'function-redefinition';

/**
 * A declaration refused because the name was already declared by a DIFFERENT
 * statement of the same compilation unit.
 *
 * Thrown (rather than returned) because the registry functions
 * `declareType`/`declareSumType`/`declareProtocolImpl` report every other
 * failure by throwing too; the `Declare*` statement handlers in
 * `library/core.ts` catch it and turn it into an error VALUE carrying
 * {@link code}, so nothing throws to the host.
 */
export class RedefinitionError extends Error {
  readonly code: RedefinitionCode;
  /** The name that was declared twice. (`name` itself is `Error`'s own
   * property, so the declared name needs a distinct one.) */
  readonly declaredName: string;
  constructor(code: RedefinitionCode, declaredName: string, message: string) {
    super(message);
    this.code = code;
    this.declaredName = declaredName;
  }
}

/**
 * Refuse `name` when `existing` and `incoming` are two DIFFERENT statements of
 * the same unit, with the discipline's own message. Call it BEFORE any
 * mutation: a rejected duplicate that had already started writing would leave
 * the first declaration — and everything holding its record — damaged.
 *
 * `incoming === undefined` means an internal registration, which is unstamped
 * and to which this rule never applies. A host call (`ce.declareType()`) has
 * a batch of its own, so it never collides with a statement of a program.
 */
export function checkSameUnitRedefinition(
  kind: 'type' | 'protocol',
  name: string,
  existing: DeclarationOrigin | undefined,
  incoming: DeclarationOrigin | undefined
): void {
  if (existing === undefined || incoming === undefined) return;
  if (existing.batch !== incoming.batch) return;
  if (existing.statementId === incoming.statementId) return;
  throw new RedefinitionError(
    kind === 'type' ? 'type-redefinition' : 'protocol-redefinition',
    name,
    `The ${kind} \`${name}\` is already declared${firstSite(existing)} in this program. A name is declared once per scope: declare it once, or run the program in a new scope (\`ce.pushScope()\`), where its declaration shadows this one.`
  );
}

/**
 * Refuse a function CLAUSE that replaces a clause defined by a DIFFERENT
 * statement of the same compilation unit (user ruling 2026-08-14, closing the
 * borderline the discipline's v1 deliberately left silent).
 *
 * This is the clause-level twin of {@link checkSameUnitRedefinition}, and the
 * distinction it draws is the one that keeps multi-clause functions working:
 * only a clause with the SAME PARAMETER DOMAIN — the test dispatch itself uses,
 * so what is refused is exactly what would have been silently overwritten — is
 * a redefinition. Clause ADDITION at a distinct parameter list
 * (`fib(0) = 0; fib(1) = 1; fib(n) = …`) is the idiom multi-clause functions
 * exist for and is never affected.
 *
 * ACROSS units it stays last-wins, like every other construct: re-running an
 * edited clause in a later program is the notebook gesture, and the host routes
 * (`ce.parse`/`ce.evaluate`/`ce.declare`) are unstamped, so this never applies
 * to them.
 */
export function checkSameUnitClauseRedefinition(
  name: string,
  existing: DeclarationOrigin | undefined,
  incoming: DeclarationOrigin | undefined
): void {
  if (existing === undefined || incoming === undefined) return;
  if (existing.batch !== incoming.batch) return;
  if (sameStatement(existing, incoming)) return;
  throw new RedefinitionError(
    'function-redefinition',
    name,
    clauseRedefinitionMessage(name, existing.firstRange)
  );
}

/** The shared human-readable refusal on the static and runtime routes. */
export function clauseRedefinitionMessage(
  name: string,
  firstRange?: readonly [number, number]
): string {
  const site =
    firstRange === undefined
      ? ' earlier'
      : ` at characters ${firstRange[0]}-${firstRange[1]}`;
  return `A clause of \`${writtenName(name)}\` with this parameter list is already defined${site} in this program, and this one would silently replace it. Give the clauses different parameter lists to dispatch between them, or edit the existing clause in place; to redefine it interactively, re-run it as a separate program.`;
}

/**
 * Are two origin stamps of the same batch the SAME defining statement?
 *
 * Object identity of the anchor is the primary test, but it is NOT sufficient
 * on its own for clauses, because one statement is boxed more than once from
 * the SAME source: the static pre-pass canonicalizes it, and the evaluation
 * loop canonicalizes it again from the original MathJSON. Those two boxings
 * produce DIFFERENT operand objects for the same written statement, so an
 * identity-only test reports a statement as a redefinition of itself — which
 * showed up as an across-program re-run silently failing to install, the
 * second boxing throwing where the first had just replaced the clause.
 *
 * The source RANGE settles it: within one compilation unit two distinct
 * statements always occupy distinct offsets, and every boxing of one statement
 * reports the same ones. Identity remains the fallback for a hand-built
 * MathJSON operand, which carries no offsets at all.
 */
function sameStatement(a: DeclarationOrigin, b: DeclarationOrigin): boolean {
  if (a.statementId === b.statementId) return true;
  const ra = a.firstRange;
  const rb = b.firstRange;
  return (
    ra !== undefined && rb !== undefined && ra[0] === rb[0] && ra[1] === rb[1]
  );
}

/**
 * Is `incoming` the SAME statement of the SAME compilation unit that already
 * left the `existing` stamp — i.e., a re-registration of a declaration that
 * has already fully run?
 *
 * One statement registers its declarations up to three times per batch: the
 * static pre-pass canonicalizes it (rolled back with the pre-pass's registry
 * transaction), and the evaluation loop canonicalizes it and then evaluates it
 * (`ce.box(stmt).evaluate()`, statement by statement — nothing runs between
 * those two). A registration that finds its own statement's stamp on a
 * COMPLETED record is therefore rebuilding, from the same source text against
 * an unchanged registry, exactly the state the record already holds — the
 * registries use this predicate to skip that rebuild as a no-op. Without it,
 * the second registration would be refused as a second declaration of the
 * name in its scope (rule R2).
 *
 * `undefined` on either side means the question does not arise: an unstamped
 * record is not owned by any statement of the current unit, and an unstamped
 * incoming registration (an internal one) is not a re-registration.
 *
 * The caller must separately establish that the stamped record is COMPLETE
 * (e.g. a type record's `def` is set): a stamp on an unfulfilled placeholder
 * would otherwise skip the registration that was about to fulfill it.
 */
export function isSameStatementReRegistration(
  existing: DeclarationOrigin | undefined,
  incoming: DeclarationOrigin | undefined
): boolean {
  if (existing === undefined || incoming === undefined) return false;
  if (existing.batch !== incoming.batch) return false;
  return sameStatement(existing, incoming);
}

/**
 * Where the FIRST declaration of the name sits, for the runtime error message
 * — ` at characters 12-30` when the first declaring statement carried source
 * offsets, and ` earlier` when it did not.
 *
 * The offsets are rendered as NUMBERS rather than as a line/column: this is
 * the engine-side registry, which is handed a `DeclarationOrigin` and nothing
 * else — no source text to count newlines in, and no file identity. (Both live
 * one layer up, in `src/epsil`, where the STATIC tier's diagnostic already
 * renders the same site as a real two-range report; a host that wants
 * line/column from the runtime tier converts these offsets itself.) The
 * rendered form is `characters <start>-<end>`, half-open UTF-16 offsets into
 * the program source, the same convention every `ParsingDiagnostic.range`
 * uses. A hand-built MathJSON operand carries no offsets, hence the fallback.
 *
 * See `docs/TYPE-SYSTEM.md`.
 */
function firstSite(existing: DeclarationOrigin): string {
  const range = existing.firstRange;
  if (range === undefined) return ' earlier';
  return ` at characters ${range[0]}-${range[1]}`;
}
