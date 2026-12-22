import { writtenText } from '../common/program-names.js';
import type { Type } from '../common/type/types.js';
import {
  inBroadcastCell,
  withoutBroadcastCellWidening,
} from './boxed-expression/broadcast-cell-widening.js';
import {
  type RecordText,
  typeToString,
  withRecordText,
} from '../common/type/serialize.js';
import { reduceType } from '../common/type/reduce.js';
import { BoxedType } from '../common/type/boxed-type.js';
import { moduleOfScope } from './module-registry.js';
import {
  lookupRecord,
  recordKey,
  recordOfKey,
  recordScope,
  type ScopeHost,
  type ScopedRecord,
} from './scoped-registry.js';

import { asLatexString, isLatexString } from './latex-syntax/utils.js';
import type { Expression, Metadata, ExpressionInput } from './global-types.js';

type ValidationHost = ScopeHost & {
  /** The type records of the engine, by name. */
  readonly _typeRegistry?: Readonly<Record<string, ScopedRecord>>;
  string(s: string, metadata?: Metadata): Expression;
  function(
    name: string,
    ops: ReadonlyArray<ExpressionInput>,
    options?: { metadata?: Metadata }
  ): Expression;
  expr(expr: ExpressionInput): Expression;
};

export function createErrorExpression(
  engine: ValidationHost,
  message: string | string[],
  where?: string | Expression
): Expression {
  let msg: Expression;
  if (typeof message === 'string') msg = engine.string(writtenText(message));
  else
    msg = engine.function(
      'ErrorCode',
      message.map((part) => engine.string(writtenText(part)))
    );

  let whereExpr: Expression | undefined;
  if (where !== undefined && typeof where !== 'string') {
    // An EXPRESSION site: the offending operand itself, attached AS-IS so it
    // keeps its binding — a symbol operand still reaches its (possibly
    // scope-dead) value definition through `.valueDefinition`, which is what
    // lets diagnostics read the binding's own `_typeProvenance` instead of
    // re-resolving the bare name in the ambient scope (where a same-named
    // outer binding would shadow the one that actually faulted). The
    // `IComputeEngine.typeError` interface always declared an expression
    // `where`; until 2026-08-13 the implementation silently dropped it.
    whereExpr = where;
  } else if (where && isLatexString(where)) {
    whereExpr = engine.function('LatexString', [
      engine.string(asLatexString(where)!),
    ]);
  } else if (typeof where === 'string' && where.length > 0) {
    whereExpr = engine.string(writtenText(where));
  }

  const ops: Expression[] = [engine.expr(msg)];
  if (whereExpr) ops.push(whereExpr);

  return engine.function('Error', ops);
}

/** The EXPECTED type as the diagnostic spells it. A collection-family
 * `<any>` top (`indexed_collection<any>` — the absence-admitting spelling
 * structural parameters use since the bare-synonym ruling, 2026-08-17)
 * displays as the plain family name: "expected indexed_collection" is what
 * a reader needs, and it matches the spelling the unbound-variable display
 * path produces, so the two error routes agree. Display only — the
 * admission check itself always uses the full `<any>` type. */
/** One member of the expected type, with a collection-family `<any>` top
 * collapsed to the bare family NAME (see `displayedExpectedType`). */
function displayedExpectedMember(expected: Type): Type {
  if (typeof expected === 'object') {
    if (
      (expected.kind === 'collection' ||
        expected.kind === 'indexed_collection' ||
        expected.kind === 'set' ||
        (expected.kind === 'list' && expected.dimensions === undefined)) &&
      expected.elements === 'any'
    )
      return expected.kind;
    if (expected.kind === 'dictionary' && expected.values === 'any')
      return 'dictionary';
  }
  return expected;
}

function displayedExpectedType(expected: Type): string {
  const mapped = displayedExpectedMember(expected);
  if (mapped !== expected) return typeToString(mapped);
  // A union displays member-wise — `dictionary<any> |
  // indexed_collection<any>` (the `At` base parameter) reads `dictionary |
  // indexed_collection` — and is re-reduced so the members keep the
  // CANONICAL presentation order the plain `typeToString` route produced
  // (`nothing | range`, not the as-declared `range | nothing`).
  if (typeof expected === 'object' && expected.kind === 'union') {
    const members = expected.types.map(displayedExpectedMember);
    if (members.some((m, i) => m !== expected.types[i]))
      return typeToString(reduceType({ ...expected, types: members } as Type));
  }
  return typeToString(expected);
}

