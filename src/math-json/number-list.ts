import type { MathJsonExpression, MathJsonFunctionObject } from './types.js';

/**
 * The numbers of a `List` whose elements all are machine numbers.
 *
 * `values` is shared by the MathJSON node, the boxed list and the records of
 * a document, so it must never be written. It holds no `-0`.
 */
export type NumberListData = {
  readonly values: readonly number[];
  /** Are the elements with an integer value floats? `true` for `[2.0, 0.5]`,
   * `false` for `[2, 0.5]`. An element with a fraction part always is. */
  readonly floats: boolean;
};

/**
 * The length from which a list of numbers is one `NumberListData` instead of
 * an array of MathJSON elements. A short list saves nothing.
 */
export const NUMBER_LIST_MIN_LENGTH = 64;

const numberLists = new WeakMap<object, NumberListData>();

/**
 * The MathJSON expression `{fn: ["List", …]}` of a list of numbers, which
 * holds the numbers in one array.
 *
 * `fn` is a getter: it makes the elements when it is read, so that every
 * reader of MathJSON can read the node. The array it gives is frozen, because
 * a change to it would not change the list. A weak reference keeps it, so
 * that a walk that reads `fn` for each element makes it once and the memory
 * is free after the walk.
 *
 * A copy of the node (`{...node}`, `structuredClone()`, JSON) is an ordinary
 * function object, with the elements and without the shared array.
 *
 * The node keeps `values`: the caller gives an array that nothing writes.
 */
export function numberListExpression(
  data: NumberListData
): MathJsonFunctionObject {
  let elements: WeakRef<MathJsonFunctionObject['fn']> | undefined;
  const node = Object.defineProperty({}, 'fn', {
    enumerable: true,
    configurable: false,
    get: () => {
      let fn = elements?.deref();
      if (fn === undefined) {
        const { values, floats } = data;
        fn = ['List'];
        for (let i = 0; i < values.length; i++)
          fn.push(numberJson(values[i], floats));
        Object.freeze(fn);
        elements = new WeakRef(fn);
      }
      return fn;
    },
  }) as MathJsonFunctionObject;
  numberLists.set(node, data);
  return node;
}

/** The numbers of a node made by `numberListExpression()`, else `undefined`. */
export function numberListData(expr: unknown): NumberListData | undefined {
  return typeof expr === 'object' && expr !== null
    ? numberLists.get(expr)
    : undefined;
}

/** The MathJSON of the element `x` of a list of numbers. Zero is an object,
 * as the LaTeX parser writes it. */
export function numberJson(x: number, floats: boolean): MathJsonExpression {
  if (Number.isInteger(x)) {
    if (floats) return { num: Number.isSafeInteger(x) ? `${x}.0` : String(x) };
    return x === 0 ? { num: '0' } : x;
  }
  if (Number.isNaN(x)) return { num: 'NaN' };
  if (!Number.isFinite(x)) return { num: x > 0 ? '+Infinity' : '-Infinity' };
  return x;
}

/** Do the two lists have the same numbers, of the same kind? */
export function sameNumberList(a: NumberListData, b: NumberListData): boolean {
  if (a === b) return true;
  if (a.floats !== b.floats || a.values.length !== b.values.length)
    return false;
  return (
    a.values === b.values || a.values.every((x, i) => Object.is(x, b.values[i]))
  );
}

/**
 * The machine number that the decimal numeral `num` writes, or `undefined`
 * when a double does not hold it as written: it has more than 15 significant
 * digits, its value is out of the range where 15 digits are kept, or it is an
 * integer that is not safe.
 *
 * `floatInteger` is `true` for a float with an integer value (`2.0`,
 * `1.5e3`): the engine computes with it as a float, and with `2` or `1e3` as
 * an exact integer. A numeral such as `20e-1`, an integer written with a
 * negative exponent, gives `undefined`.
 */
export function plainDouble(
  num: string
): { value: number; floatInteger: boolean } | undefined {
  const m = /^[+-]?(?:(\d+)(\.\d*)?|(\.\d+))(?:[eE]([+-]?\d+))?$/.exec(num);
  if (m === null) return undefined;
  const digits = ((m[1] ?? '') + (m[2] ?? m[3] ?? '').slice(1)).replace(
    /^0+/,
    ''
  );
  if (digits.length > 15) return undefined;
  const value = Number(num);
  const floatInteger = m[2] !== undefined || m[3] !== undefined;
  if (digits.length === 0)
    return m[4]?.startsWith('-') ? undefined : { value: 0, floatInteger };
  const size = Math.abs(value);
  if (size < 1e-290 || size > 1e290) return undefined;
  if (!Number.isInteger(value)) return { value, floatInteger: false };
  if (!Number.isSafeInteger(value) || m[4]?.startsWith('-')) return undefined;
  return { value, floatInteger };
}

/**
 * The numbers of the `List` `["List", …]`, when the list is long enough
 * (`NUMBER_LIST_MIN_LENGTH`) and each element is a plain machine number: a JS
 * number or `{num}` with no other key. `undefined` otherwise, also when the
 * list mixes exact integers and floats with an integer value (`[2, 2.0]`):
 * one flag says the kind of all of them.
 */
export function numberListOfElements(
  list: ReadonlyArray<unknown>
): NumberListData | undefined {
  if (list.length <= NUMBER_LIST_MIN_LENGTH) return undefined;
  const values = new Array<number>(list.length - 1);
  let exact = false;
  let floats = false;
  for (let i = 1; i < list.length; i++) {
    const op = list[i];
    let value: number;
    if (typeof op === 'number') {
      value = op;
      if (!Number.isFinite(op)) return undefined;
      if (Number.isInteger(op)) {
        if (!Number.isSafeInteger(op)) return undefined;
        exact = true;
      }
    } else {
      if (typeof op !== 'object' || op === null || !('num' in op))
        return undefined;
      const { num } = op;
      if (typeof num !== 'string' || Object.keys(op).length !== 1)
        return undefined;
      const plain = plainDouble(num);
      if (plain === undefined) return undefined;
      value = plain.value;
      if (plain.floatInteger) floats = true;
      else if (Number.isInteger(value)) exact = true;
    }
    if (exact && floats) return undefined;
    values[i - 1] = value === 0 ? 0 : value;
  }
  return { values, floats };
}
