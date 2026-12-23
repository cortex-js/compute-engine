import { checkDeadline, isThenable } from '../../common/interruptible.js';
import { isFunction, isString } from '../boxed-expression/type-guards.js';
import type { Expression, IComputeEngine, Scope } from '../global-types.js';
import {
  prepareDocument,
  type DocumentRowTypeContract,
  type DocumentSourceRow,
  type DocumentSyntax,
  type DraftChecks,
  type PreparedDocumentRevision,
} from './prepare-document.js';
import { reuseOf, type DocumentReuse } from './document-reuse.js';

/** What the policy reads: the current draft, the types that this prepare
 * accepted (`promotedContracts`, already in effect in the draft) and the
 * types that it rejected (`rejectedContracts`). */
export type DocumentTypeEvidence = Pick<
  PreparedDocumentRevision,
  | 'definitions'
  | 'rawRows'
  | 'rowErrors'
  | 'rowReferences'
  | 'promotedContracts'
  | 'rejectedContracts'
>;

/** Propose type annotations keyed by row ID from the current draft's
 * `callSiteTypes`, bodies and references. Use a synchronous, deterministic
 * callback. The draft is read-only and its contents may be disposed after
 * the callback returns. Source annotations take precedence.
 *
 * Choose a list type to bind a list whole, or its element type to let the
 * ordinary CE call rules broadcast over the list. A proposal may also open
 * a fixed list width or use a body-derived type instead of a call-site join.
 *
 * CE calls the policy again after each round of proposals, with a draft in
 * which the accepted types are in effect, until it proposes nothing new. The
 * type of a call thus passes through a chain of functions in one prepare.
 *
 * Each type is accepted or rejected alone: the type of one parameter, the
 * result type or the value type. CE tries the proposals of a round together.
 * When a row that was valid becomes an error, CE first holds back the types
 * that refuse an argument, then the types of the rows nearest to the error
 * (the row itself, the rows that it reads), then tries smaller groups in
 * source order.
 *
 * - The policy can propose another type for a rejected one. The same type is
 *   tried once for each parameter, result or value.
 * - An accepted type stays, except that CE withdraws it, at most once, when it
 *   refuses the argument of a call that got its type in a later round. The
 *   type is then in `rejectedContracts`, and `callSiteTypes` holds the types
 *   of both calls. Propose a default for a parameter with no evidence only
 *   when there is no other type to propose.
 * - CE stops after a few rounds in a row that accept nothing.
 */
export type DocumentTypePolicy = (
  evidence: DocumentTypeEvidence
) => ReadonlyMap<string, DocumentRowTypeContract>;

type Draft = DraftChecks & { readonly revision: PreparedDocumentRevision };

/** One type that the policy proposes. `param` is set for a formal only. */
type Slot = {
  readonly key: string;
  readonly id: string;
  readonly kind: 'formalTypes' | 'resultType' | 'valueType';
  readonly param?: string;
  readonly type: string;
};

/** Why a draft was refused: the `key` of each formal that refuses the
 * argument of a call, and how far each row is from a row that failed by
 * itself: 0 for that row, 1 for a row that it reads, and so on. */
type Blame = {
  readonly formals: ReadonlySet<string>;
  readonly distances: ReadonlyMap<string, number>;
};

/** The rounds in a row that can accept no proposal. Each other round accepts
 * a type, and each slot accepts at most two, so the rounds end. */
const MAX_IDLE_ROUNDS = 4;

function slotKey(id: string, kind: Slot['kind'], param?: string): string {
  return JSON.stringify([id, kind, param ?? null]);
}

function keepsValidRows(
  before: Draft,
  after: Draft,
  proposals: readonly Slot[]
): boolean {
  for (const id of after.revision.rowErrors.keys())
    if (!before.revision.rowErrors.has(id)) return false;
  for (const id of before.validFormulaRows)
    if (!after.validFormulaRows.has(id)) return false;
  const heads = new Map(after.revision.definitions.map((row) => [row.id, row]));
  for (const { id } of proposals)
    if (after.revision.rowErrors.has(id) || !heads.has(id)) return false;
  return before.revision.definitions.every((row) => {
    const next = heads.get(row.id);
    return (
      before.revision.rowErrors.has(row.id) ||
      (next?.name === row.name &&
        next.role === row.role &&
        next.params.length === row.params.length &&
        next.params.every((param, i) => param === row.params[i]))
    );
  });
}

function mergeFormals(
  first: DocumentRowTypeContract['formalTypes'],
  second: NonNullable<DocumentRowTypeContract['formalTypes']>
): NonNullable<DocumentRowTypeContract['formalTypes']> {
  return Object.assign(Object.create(null), first, second);
}

