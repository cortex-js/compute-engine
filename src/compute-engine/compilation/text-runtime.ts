/**
 * The helpers of the string lane of the IR compiler (`_SYS.<name>`, spelled
 * in `ir/print-js.ts`; CE-1530). Each is the interpreter's algorithm of
 * `library/core.ts` (or `library/collections.ts`) on the same text, over
 * grapheme clusters (`splitGraphemeClusters()`, the segmentation of the
 * interpreter), and each result is conditioned as `engine.string()`
 * conditions a string: NFC, then a lone surrogate replaced with U+FFFD.
 *
 * Every string value of compiled code is conditioned: an input by `ct`
 * (`text.in`), a literal by the engine, a result here. So the helpers read
 * their operands as they are, except the elements of an input list of
 * strings, which the entry passes as the host gave them: each read of an
 * element (`tel`, `tat`), `tjoinl`, `tindex` and `tord` condition them
 * (CE-1556, CE-1574).
 *
 * An operand that the interpreter answers with an error value (a negative
 * or too large count, an empty pad or target) throws a `RangeError` that
 * names the operator and the rule (the caveats of compiled code).
 */

import { splitGraphemeClusters } from '../../common/grapheme-splitter.js';
import { toWellFormedString } from '../../common/well-formed-string.js';
import { SMALL_INTEGER } from '../numerics/numeric.js';

/** `s` as the engine stores a string (the `BoxedString` constructor). */
export function condition(s: string): string {
  return toWellFormedString(s.normalize());
}

/** An in-range element can be a missing dictionary lookup. */
function textElement(
  l: readonly (string | undefined)[],
  k: number
): string | undefined {
  const x = l[k];
  return x === undefined ? x : condition(x);
}

/** The Unicode White_Space set of `Trim` (`UNICODE_WHITESPACE_CHARACTER` of
 *  `library/core.ts`), as a test of one character. */
const WHITESPACE =
  /^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/;

/** A run of the same set, the separator of `StringSplit(s)`
 *  (`UNICODE_WHITESPACE` of `library/core.ts`). */
const WHITESPACE_RUN = new RegExp(WHITESPACE.source.slice(1, -1));

/** A decimal numeral of `NumberFrom(s)` (`NUMBER_FROM_DECIMAL` of
 *  `library/core.ts`). */
const NUMERAL = /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

/** A count that the interpreter reads with `asSmallInteger()`: an integer
 *  from `min` to `SMALL_INTEGER`, else its error value (a throw here). */
function domi(n: number, min: number, message: string): number {
  if (!Number.isInteger(n) || n < min || n > SMALL_INTEGER)
    throw new RangeError(message);
  return n;
}

/** A string that must not be empty. */
function doms(s: string, message: string): string {
  if (s === '') throw new RangeError(message);
  return s;
}

/** `TrimStart`, `TrimEnd` and `Trim` (`trimClusters()`): the characters of
 *  `set` (whitespace when `undefined`) removed at the start and/or the end. */
function trimText(
  s: string,
  set: string | undefined,
  start: boolean,
  end: boolean
): string {
  const cs = splitGraphemeClusters(s);
  const members = set === undefined ? undefined : splitGraphemeClusters(set);
  const strip = (c: string) =>
    members === undefined ? WHITESPACE.test(c) : members.includes(c);
  let i = 0;
  let j = cs.length;
  if (start) while (i < j && strip(cs[i])) i += 1;
  if (end) while (j > i && strip(cs[j - 1])) j -= 1;
  return condition(cs.slice(i, j).join(''));
}

/** `PadStart` and `PadEnd` (`padClusters()`). */
function padText(
  s: string,
  n: number,
  pad: string,
  atStart: boolean,
  head: string
): string {
  domi(n, 0, `\`${head}\`: n must be a non-negative integer`);
  doms(pad, `\`${head}\`: the padding must not be empty`);
  const cs = splitGraphemeClusters(s);
  if (cs.length >= n) return s;
  const ps = splitGraphemeClusters(pad);
  const fill: string[] = [];
  for (let i = 0; i < n - cs.length; i += 1) fill.push(ps[i % ps.length]);
  return condition(atStart ? fill.join('') + s : s + fill.join(''));
}