/**
 * The texts that `texts` writes, with a type of a module written with its
 * module (`docs/plans/2026-12-10-ce2178-2-epsil-module-types.md`, section 2)
 * when its bare name does not read it:
 *
 * - the name names two records in the texts: an argument of the type `Point`
 *   of `/a.epsil` given for the type `Point` of `/b.epsil` reads "Expected
 *   `Point (/b.epsil)`, got `Point (/a.epsil)`", not "Expected `Point`, got
 *   `Point`";
 * - the name, read in the current scope of `engine`, gives another record or
 *   none: a value of the private type `Square` of `/shapes.epsil`, or of a
 *   type imported under an alias (`import Point as A`), reads
 *   `Square (/shapes.epsil)`, `Point (/shapes.epsil)`.
 *
 * The name is read where the error is made: an error made while a function
 * of a module runs writes the types of the module as the module reads them
 * (`Square`).
 *
 * A record of no module keeps its name.
 *
 * Such a text is for the reader: it does not parse back as a type.
 */
export function distinctRecordTexts(
  engine: ValidationHost,
  texts: () => [string, string]
): [string, string] {
  const registry = engine._typeRegistry;
  // The identity keys of each name that the texts write, and whether one
  // of them is a record of a module.
  const keys = new Map<string, Set<string>>();
  let ofModule = false;
  const plain = withRecordText((name, key) => {
    const ofName = keys.get(name);
    if (ofName === undefined) keys.set(name, new Set([key]));
    else ofName.add(key);
    if (!ofModule && registry !== undefined)
      ofModule = moduleOfKey(registry, key) !== undefined;
    return undefined;
  }, texts);
  if (registry === undefined || !ofModule) return plain;
  const recordText: RecordText = (name, key) => {
    const module = moduleOfKey(registry, key);
    if (module === undefined) return undefined;
    if ((keys.get(name)?.size ?? 0) < 2) {
      const read = lookupRecord(registry, name, engine);
      if (read !== undefined && recordKey(read) === key) return undefined;
    }
    return ` (${module})`;
  };
  return withRecordText(recordText, texts);
}

/** The module that declares the record of `registry` whose identity key is
 * `key`, or `undefined` for a record of no module. */
function moduleOfKey(
  registry: Readonly<Record<string, ScopedRecord>>,
  key: string
): string | undefined {
  const record = recordOfKey(registry, key);
  const scope = record === undefined ? undefined : recordScope(record);
  return scope === undefined ? undefined : moduleOfScope(scope);
}

export function createTypeErrorExpression(
  engine: ValidationHost,
  expected: Type,
  actual: undefined | Type | BoxedType,
  where?: string | Expression
): Expression {
  if (actual) {
    // A diagnostic must name the offending VALUE, not the tier it belongs
    // to. When the check ran inside a broadcast cell, the type it read was
    // deliberately widened (`broadcast-cell-widening.ts`), which would print
    // "expected integer, got real" for the element `2.5`. Re-read the
    // operand's type outside the window to recover the precise text.
    //
    // Only when the widened reading is exactly what the caller passed: that
    // identifies `actual` as having come from this same operand, and leaves a
    // caller that deliberately reports some OTHER type alone.
    //
    // Provenance is identified by the type TEXT matching, which is a
    // heuristic, not a proof: it holds because every call site that reports a
    // widened type passes that operand's own `.type` verbatim as `actual`. A
    // caller that deliberately reports some OTHER type whose text happens to
    // coincide would be re-read too — harmless, since the re-read answers for
    // the same operand the caller named as `where`.
    //
    if (
      typeof where === 'object' &&
      where !== null &&
      'type' in where &&
      'engine' in where
    ) {
      const operand = where as Expression;
      if (
        inBroadcastCell(operand.engine) &&
        actual.toString() === operand.type.toString()
      )
        actual = withoutBroadcastCellWidening(
          operand.engine,
          () => operand.type
        );
    }

    // `actual` may be a raw `Type`, which since ruling O9 (a literal's
    // public type is its literal type) is often an OBJECT node (`{kind:
    // 'value', value: 5}`) rather than a primitive string — `.toString()`
    // on one prints "[object Object]". A `BoxedType` has no `kind`
    // property, so its presence tells the two apart without an
    // `instanceof` (which fails across plugin-bundle boundaries).
    const shown = actual;
    const texts = (): [string, string] => [
      displayedExpectedType(expected),
      typeof shown === 'object' && 'kind' in shown
        ? typeToString(shown as Type)
        : shown.toString(),
    ];
    const error = createErrorExpression(
      engine,
      ['incompatible-type', ...distinctRecordTexts(engine, texts)],
      where
    );
    EXPECTED_TYPES.set(error, expected);
    return error;
  }
  const error = createErrorExpression(
    engine,
    ['incompatible-type', displayedExpectedType(expected)],
    where
  );
  EXPECTED_TYPES.set(error, expected);
  return error;
}

/** The expected type of each error made by {@link createTypeErrorExpression}:
 * the text of the error is for the reader, and does not always parse back
 * (`Point (/b.epsil)`, {@link distinctRecordTexts}). */
const EXPECTED_TYPES = new WeakMap<Expression, Type>();

/** The type that the `incompatible-type` error `error` expected, when
 * {@link createTypeErrorExpression} made it. */
export function typeErrorExpectedType(error: Expression): Type | undefined {
  return EXPECTED_TYPES.get(error);
}