/** The contracts that `slots` state, in the order of `rows`. */
function contractsOf(
  rows: readonly DocumentSourceRow[],
  slots: Iterable<Slot>
): Map<string, DocumentRowTypeContract> {
  const byRow = new Map<string, Slot[]>();
  for (const slot of slots) {
    const known = byRow.get(slot.id);
    if (known === undefined) byRow.set(slot.id, [slot]);
    else known.push(slot);
  }
  const contracts = new Map<string, DocumentRowTypeContract>();
  for (const { id } of rows) {
    const stated = byRow.get(id);
    if (stated === undefined) continue;
    let formalTypes: DocumentRowTypeContract['formalTypes'];
    const types: { resultType?: string; valueType?: string } = {};
    for (const { kind, param, type } of stated)
      if (kind === 'formalTypes')
        formalTypes = mergeFormals(formalTypes, { [param!]: type });
      else types[kind] = type;
    contracts.set(id, {
      ...(formalTypes === undefined ? {} : { formalTypes }),
      ...types,
    });
  }
  return contracts;
}

function isDependencyError(error: Expression): boolean {
  const code = isFunction(error) ? error.op1 : undefined;
  return (
    code !== undefined &&
    isFunction(code) &&
    isString(code.op1) &&
    code.op1.string === 'invalid-document-dependency'
  );
}

function blameOf(before: Draft, after: Draft, slots: readonly Slot[]): Blame {
  // The rows that make `keepsValidRows()` refuse the draft.
  const failed = new Set<string>();
  for (const id of after.revision.rowErrors.keys())
    if (!before.revision.rowErrors.has(id)) failed.add(id);
  for (const { id } of slots)
    if (after.revision.rowErrors.has(id)) failed.add(id);
  for (const id of before.validFormulaRows)
    if (!after.validFormulaRows.has(id)) failed.add(id);
  const byName = new Map(
    after.revision.definitions.map((row) => [row.name, row])
  );
  const formals = new Set<string>();
  const distances = new Map<string, number>();
  for (const id of failed) {
    const error = after.revision.rowErrors.get(id);
    if (error === undefined || !isDependencyError(error)) distances.set(id, 0);
    for (const [name, index] of after.refusals.get(id) ?? []) {
      const row = byName.get(name);
      if (row !== undefined)
        formals.add(slotKey(row.id, 'formalTypes', row.params[index]));
    }
  }
  // The loop also visits the rows that it adds, in order of distance.
  for (const [id, distance] of distances)
    for (const name of after.revision.rowReferences.get(id) ?? []) {
      const read = byName.get(name)?.id;
      if (read !== undefined && !distances.has(read))
        distances.set(read, distance + 1);
    }
  return { formals, distances };
}

