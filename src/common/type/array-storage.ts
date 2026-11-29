import type { NumericType, TupleType, Type, TypeReference } from './types.js';
import { aliasDefinitionAt } from './instantiate.js';
import { declarationOf } from './reference.js';
import { typeToString } from './serialize.js';
import { resolveTypeReference } from './subtype.js';

/**
 * The storage of the cells of an array, chosen by its cell type alone
 * (`arrayStorageKind()`): one of the typed arrays of JavaScript for a machine
 * cell, or `'expression'` for cells that hold evaluated expressions.
 */
export type ArrayStorage =
  | 'uint8'
  | 'int8'
  | 'uint16'
  | 'int16'
  | 'uint32'
  | 'int32'
  | 'float64'
  | 'expression';

/**
 * The storage of an array whose cells have a given type. `tuple` is true for
 * the one tuple machine cell, a tuple of four bytes stored flat: cell `i`
 * holds its four bytes at the positions `4(i − 1)` to `4(i − 1) + 3` of one
 * `Uint8Array`. `color` is true for the cell of the type `color`, stored as
 * the tuple cell is: four bytes R, G, B, A for each cell, sRGB of 8 bits,
 * the alpha not premultiplied. A cell is four bytes when one of the two is
 * true (`cellBytes()`); they are never both true.
 */
export type ArrayStorageKind = {
  storage: ArrayStorage;
  tuple: boolean;
  color: boolean;
};

/** The number of entries of the storage that one cell takes: 4 for the
 *  tuple cell and the `color` cell, 1 otherwise. */
export const cellBytes = (kind: { tuple: boolean; color: boolean }): number =>
  kind.tuple || kind.color ? 4 : 1;

/**
 * The cell type of an array type: `T` for `array<T>`, read through type
 * references (an alias, and a nominal type whose definition is an array
 * type). `undefined` for bare `array`, whose cell type is not stated, and for
 * a type that is not an array type.
 */
export function arrayCellType(type: Type): Type | undefined {
  const t = resolveTypeReference(type);
  if (t === undefined || typeof t === 'string' || t.kind !== 'array')
    return undefined;
  return t.elements;
}

/** The ordered fields and byte ranges of a tuple cell, through aliases. */
export function arrayTupleType(cellType: Type): TupleType | undefined {
  const body = resolveTypeReference(cellType);
  if (typeof body !== 'object' || body.kind !== 'tuple') return undefined;
  return {
    kind: 'tuple',
    elements: body.elements.map((field) => ({
      ...field,
      type: throughTransparentAliases(field.type) ?? field.type,
    })),
  };
}

export function arrayTupleLayout(cellType: Type): string | undefined {
  const type = arrayTupleType(cellType);
  return type === undefined ? undefined : typeToString(type);
}

/** The integer storages, in the order of the table: the first one whose
 * range holds the range of the cell type applies. */
const INTEGER_STORAGES: ReadonlyArray<readonly [ArrayStorage, number, number]> =
  [
    ['uint8', 0, 255],
    ['int8', -128, 127],
    ['uint16', 0, 65_535],
    ['int16', -32_768, 32_767],
    ['uint32', 0, 4_294_967_295],
    ['int32', -2_147_483_648, 2_147_483_647],
  ];

const EXPRESSION_CELLS: ArrayStorageKind = Object.freeze({
  storage: 'expression',
  tuple: false,
  color: false,
});

const scalar = (storage: ArrayStorage): ArrayStorageKind => ({
  storage,
  tuple: false,
  color: false,
});

const BYTE_TUPLE: ArrayStorageKind = Object.freeze({
  storage: 'uint8',
  tuple: true,
  color: false,
});

const COLOR_CELLS: ArrayStorageKind = Object.freeze({
  storage: 'uint8',
  tuple: false,
  color: true,
});

