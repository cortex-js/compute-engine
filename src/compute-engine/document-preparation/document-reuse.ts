import type { BoxedDefinition, Expression, Scope } from '../global-types.js';
import type { MathJsonExpression } from '../../math-json/types.js';
import {
  numberListData,
  sameNumberList,
  type NumberListData,
} from '../../math-json/number-list.js';
import type { Type } from '../../common/type/types.js';

/** The key of the record that a revision keeps for a later revision that
 * names it as `previous` (`DocumentImports.prepare()`). A symbol property
 * survives the spread of a revision into the object that the environment
 * or the type policy returns. */
export const documentReuse = Symbol('document-reuse');

/** The argument types of the calls of each function, by position. `null`
 * marks a position, or a whole function, with no usable evidence. */
export type CallSiteEvidence = Map<string, (Type[] | null)[] | null>;

/** The source of a row, as far as reuse compares it. */
type SourceRow = {
  readonly id: string;
  readonly latex: string;
  readonly formalTypes?: Readonly<Record<string, string>>;
  readonly resultType?: string;
  readonly valueType?: string;
  readonly effects?: string;
};

/**
 * What a later revision reuses of one definition row: what its component
 * settled to, and what the settle read.
 *
 * The settle of a component is a function of the source of its rows, their
 * parses and references, and the bindings of the revision scope that the
 * boxing of their bodies can read: the names that the parses mention, and
 * the names that join one of them with a subscript (`x_1`). A later
 * revision whose walk gives the same parses and references, and whose
 * scope holds the same bindings under those names when the component
 * settles, reuses the result.
 */
export type ReusedDefinition = {
  readonly row: SourceRow;
  /** The role and the parameters of the row (`headKey()`). */
  readonly head: string;
  /** The names of the component of the row, sorted. */
  readonly group: readonly string[];
  /** The parse of the body of the row (`parseKey()`). */
  readonly parsed: ParseKey;
  /** The JSON of the references of the row. */
  readonly references: string;
  /** The binding of the revision scope under each name that the settle of
   * the component could read, when it began. */
  readonly context: ReadonlyMap<string, BoxedDefinition | undefined>;
  /** The bindings that the settle of the component put in the revision
   * scope: the rows of the component, the helper of a field. */
  readonly created: ReadonlyMap<string, BoxedDefinition>;
  /** The slots that the walk of the row put in the revision scope for its
   * own subscripts (`DocumentSyntax.ownValueSubscripts`). */
  readonly slots: ReadonlyMap<string, BoxedDefinition>;
  readonly body: Expression;
  readonly error?: Expression;
  readonly field?: {
    readonly fieldHelper: string;
    readonly fieldParameters: readonly string[];
  };
  readonly fieldBody?: Expression;
  /** The call-site evidence of the body (`readCallSites()`). Read only:
   * it is merged into the evidence of each revision that reuses the row. */
  readonly evidence?: CallSiteEvidence;
};

export type DocumentReuse = {
  readonly parent: Scope;
  readonly syntaxData: string;
  readonly definitions: Map<string, ReusedDefinition>;
  disposed: boolean;
};

export function reuseOf(revision: object): DocumentReuse | undefined {
  return (revision as { [documentReuse]?: DocumentReuse })[documentReuse];
}

/** What two parses of a body are compared by: the JSON of the parse, or the
 * shared numbers of a list of numbers, which are not written out. */
export type ParseKey = string | NumberListData;

export function parseKey(body: MathJsonExpression | undefined): ParseKey {
  return numberListData(body) ?? JSON.stringify(body);
}

export function sameParse(a: ParseKey, b: ParseKey): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  return sameNumberList(a, b);
}

export function headKey(role: string, params: readonly string[]): string {
  return JSON.stringify([role, ...params]);
}

/** The data of a document syntax, which a reused row must share with the
 * revision that prepared it. The order of the field axes is the order of the
 * parameters of a field. The callbacks are not compared: their answers are
 * read again, and a reused row has the same head and parse. */
export function syntaxData(syntax: {
  readonly fieldAxes?: ReadonlySet<string>;
  readonly fieldSamples?: string;
  readonly reservedImportNames?: ReadonlySet<string>;
  readonly ownValueSubscripts?: string;
  readonly formalsAreFactors?: boolean;
}): string {
  return JSON.stringify([
    syntax.fieldAxes === undefined ? null : [...syntax.fieldAxes],
    syntax.fieldSamples ?? null,
    syntax.reservedImportNames === undefined
      ? null
      : [...syntax.reservedImportNames].sort(),
    syntax.ownValueSubscripts ?? null,
    syntax.formalsAreFactors ?? null,
  ]);
}

