import { plain, list } from './machine-lists.js';
import { escapeStringLiteral } from '../compute-engine/boxed-expression/ascii-math.js';
import { TEXT_HELPERS as text } from '../compute-engine/compilation/text-runtime.js';
import { digitsOf } from '../compute-engine/numerics/integer-functions.js';
import { SMALL_INTEGER } from '../compute-engine/numerics/numeric.js';

// Keep pattern and flags as data for structural equality. matchAll gives
// each walk its own cursor, including callbacks that reuse the same pattern.
class Pattern {
  readonly flags: string;
  constructor(
    readonly source: string,
    flags: string
  ) {
    if (/[^dimsuv]/.test(flags)) throw new RangeError('Invalid RegExp flags.');
    this.flags = new RegExp(
      source,
      /[uv]/.test(flags) ? flags : flags + 'u'
    ).flags;
  }

  matches(subject: string) {
    return subject.matchAll(new RegExp(this.source, this.flags + 'g'));
  }
}

/** The text of a string inside another value, as the interpreter writes it. */
export function quoted(s: string): string {
  return `"${escapeStringLiteral(s)}"`;
}

type ErrorCode = { code: string; args: unknown[] };
const errorCodeMark = Symbol('ErrorCode');

/** The value of `ErrorCode(code, …args)`: a plain object, so that the result
 * of a program gets a string for each character in it. The mark tells it from
 * a dictionary. */
export function errorCode(code: string, ...args: unknown[]): ErrorCode {
  return Object.defineProperty({ code, args }, errorCodeMark, { value: true });
}

export function isErrorCode(x: unknown): x is ErrorCode {
  return typeof x === 'object' && x !== null && errorCodeMark in x;
}

/** The base of `NumberFrom` as a number: `NaN` for a string that is not
 * entirely digits. */
function radixOf(base: string | number): number {
  if (typeof base === 'string' && !/^[0-9]+$/.test(base.trim())) return NaN;
  return Number(base);
}

/** The operands of the error that the interpreter gives for the call
 * `NumberFrom(s, base)`, which has no value. */
function numberErrorOperands(s: string, base?: string | number): unknown[] {
  const operands = (code: string, detail: string, where: string) => [
    errorCode(code, detail),
    where,
  ];
  const invalid = operands('invalid-number', s, quoted(s));
  if (base === undefined) return invalid;
  const radix = radixOf(base);
  if (!Number.isInteger(radix) || radix < 2 || radix > 36) {
    const written = typeof base === 'string' ? quoted(base) : `${base}`;
    return operands(
      'unexpected-base',
      Number.isNaN(radix) ? written : `${radix}`,
      written
    );
  }
  const numeral = text.trimText(s, undefined, true, true);
  const isDigit = (c: string) => Number.parseInt(c, 36) < radix;
  if (!/^[+-]?[0-9a-z]+$/i.test(numeral)) return invalid;
  const prefix = /^[+-]?0([xb])/i.exec(numeral);
  if (prefix && !isDigit(prefix[1])) return invalid;
  const digits = numeral.replace(/^[+-]/, '');
  const rest = digits.slice([...digits].findIndex((c) => !isDigit(c)));
  return operands('unexpected-digit', rest[0], rest);
}

function capture(value: string | undefined) {
  return value === undefined ? undefined : conditionText(value);
}

function records(subject: string) {
  // A match spanning part of a grapheme has no representable Slice range.
  const boundaries = new Map<number, number>([[0, 1]]);
  let offset = 0;
  for (const c of text.tchars(subject)) {
    offset += c.length;
    boundaries.set(offset, boundaries.size + 1);
  }
  return (m: RegExpExecArray) => {
    const start = boundaries.get(m.index);
    const end = boundaries.get(m.index + m[0].length);
    const span =
      start && end && end > start
        ? { range: Array.from({ length: end - start }, (_, i) => start + i) }
        : {};
    return {
      match: conditionText(m[0]),
      ...span,
      groups: m.slice(1).map(capture),
      names: Object.fromEntries(
        Object.entries(m.groups ?? {}).map(([k, v]) => [k, capture(v)])
      ),
    };
  };
}

type Match = ReturnType<ReturnType<typeof records>>;

function conditionText(x: unknown) {
  return text.ct(plain(x));
}