/** `StringReplace` of a string target (its literal-target arm): at most
 *  `limit` non-overlapping occurrences, left to right, over the clusters of
 *  the subject; the replacement is never scanned again. */
function srep(s: string, target: string, by: string, limit: number): string {
  doms(target, '`StringReplace`: the target must not be empty');
  const subject = splitGraphemeClusters(s);
  const needle = splitGraphemeClusters(target);
  const out: string[] = [];
  let i = 0;
  let done = 0;
  while (i < subject.length) {
    if (
      done < limit &&
      i + needle.length <= subject.length &&
      needle.every((c, k) => subject[i + k] === c)
    ) {
      out.push(by);
      i += needle.length;
      done += 1;
    } else {
      out.push(subject[i]);
      i += 1;
    }
  }
  return condition(out.join(''));
}

/** Whether the clusters of `p` are those of `s` at the start (`end` false)
 *  or at the end (`StartsWith`, `EndsWith`; an empty `p` is true). */
function seqat(s: string, p: string, end: boolean): boolean {
  const cs = splitGraphemeClusters(s);
  const ps = splitGraphemeClusters(p);
  if (ps.length > cs.length) return false;
  const off = end ? cs.length - ps.length : 0;
  return ps.every((c, k) => cs[off + k] === c);
}

export const TEXT_HELPERS = {
  /** The read of a string input: conditioned as the engine boxes it. */
  ct: (x: unknown): string => {
    if (typeof x !== 'string')
      throw new TypeError(`expected a string input, got ${typeof x}`);
    return condition(x);
  },
  /** The number of characters (`Length` of a string). */
  tlength: (s: string): number => splitGraphemeClusters(s).length,
  tupper: (s: string): string => condition(s.toUpperCase()),
  tlower: (s: string): string => condition(s.toLowerCase()),
  /** `CaseFold`: upper then lower case, the final sigma made medial. */
  cfold: (s: string): string =>
    condition(s.toUpperCase().toLowerCase().replace(/ς/g, 'σ')),
  trimText,
  padText,
  /** `StringRepeat(s, n)`. */
  trepeat: (s: string, n: number): string =>
    condition(
      s.repeat(domi(n, 0, '`StringRepeat`: n must be a non-negative integer'))
    ),
  srep: (s: string, target: string, by: string, n?: number): string =>
    srep(
      s,
      target,
      by,
      n === undefined
        ? Infinity
        : domi(n, 1, '`StringReplace`: count must be a positive integer')
    ),
  /** `StringReplace` of a literal pattern (`replaceByPattern()` of
   *  `library/regexp.ts`): `pattern` is the host flags, `/`, the source. */
  rerep: (s: string, pattern: string, by: string, n?: number): string => {
    const limit =
      n === undefined
        ? Infinity
        : domi(n, 1, '`StringReplace`: count must be a positive integer');
    const k = pattern.indexOf('/');
    const flags = pattern.slice(0, k);
    const re = new RegExp(
      pattern.slice(k + 1),
      flags.includes('g') ? flags : `${flags}g`
    );
    const out: string[] = [];
    let from = 0;
    let done = 0;
    for (;;) {
      if (done >= limit) break;
      const m = re.exec(s);
      if (m === null) break;
      out.push(s.slice(from, m.index), by);
      from = m.index + m[0].length;
      done += 1;
      if (m[0].length === 0) {
        // Past the code point at the match (`codePointWidthAt()`).
        const step = (s.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1;
        out.push(s.slice(from, from + step));
        from += step;
        re.lastIndex += step;
        if (re.lastIndex > s.length) break;
      }
    }
    out.push(s.slice(from));
    return condition(out.join(''));
  },
  seqat,
  /** `StringCompare`: the Unicode scalar sequences of `a` and `b`, code
   *  point by code point (`compareScalarSequences()`). */
  cmpc: (a: string, b: string): number => {
    const sa = Array.from(a, (c) => c.codePointAt(0)!);
    const sb = Array.from(b, (c) => c.codePointAt(0)!);
    const n = Math.min(sa.length, sb.length);
    for (let i = 0; i < n; i++)
      if (sa[i] !== sb[i]) return sa[i] < sb[i] ? -1 : 1;
    return sa.length === sb.length ? 0 : sa.length < sb.length ? -1 : 1;
  },
  /** The order of two strings: by UTF-16 code units, the interpreter's `<`
   *  of two strings (`cmp()` of `boxed-expression/compare.ts`; CE-1574). */
  cmpu: (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0),
  /** First one-based match, or zero. Condition only the prefix read. */
  tindex: (l: readonly string[], needle: string): number => {
    for (let i = 0; i < l.length; i++)
      if (textElement(l, i) === needle) return i + 1;
    return 0;
  },
  /** `Sort` of a list of strings, or of characters (`points`): the indices
   *  from 0 of the elements, each conditioned, in the order of `cmpu`, or of
   *  `cmpc`; stable, as the interpreter's sort (CE-1574). */
  tord: (l: readonly string[], points: boolean): number[] => {
    const xs = l.map(condition);
    const order = points ? TEXT_HELPERS.cmpc : TEXT_HELPERS.cmpu;
    return Array.from(xs, (_, i) => i).sort((i, j) => order(xs[i], xs[j]));
  },
  /** `String(x)` of a number `x` (CE-2080): the interpreter's text of a
   *  machine number or an integer (`toString()` of a `BoxedNumber`), which
   *  is the JavaScript text of the double except for the infinities. */
  tnum: (x: number): string =>
    x === Infinity ? '+oo' : x === -Infinity ? '-oo' : String(x),
  /** `String(a, b)`: the two texts joined. */
  tconcat: (a: string, b: string): string => condition(a + b),
  /** `Characters(s)`, `GraphemeClusters(s)`: the clusters of `s`, each
   *  conditioned as a `BoxedCharacter` (CE-1548). */
  tchars: (s: string): string[] => splitGraphemeClusters(s).map(condition),
  /** `StringSplit(s)` (CE-233): the parts of `s` between runs of Unicode
   *  White_Space, the empty ones dropped. */
  tsplit: (s: string): string[] =>
    s
      .split(WHITESPACE_RUN)
      .filter((p) => p.length > 0)
      .map(condition),
  /** `StringSplit(s, sep)`: the parts of `s` between the occurrences of
   *  `sep`, the empty ones kept; the clusters of `s` when `sep` is empty. */
  tsplitsep: (s: string, sep: string): string[] =>
    (sep === '' ? splitGraphemeClusters(s) : s.split(sep)).map(condition),
  /** `UnicodeScalars(s)`: the code points of `s`, which is conditioned (no
   *  lone surrogate). */
  tscalars: (s: string): number[] => Array.from(s, (c) => c.codePointAt(0)!),
  /** `IntegerString(n, base)` of a safe integer `n` and a base from 2 to
   *  36: the digits of `n` in `base`, with its sign. Another operand is an
   *  error value of the interpreter, or (beyond the safe integer range) the
   *  text of a double that need not be the integer it stands for. */
  tintstr: (n: number, base: number): string => {
    if (!Number.isSafeInteger(n))
      throw new RangeError(
        `\`IntegerString\`: ${String(n)} is not an integer of the safe range of compiled code`
      );
    if (!Number.isInteger(base) || base < 2 || base > 36)
      throw new RangeError('`IntegerString`: a base from 2 to 36');
    return n.toString(base);
  },
  /** `IntegerString(n, base, length)`: the digits of `|n|`, padded on the
   *  left with zeros or cut to the last `length`, after the sign of a
   *  negative `n`. A length that is not an integer from 0 to 1,000,000, for
   *  which the interpreter leaves the call unevaluated, throws. */
  tintstrw: (n: number, base: number, length: number): string => {
    if (!Number.isInteger(length) || length < 0 || length > 1_000_000)
      throw new RangeError('`IntegerString`: a length from 0 to 1,000,000');
    const digits = TEXT_HELPERS.tintstr(Math.abs(n), base);
    return (
      (n < 0 ? '-' : '') +
      (digits.length >= length
        ? digits.slice(digits.length - length)
        : digits.padStart(length, '0'))
    );
  },
  /** `NumberFrom(s)`: the double of the decimal numeral `s`, or of one of
   *  `oo`, `+oo`, `-oo`, `NaN`, `Indeterminate`, with Unicode White_Space
   *  around it. Other text is an error value of the interpreter. */
  tnumfrom: (s: string): number => {
    const t = trimText(s, undefined, true, true);
    if (t === 'NaN' || t === 'Indeterminate') return NaN;
    if (t === 'oo' || t === '+oo') return Infinity;
    if (t === '-oo') return -Infinity;
    if (!NUMERAL.test(t))
      throw new RangeError(`\`NumberFrom\`: "${s}" is not a numeral`);
    return Number(t);
  },
  /** `NumberFrom(s, base)` of a base from 2 to 36: the integer of the
   *  numeral `s` of that base, with an optional sign. Other text, and
   *  another base, are error values of the interpreter. A `0x` or `0b`
   *  prefix is refused, as by the interpreter, where its letter is not a
   *  digit of the base. */
  tnumfromb: (s: string, base: number): number => {
    if (!Number.isInteger(base) || base < 2 || base > 36)
      throw new RangeError('`NumberFrom`: a base from 2 to 36');
    const t = trimText(s, undefined, true, true);
    if (!/^[+-]?[0-9a-zA-Z]+$/.test(t))
      throw new RangeError(`\`NumberFrom\`: "${s}" is not a numeral`);
    let value = 0;
    for (const c of t.replace(/^[+-]/, '')) {
      const d = Number.parseInt(c, 36);
      if (d >= base)
        throw new RangeError(
          `\`NumberFrom\`: "${c}" is not a digit of the base ${base}`
        );
      value = value * base + d;
    }
    return t.startsWith('-') ? -value : value;
  },
  /** `StringJoin(l, sep)` of a list of strings: each element conditioned
   *  as the engine boxes it, then joined. An input list is read here only,
   *  so its elements are conditioned here and not at the entry. */
  tjoinl: (l: readonly string[], sep: string): string =>
    condition(l.map(condition).join(sep)),
  /** Join selected positions without building an intermediate text list. */
  tjoinAt: (l: readonly string[], indexes: ArrayLike<number>): string => {
    let result = '';
    for (let k = 0; k < indexes.length; k++) {
      const x = TEXT_HELPERS.tat(l, indexes[k]);
      if (x === undefined) throw new RangeError('Missing text element.');
      result += x;
    }
    return condition(result);
  },
  /** The element of a list of strings at `k` from 0 (`text.elem`, in range
   *  where the lowering puts it), conditioned (CE-1556). */
  tel: textElement,
  /** `At(l, i)` of a list of strings: from 1, from the end when negative,
   *  conditioned; `undefined` for an index that is 0, not an integer or out
   *  of range (the interpreter's `Missing`). */
  tat: (l: readonly (string | undefined)[], i: number): string | undefined => {
    const k = i > 0 ? i - 1 : l.length + i;
    return Number.isInteger(i) && i !== 0 && k >= 0 && k < l.length
      ? textElement(l, k)
      : undefined;
  },
};