/** A copy of `row` that a later edit of the host's object does not change. */
export function copySourceRow(row: SourceRow): SourceRow {
  const { id, latex, formalTypes, resultType, valueType, effects } = row;
  return {
    id,
    latex,
    formalTypes: formalTypes === undefined ? undefined : { ...formalTypes },
    resultType,
    valueType,
    effects,
  };
}

export function sameSourceRow(a: SourceRow, b: SourceRow): boolean {
  if (
    a.latex !== b.latex ||
    a.resultType !== b.resultType ||
    a.valueType !== b.valueType ||
    a.effects !== b.effects
  )
    return false;
  const left = Object.entries(a.formalTypes ?? {});
  const right = b.formalTypes ?? {};
  return (
    left.length === Object.keys(right).length &&
    left.every(
      ([param, type]) =>
        Object.prototype.hasOwnProperty.call(right, param) &&
        right[param] === type
    )
  );
}

/** The names that the boxing of an expression can read. */
export type MentionedNames = {
  /** Every symbol and operator name. A string literal (`'text'`) is not a
   * name. */
  readonly names: Set<string>;
  /** The symbols that are the base of a `Subscript`: the boxing can join
   * such a base with its subscript (`x_1`). */
  readonly bases: Set<string>;
};

/** Add to `mentioned` the names of `expr` (`MentionedNames`). */
export function mentionedNames(
  expr: MathJsonExpression | null | undefined,
  mentioned: MentionedNames,
  inBase = false
): MentionedNames {
  const add = (name: string) => {
    mentioned.names.add(name);
    if (inBase) mentioned.bases.add(name);
  };
  if (typeof expr === 'string') {
    if (!expr.startsWith("'")) add(expr);
  } else if (Array.isArray(expr)) {
    // Every name of the base of a subscript, also under a `Delimiter` or in
    // a `{sym}` object, can be joined with it. Each part is walked once.
    const subscript =
      expr[0] === 'Subscript' ||
      (expr[0] as { sym?: unknown })?.sym === 'Subscript';
    expr.forEach((part, i) =>
      mentionedNames(part, mentioned, inBase || (subscript && i === 1))
    );
  } else if (numberListData(expr) !== undefined) {
    add('List');
  } else if (typeof expr === 'object' && expr !== null) {
    if ('sym' in expr && typeof expr.sym === 'string') add(expr.sym);
    if ('fn' in expr && Array.isArray(expr.fn))
      mentionedNames(expr.fn as MathJsonExpression, mentioned, inBase);
    if ('dict' in expr && typeof expr.dict === 'object' && expr.dict !== null)
      for (const value of Object.values(expr.dict))
        mentionedNames(value as MathJsonExpression, mentioned, inBase);
  }
  return mentioned;
}

/** Is `name` the join of one of `bases` with a subscript? */
function joinsBase(name: string, bases: ReadonlySet<string>): boolean {
  for (let i = name.indexOf('_'); i > 0; i = name.indexOf('_', i + 1))
    if (bases.has(name.slice(0, i))) return true;
  return false;
}

/** The binding of `scope` under each mentioned name, and under each name of
 * `scope` that joins a subscripted base with a subscript (`x_1` for `x`). */
export function scopeContext(
  scope: Scope,
  mentioned: MentionedNames
): Map<string, BoxedDefinition | undefined> {
  const context = new Map<string, BoxedDefinition | undefined>();
  for (const name of mentioned.names)
    context.set(name, scope.bindings.get(name));
  if (mentioned.bases.size > 0)
    for (const [name, binding] of scope.bindings)
      if (!context.has(name) && joinsBase(name, mentioned.bases))
        context.set(name, binding);
  return context;
}

/** Does `scope` hold, under each name of `context` that is not a row of
 * `group`, the binding of `context`? A name that joins a subscripted base
 * with a subscript, that `scope` binds and `context` does not hold, is a
 * difference too (`scopeContext()`). */
export function sameContext(
  scope: Scope,
  context: ReadonlyMap<string, BoxedDefinition | undefined>,
  mentioned: MentionedNames,
  group: readonly string[]
): boolean {
  for (const [name, binding] of context)
    if (!group.includes(name) && scope.bindings.get(name) !== binding)
      return false;
  if (mentioned.bases.size > 0)
    for (const name of scope.bindings.keys())
      if (
        !context.has(name) &&
        !group.includes(name) &&
        joinsBase(name, mentioned.bases)
      )
        return false;
  return true;
}