export function prepareWithTypePolicy(
  ce: IComputeEngine,
  parent: Scope,
  rows: readonly DocumentSourceRow[],
  syntax: DocumentSyntax,
  writableNames: ReadonlySet<string> | undefined,
  policy: DocumentTypePolicy,
  previous?: DocumentReuse
): PreparedDocumentRevision {
  // Each draft reuses the rows of the one before it that its contracts do
  // not change.
  function prepare(
    contracts: ReadonlyMap<string, DocumentRowTypeContract>,
    before: DocumentReuse | undefined
  ): Draft {
    const checks: DraftChecks = {
      validFormulaRows: new Set(),
      refusals: new Map(),
    };
    const typedRows = rows.map((row) => {
      const contract = contracts.get(row.id);
      if (contract === undefined) return row;
      return {
        ...row,
        ...contract,
        ...(contract.formalTypes === undefined
          ? {}
          : {
              formalTypes: mergeFormals(row.formalTypes, contract.formalTypes),
            }),
      };
    });
    return {
      revision: prepareDocument(
        ce,
        parent,
        typedRows,
        syntax,
        writableNames,
        checks,
        before
      ),
      ...checks,
    };
  }

  let accepted = new Map<string, Slot>();
  const rejected = new Map<string, Slot>();
  // The types proposed for each slot.
  const tried = new Set<string>();
  // The slots whose accepted type was withdrawn once.
  const released = new Set<string>();
  // The blame of each set of types that made a valid row an error. The set
  // fails again beside any later draft: an accepted draft keeps every valid
  // row, so the row that failed is still one that must stay valid.
  const failures = new Map<string, Blame>();
  let current = prepare(new Map(), previous);

  /** Accept `slots` in place of the accepted types `withdrawn`, or return
   * what refuses them. */
  function accept(
    slots: readonly Slot[],
    withdrawn: readonly Slot[] = []
  ): Blame | undefined {
    checkDeadline(ce._deadlineFrame);
    const next = new Map(accepted);
    for (const { key } of withdrawn) next.delete(key);
    for (const slot of slots) next.set(slot.key, slot);
    const id = JSON.stringify(
      [...next.values()].map(({ key, type }) => [key, type]).sort()
    );
    const known = failures.get(id);
    if (known !== undefined) return known;
    const trial = prepare(
      contractsOf(rows, next.values()),
      reuseOf(current.revision)
    );
    if (!keepsValidRows(current, trial, slots)) {
      const blame = blameOf(current, trial, slots);
      failures.set(id, blame);
      trial.revision.dispose();
      return blame;
    }
    const replaced = current;
    current = trial;
    accepted = next;
    for (const { key } of slots) rejected.delete(key);
    for (const slot of withdrawn) {
      released.add(slot.key);
      rejected.set(slot.key, slot);
    }
    replaced.revision.dispose();
    return undefined;
  }

  function tryProposals(slots: readonly Slot[]): void {
    const blame = accept(slots);
    if (blame === undefined) return;

    /** Try the slots that `isBlamed` leaves, then the others. */
    const holdBack = (isBlamed: (slot: Slot) => boolean): boolean => {
      const held = slots.filter(isBlamed);
      if (held.length === 0 || held.length === slots.length) return false;
      tryProposals(slots.filter((slot) => !isBlamed(slot)));
      tryProposals(held);
      return true;
    };

    if (holdBack(({ key }) => blame.formals.has(key))) return;
    // A withdrawal can show another refusal: a row that reads the failed row
    // is checked again only when that row is valid.
    const withdrawn = new Map<string, Slot>();
    let refusal: Blame = blame;
    for (;;) {
      const count = withdrawn.size;
      for (const [key, slot] of accepted)
        if (refusal.formals.has(key) && !released.has(key))
          withdrawn.set(key, slot);
      if (withdrawn.size === count) break;
      const next = accept(slots, [...withdrawn.values()]);
      if (next === undefined) return;
      refusal = next;
    }
    const distanceOf = ({ id }: Slot) => blame.distances.get(id) ?? Infinity;
    const nearest = Math.min(...slots.map(distanceOf));
    if (holdBack((slot) => distanceOf(slot) === nearest)) return;

    if (slots.length === 1) {
      rejected.set(slots[0].key, slots[0]);
      return;
    }
    // The types of one row stay together while there are several rows.
    let middle = Math.floor(slots.length / 2);
    const { id } = slots[middle];
    if (slots.some((slot) => slot.id !== id)) {
      const start = slots.findIndex((slot) => slot.id === id);
      // The slots of a row are consecutive (`newProposals()`).
      middle =
        start > 0 ? start : slots.filter((slot) => slot.id === id).length;
    }
    tryProposals(slots.slice(0, middle));
    tryProposals(slots.slice(middle));
  }

  /** The types of `choices` that this prepare can still try. */
  function newProposals(
    choices: ReadonlyMap<string, DocumentRowTypeContract>
  ): Slot[] {
    const byId = new Map(
      current.revision.definitions.map((row) => [row.id, row])
    );
    const slots: Slot[] = [];
    for (const row of rows) {
      const definition = byId.get(row.id);
      const choice = choices.get(row.id);
      if (definition === undefined || choice === undefined) continue;
      const propose = (
        kind: Slot['kind'],
        type: string | undefined,
        stated: string | undefined,
        param?: string
      ) => {
        if (typeof type !== 'string' || stated !== undefined) return;
        const key = slotKey(row.id, kind, param);
        const attempt = JSON.stringify([key, type]);
        if (accepted.has(key) || tried.has(attempt)) return;
        tried.add(attempt);
        slots.push({ key, id: row.id, kind, param, type });
      };
      if (definition.role === 'function') {
        for (const param of definition.params)
          propose(
            'formalTypes',
            choice.formalTypes?.[param],
            row.formalTypes?.[param],
            param
          );
        propose('resultType', choice.resultType, row.resultType);
      } else propose('valueType', choice.valueType, row.valueType);
    }
    return slots;
  }

  try {
    let idleRounds = 0;
    while (idleRounds < MAX_IDLE_ROUNDS) {
      checkDeadline(ce._deadlineFrame);
      const { definitions, rawRows, rowErrors, rowReferences } =
        current.revision;
      const choices = policy({
        definitions,
        rawRows,
        rowErrors,
        rowReferences,
        promotedContracts: contractsOf(rows, accepted.values()),
        rejectedContracts: contractsOf(rows, rejected.values()),
      });
      if (isThenable(choices)) {
        void Promise.resolve(choices).catch(() => {});
        throw new TypeError('Document type policy must be synchronous');
      }
      const proposals = newProposals(choices);
      if (proposals.length === 0) break;
      const before = accepted;
      tryProposals(proposals);
      idleRounds = accepted === before ? idleRounds + 1 : 0;
    }
    return {
      ...current.revision,
      promotedContracts: contractsOf(rows, accepted.values()),
      rejectedContracts: contractsOf(rows, rejected.values()),
    };
  } catch (error) {
    current.revision.dispose();
    throw error;
  }
}