/**
 * The storage of an array whose cells have the type `cellType`, the table of
 * `docs/plans/2026-11-25-mutable-arrays-spec.md`, section 3:
 *
 * - an integer type whose range (both bounds finite) is within 0..255 is
 *   `uint8`; within −128..127, `int8`; within 0..65535, `uint16`; within
 *   −32768..32767, `int16`; within 0..4294967295, `uint32`; within
 *   −2147483648..2147483647, `int32`. The first row that holds the range
 *   applies;
 * - `real`, with or without a range, is `float64`;
 * - a tuple of exactly four elements, named or not, each an integer type
 *   within 0..255, is `uint8` with `tuple: true`;
 * - `color` is `uint8` with `color: true`, four bytes for each cell
 *   (docs/plans/2026-11-28-ce1952-color-fields-and-cell.md, section 6);
 * - every other type is `expression`: `integer` with no bound, one bound or
 *   a wider range, `rational`, `number`, `boolean`, `string`, a union, any
 *   other tuple, a list, an object type, an array type, `any`.
 *
 * A transparent alias (`type alias Byte = integer<0..255>`) is read through
 * its definition, at the cell type and at each element of a tuple. A nominal
 * type (`type Byte = integer<0..255>`, whose values are the tagged `Byte(1)`)
 * is not: it has expression cells, and so has a tuple with an element of a
 * nominal type. The one nominal type that is a machine cell is one whose
 * definition, read through transparent aliases, is the tuple of four bytes
 * above (`type Pixel = tuple<integer<0..255>, …>`): `uint8` with
 * `tuple: true` (spec section 3, "Aliases and declared types").
 *
 * The interpreter, the compiler and the host interface call this function;
 * no other code decides a storage.
 */
export function arrayStorageKind(cellType: Type): ArrayStorageKind {
  const t = throughTransparentAliases(cellType);
  if (t === undefined) return EXPRESSION_CELLS;
  if (t === 'real') return scalar('float64');
  if (t === 'color') return COLOR_CELLS;
  if (typeof t === 'string') return EXPRESSION_CELLS;
  if (t.kind === 'reference') {
    // A nominal type: a machine cell only as the tuple of four bytes.
    const def = throughTransparentAliases(aliasDefinitionAt(t));
    return isByteTuple(def) ? BYTE_TUPLE : EXPRESSION_CELLS;
  }
  if (t.kind === 'numeric') {
    if (t.type === 'real') return scalar('float64');
    const storage = integerStorage(t);
    return storage === undefined ? EXPRESSION_CELLS : scalar(storage);
  }
  if (isByteTuple(t)) return BYTE_TUPLE;
  return EXPRESSION_CELLS;
}

/**
 * `t` read through transparent aliases (`type alias Byte = integer<0..255>`):
 * the first type that is not one, a nominal reference included. `undefined`
 * for an alias with no definition, or a cycle of aliases.
 */
export function throughTransparentAliases(
  t: Type | undefined
): Type | undefined {
  const seen = new Set<TypeReference>();
  while (t !== undefined && typeof t === 'object' && t.kind === 'reference') {
    if (t.alias !== true) return t;
    const decl = declarationOf(t);
    if (seen.has(decl)) return undefined;
    seen.add(decl);
    t = aliasDefinitionAt(t);
  }
  return t;
}

/** Is `t` a tuple of exactly four elements, each an integer type within
 * 0..255 read through transparent aliases only? */
function isByteTuple(t: Type | undefined): boolean {
  return (
    t !== undefined &&
    typeof t === 'object' &&
    t.kind === 'tuple' &&
    t.elements.length === 4 &&
    t.elements.every((e) => {
      const x = throughTransparentAliases(e.type);
      return (
        x !== undefined &&
        typeof x !== 'string' &&
        x.kind === 'numeric' &&
        integerStorage(x) === 'uint8'
      );
    })
  );
}

/** The storage of the integer type `t` with finite bounds, or `undefined`
 * when `t` is not an integer type, has an infinite bound, or has a range
 * that no integer storage holds. */
function integerStorage(t: NumericType): ArrayStorage | undefined {
  if (t.type !== 'integer') return undefined;
  const lower = t.lower;
  const upper = t.upper;
  if (
    lower === undefined ||
    upper === undefined ||
    !Number.isFinite(lower) ||
    !Number.isFinite(upper)
  )
    return undefined;
  for (const [storage, min, max] of INTEGER_STORAGES)
    if (lower >= min && upper <= max) return storage;
  return undefined;
}