// Condition inputs at this boundary just as the JavaScript string lane does.
export const machineText = {
  Utf8: (s: string) => Array.from(new TextEncoder().encode(conditionText(s))),
  UnicodeScalars: (s: string) =>
    Array.from(conditionText(s), (c) => c.codePointAt(0)),
  DigitsFrom: (s: string, base = 10) => text.tnumfromb(conditionText(s), base),
  Characters: (s: string) => text.tchars(conditionText(s)),
  CaseFold: (s: string) => text.cfold(conditionText(s)),
  EndsWith: (s: string, suffix: string) =>
    text.seqat(conditionText(s), conditionText(suffix), true),
  TrimStart: (s: string, chars?: string) =>
    text.trimText(
      conditionText(s),
      chars === undefined ? undefined : conditionText(chars),
      true,
      false
    ),
  TrimEnd: (s: string, chars?: string) =>
    text.trimText(
      conditionText(s),
      chars === undefined ? undefined : conditionText(chars),
      false,
      true
    ),
  ToUpperCase: (s: string) => text.tupper(conditionText(s)),
  StartsWith: (s: string, prefix: string) =>
    text.seqat(conditionText(s), conditionText(prefix), false),
  StringCompare: (a: string, b: string) =>
    text.cmpc(conditionText(a), conditionText(b)),
  StringSplit(s: string, separator?: string | Pattern) {
    s = conditionText(s);
    if (separator === undefined) return text.tsplit(s);
    if (!(separator instanceof Pattern))
      return text.tsplitsep(s, conditionText(separator));
    const parts: string[] = [];
    let from = 0;
    for (const m of separator.matches(s)) {
      if (!s.length) return [];
      if (m.index === s.length || m.index + m[0].length === from) continue;
      parts.push(conditionText(s.slice(from, m.index)));
      from = m.index + m[0].length;
    }
    return [...parts, conditionText(s.slice(from))];
  },
  StringJoin(items: string[], separator = '') {
    if (!list(items))
      throw new TypeError(
        'StringJoin expects a list of strings or characters.'
      );
    return text.tjoinl(
      items.map((x) => plain(x) as string),
      conditionText(separator)
    );
  },
  RegExp: (s: string, flags = '') =>
    new Pattern(conditionText(s), conditionText(flags)),
  IsMatch: (s: string, pattern: Pattern) =>
    !pattern.matches(conditionText(s)).next().done,
  StringMatch(s: string, pattern: Pattern) {
    s = conditionText(s);
    const first = pattern.matches(s).next();
    return first.done ? undefined : records(s)(first.value);
  },
  StringMatchAll(s: string, pattern: Pattern) {
    s = conditionText(s);
    return Array.from(pattern.matches(s), records(s));
  },
  StringReplace(
    s: string,
    target: string | Pattern,
    by: string | ((m: Match) => string),
    count?: number
  ) {
    s = conditionText(s);
    const to = plain(by) as typeof by;
    if (!(target instanceof Pattern))
      return text.srep(s, conditionText(target), conditionText(by), count);
    if (
      count !== undefined &&
      (!Number.isInteger(count) || count < 1 || count > SMALL_INTEGER)
    )
      throw new RangeError('Expected a positive replacement count.');
    const record = records(s);
    const out: string[] = [];
    let from = 0;
    let done = 0;
    for (const m of target.matches(s)) {
      out.push(
        s.slice(from, m.index),
        conditionText(typeof to === 'string' ? to : to(record(m)))
      );
      from = m.index + m[0].length;
      if (++done === count) break;
    }
    return conditionText(out.join('') + s.slice(from));
  },
  Slice(value: string | unknown[], start: number | number[], end?: number) {
    if (Array.isArray(start)) {
      const first = start[0];
      if (!start.length || !start.every((x, i) => x === first + i))
        throw new RangeError('Expected an ascending index span.');
      end = start[start.length - 1];
      start = start[0];
    }
    if (
      !Number.isSafeInteger(start) ||
      end === undefined ||
      !Number.isSafeInteger(end)
    )
      throw new RangeError('Expected integer indices.');
    const xs =
      typeof value === 'string' ? text.tchars(conditionText(value)) : value;
    const items = xs.slice(
      start < 0 ? start : Math.max(0, start - 1),
      end < 0 ? Math.max(0, xs.length + end + 1) : end
    );
    return typeof value === 'string' ? conditionText(items.join('')) : items;
  },
  StringFrom(value: number | number[], format = 'unicode-scalars') {
    if (format === 'utf-8' && Array.isArray(value))
      return conditionText(new TextDecoder().decode(new Uint8Array(value)));
    if (format !== 'unicode-scalars')
      throw new TypeError('Expected Unicode scalar values.');
    const codes = Array.isArray(value) ? value : [value];
    return conditionText(
      codes
        .map((n) => {
          if (!Number.isFinite(n))
            throw new TypeError('Expected a code point.');
          return String.fromCodePoint(Math.round(n));
        })
        .join('')
    );
  },
  StringRepeat: (s: string, n: number) => text.trepeat(conditionText(s), n),
  ToLowerCase: (s: string) => text.tlower(conditionText(s)),
  PadStart: (s: string, n: number, pad = ' ') =>
    text.padText(conditionText(s), n, conditionText(pad), true, 'PadStart'),
  PadEnd: (s: string, n: number, pad = ' ') =>
    text.padText(conditionText(s), n, conditionText(pad), false, 'PadEnd'),
  // Intl rounds the decimal spelling of a double, with ties away from
  // zero. Omit a negative sign when the displayed magnitude is zero.
  DecimalString(value: number | number[], digits: number) {
    if (!Number.isInteger(digits) || digits < 0 || digits > 100)
      throw new RangeError('Invalid decimal places.');
    const format = new Intl.NumberFormat('en-US', {
      useGrouping: false,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    function render(x: number) {
      if (!Number.isFinite(x)) throw new TypeError('Expected a finite real.');
      const s = format.format(x);
      return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
    }
    return Array.isArray(value) ? value.map(render) : render(value);
  },
  IntegerString: (n: number, base = 10, width?: number) =>
    width === undefined ? text.tintstr(n, base) : text.tintstrw(n, base, width),
  IntegerDigits(n: number, base = 10, width?: number) {
    if (![n, base, width ?? 0].every(Number.isSafeInteger))
      throw new RangeError('Expected safe integers.');
    const digits = digitsOf(
      BigInt(n),
      BigInt(base),
      width === undefined ? undefined : BigInt(width)
    );
    if (!digits) throw new RangeError('Invalid base or digit count.');
    return digits.map(Number);
  },
  Trim: (s: string, chars?: string) =>
    text.trimText(
      conditionText(s),
      chars === undefined ? undefined : conditionText(chars),
      true,
      true
    ),
  /** The error of a call with no value has as its `cause` the operands of the
   * error of the interpreter, which its text shows. */
  NumberFrom(s: string, base?: string | number) {
    const value = conditionText(s);
    base = plain(base) as typeof base;
    try {
      if (base === undefined) return text.tnumfrom(value);
      return text.tnumfromb(value, radixOf(base));
    } catch (e) {
      if (e instanceof RangeError) e.cause = numberErrorOperands(value, base);
      throw e;
    }
  },
};
