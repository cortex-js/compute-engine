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

function capture(value: string | undefined) {
  return value === undefined ? undefined : text.ct(value);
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
      match: text.ct(m[0]),
      ...span,
      groups: m.slice(1).map(capture),
      names: Object.fromEntries(
        Object.entries(m.groups ?? {}).map(([k, v]) => [k, capture(v)])
      ),
    };
  };
}

type Match = ReturnType<ReturnType<typeof records>>;

// The structured target stores a character as its single grapheme string.
// Condition inputs at this boundary just as the JavaScript string lane does.
export const machineText = {
  Utf8: (s: string) => Array.from(new TextEncoder().encode(text.ct(s))),
  UnicodeScalars: (s: string) =>
    Array.from(text.ct(s), (c) => c.codePointAt(0)),
  DigitsFrom: (s: string, base = 10) => text.tnumfromb(text.ct(s), base),
  Characters: (s: string) => text.tchars(text.ct(s)),
  ToUpperCase: (s: string) => text.tupper(text.ct(s)),
  StartsWith: (s: string, prefix: string) =>
    text.seqat(text.ct(s), text.ct(prefix), false),
  StringCompare: (a: string, b: string) => text.cmpc(text.ct(a), text.ct(b)),
  StringSplit(s: string, separator?: string | Pattern) {
    s = text.ct(s);
    if (separator === undefined) return text.tsplit(s);
    if (!(separator instanceof Pattern))
      return text.tsplitsep(s, text.ct(separator));
    const parts: string[] = [];
    let from = 0;
    for (const m of separator.matches(s)) {
      if (!s.length) return [];
      if (m.index === s.length || m.index + m[0].length === from) continue;
      parts.push(text.ct(s.slice(from, m.index)));
      from = m.index + m[0].length;
    }
    return [...parts, text.ct(s.slice(from))];
  },
  StringJoin(items: string[], separator = '') {
    if (!Array.isArray(items) || '_tuple' in items)
      throw new TypeError(
        'StringJoin expects a list of strings or characters.'
      );
    return text.tjoinl(items, text.ct(separator));
  },
  RegExp: (s: string, flags = '') => new Pattern(text.ct(s), text.ct(flags)),
  IsMatch: (s: string, pattern: Pattern) =>
    !pattern.matches(text.ct(s)).next().done,
  StringMatch(s: string, pattern: Pattern) {
    s = text.ct(s);
    const first = pattern.matches(s).next();
    return first.done ? undefined : records(s)(first.value);
  },
  StringMatchAll(s: string, pattern: Pattern) {
    s = text.ct(s);
    return Array.from(pattern.matches(s), records(s));
  },
  StringReplace(
    s: string,
    target: string | Pattern,
    by: string | ((m: Match) => string),
    count?: number
  ) {
    s = text.ct(s);
    if (!(target instanceof Pattern))
      return text.srep(s, text.ct(target), text.ct(by), count);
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
        text.ct(typeof by === 'string' ? by : by(record(m)))
      );
      from = m.index + m[0].length;
      if (++done === count) break;
    }
    return text.ct(out.join('') + s.slice(from));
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
    const xs = typeof value === 'string' ? text.tchars(text.ct(value)) : value;
    const items = xs.slice(
      start < 0 ? start : Math.max(0, start - 1),
      end < 0 ? Math.max(0, xs.length + end + 1) : end
    );
    return typeof value === 'string' ? text.ct(items.join('')) : items;
  },
  StringFrom(value: number | number[], format = 'unicode-scalars') {
    if (format === 'utf-8' && Array.isArray(value))
      return text.ct(new TextDecoder().decode(new Uint8Array(value)));
    if (format !== 'unicode-scalars')
      throw new TypeError('Expected Unicode scalar values.');
    const codes = Array.isArray(value) ? value : [value];
    return text.ct(
      codes
        .map((n) => {
          if (!Number.isFinite(n))
            throw new TypeError('Expected a code point.');
          return String.fromCodePoint(Math.round(n));
        })
        .join('')
    );
  },
  StringRepeat: (s: string, n: number) => text.trepeat(text.ct(s), n),
  ToLowerCase: (s: string) => text.tlower(text.ct(s)),
  PadStart: (s: string, n: number, pad = ' ') =>
    text.padText(text.ct(s), n, text.ct(pad), true, 'PadStart'),
  PadEnd: (s: string, n: number, pad = ' ') =>
    text.padText(text.ct(s), n, text.ct(pad), false, 'PadEnd'),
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
      text.ct(s),
      chars === undefined ? undefined : text.ct(chars),
      true,
      true
    ),
  NumberFrom(s: string, base?: string | number) {
    const value = text.ct(s);
    if (base === undefined) return text.tnumfrom(value);
    if (typeof base === 'string') {
      if (!/^[0-9]+$/.test(base.trim())) throw new RangeError('Invalid base.');
      base = Number(base);
    }
    return text.tnumfromb(value, base);
  },
};
