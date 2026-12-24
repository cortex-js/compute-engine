/**
 * The lowering of the text operators that is their own (README, "The
 * string lane"; CE-1530): the operands out of their domain, which decline,
 * `String` of an operand that is not text, which declines, `StringReplace`
 * of a literal pattern, `Characters` and `ColorToString` (CE-1548). The
 * other text operators are rows of `operators.ts`, applied by the walk of
 * `lower.ts`.
 */

import type { Expression } from '../../global-types.js';
import {
  isFunction,
  isNumber,
  isString,
} from '../../boxed-expression/type-guards.js';
import { SMALL_INTEGER } from '../../numerics/numeric.js';
import { isSubtype } from '../../../common/type/subtype.js';
import type { Type } from '../../../common/type/types.js';
import { isLibraryLowering } from '../../library-shadowing.js';
import { COLOR_STRING_FORMATS } from '../../numerics/color-conversion.js';
import { decline, type Fn, type Lowering } from './lower-context.js';
import {
  argsOf,
  regionsOf,
  SEVERAL_SPACES,
  type Instr,
  type Region,
  type V,
} from './ir.js';
import type { OperatorRow } from './operators.js';

/** Every read of a parameter or a value derived from it, including
 *  captures in nested regions. A yield can forward the value unchecked. */
export function readsOnly(
  body: Region,
  values: ReadonlySet<V>,
  accepts: (i: Instr, k: number) => boolean
): boolean {
  const safe = (r: Region): boolean =>
    !r.yields.some((v) => values.has(v)) &&
    r.body.every(
      (i) =>
        argsOf(i).every((v, k) => !values.has(v) || accepts(i, k)) &&
        regionsOf(i).every(safe)
    );
  return safe(body);
}

/** A search compares its needle as text without dereferencing it. */
export const searchNeedle = (i: Instr, k: number): boolean =>
  i.k === 'op' && i.op === 'text.indexOf' && k === 1;

/** The operations that read a list of strings: its uses that compiled
 *  code admits besides the result (`stringListRefusal()` of `index.ts`).
 *  Each reads the list as its first operand and conditions each element
 *  that it reads: `StringJoin`, an element from 0 in range (`text.elem`,
 *  the reads of `Map`, `Filter`, `Count`, …) and `At` (`text.at`, from 1,
 *  `undefined` out of range, read by a discharge, search or result, and
 *  also by equality or inequality for a character read from `text.chars`),
 *  the first match of `IndexOf`, and the order of `Sort`
 *  (`text.ordering`, CE-1574). */
export const TEXT_LIST_READS: readonly string[] = Object.freeze([
  'text.joinl',
  'text.joinl.sep',
  'text.joinl.read',
  'text.joinl.sep.read',
  'text.joinl.at',
  'text.elem',
  'text.at',
  'text.indexOf',
  'text.ordering',
  'text.ordering.cp',
]);

/** The order of text values of the static types `types` (CE-1574), as
 *  `cmp()` of `boxed-expression/compare.ts` orders them: by code points
 *  (`points`) when each is a character, by UTF-16 code units (`units`)
 *  when each is a string. A character against a string (by code points
 *  against a string of one character, undecided against a longer one) and
 *  a type that admits both are `undefined`: compiled code holds both as
 *  JavaScript strings, so the static type alone picks the order. */
export function textOrder(
  types: readonly Type[]
): 'points' | 'units' | undefined {
  if (types.every((t) => isSubtype(t, 'character'))) return 'points';
  if (types.every((t) => isSubtype(t, 'string'))) return 'units';
  return undefined;
}

/** The regions that make a list of strings besides a `list` instruction:
 *  `Characters`, `StringSplit` and the builds and filters of the list
 *  operators, whose elements are reads of `TEXT_LIST_READS` or present
 *  strings (CE-1556). */
export const TEXT_LIST_MAKERS: readonly string[] = Object.freeze([
  'text.chars',
  'text.split',
  'text.split.sep',
  'build',
  'filter',
]);

const TEXT_TYPE: Type = { kind: 'union', types: ['character', 'string'] };

/** A static type of text: a string, a character, or either (a block local
 *  that first holds a character is typed `character | string`). */
export const isText = (x: Expression): boolean =>
  isSubtype(x.type.type, TEXT_TYPE);

/** A row of a string result, or of a string operand when an operand of
 *  `e` is text (`Equal` of two numbers is not text). A node of one is never
 *  evaluated at compile time (`closedValue()` of `lower.ts`): `N()` gives
 *  the decimal text of a number (`String(1/3)`), where the interpreter
 *  gives its exact text. */
export const isTextRow = (r: OperatorRow | undefined, e: Fn): boolean =>
  r?.signatures.some(
    ([a, out]) =>
      out === 'string' || (a.includes('string') && e.ops.some(isText))
  ) === true;

/** The operands of a text operator whose value out of a domain is an error
 *  value of the interpreter: a count of at least that many (and at most
 *  `SMALL_INTEGER`), or a string that is not empty. A literal out of it,
 *  or an operand that the engine proves out of it, declines (a known-bad
 *  call does not compile, user ruling 2026-08-16); the helper throws for
 *  another (`text-runtime.ts`). */
// prettier-ignore
const TEXT_DOMAINS: Readonly<Record<string, [number, number | 'text'][]>> = {
  StringRepeat: [[1, 0]],
  PadStart: [[1, 0], [2, 'text']],
  PadEnd: [[1, 0], [2, 'text']],
  StringReplace: [[1, 'text'], [3, 1]],
};

/** Decline `e` when an operand of its text operator is out of its domain
 *  (`TEXT_DOMAINS`). */
export function checkTextDomains(e: Fn): void {
  // A list that may hold a value that is not text (`list<integer |
  // string>`, admitted by the signature), or a list with no known end:
  // the interpreter gives an error or leaves the call unevaluated.
  if (
    e.operator === 'StringJoin' &&
    e.nops > 0 &&
    !isSubtype(e.ops[0].type.type, 'list<string | character>')
  )
    decline(e, '`StringJoin` of an operand that is not a list of strings');
  for (const [i, d] of TEXT_DOMAINS[e.operator] ?? []) {
    const x = e.ops[i];
    if (
      x !== undefined &&
      (d === 'text'
        ? x.isEmptyCollection === true
        : isNumber(x)
          ? !(Number.isInteger(x.re) && x.im === 0) ||
            x.re < d ||
            x.re > SMALL_INTEGER
          : (d > 0 ? x.isPositive : x.isNonNegative) === false)
    )
      decline(e, `\`${e.operator}\` of an operand out of its domain`);
  }
}

/** The bit in `String(Floor(m / 2^k) % 2)` (toBits). The quotient's
 *  type admits infinity, so the remainder has type real | nan. Read the
 *  actual operations and reuse both integer operands. A right shift keeps
 *  the sign bit even where 2^k would overflow. For k < 0 the quotient is
 *  an even integer, so shifting left once suffices. */
function binaryDigit(
  x: Expression,
  v: V,
  { b, apply }: { b: Lowering['b']; apply: (op: string, args: V[]) => V }
): V | undefined {
  const mod = b.defs.get(v);
  if (mod?.op !== 'mod.int' || b.constants.get(mod.args[1]) !== 2) return;
  const floor = b.defs.get(mod.args[0]);
  if (floor?.op !== 'floor') return;
  const div = b.defs.get(floor.args[0]);
  if (div?.op !== 'div') return;
  const pow = b.defs.get(div.args[1]);
  if (pow?.op !== 'pow' || b.constants.get(pow.args[0]) !== 2) return;

  if (!isFunction(x, 'Mod') || x.nops !== 2 || !isFunction(x.op1, 'Floor'))
    return;
  const q = x.op1.op1;
  if (
    !isFunction(q, 'Divide') ||
    !isFunction(q.op2, 'Power') ||
    !isNumber(q.op2.op1) ||
    !q.op2.op1.isSame(2) ||
    !isSubtype(q.op1.type.type, 'integer') ||
    !isSubtype(q.op2.op2.type.type, 'integer')
  )
    return;
  const shift = apply('max', [pow.args[1], b.constant(-1, 'integer')]);
  const n = apply('rbitshiftright', [div.args[0], shift]);
  return apply('mod', [n, mod.args[1]]);
}

/** A literal amount whose scaled value is already an integer on
 *  both sides. In particular, 1.005 * 100 is not such a product.
 *  Below 2^52 the error in division by k is less than 1/k, the
 *  minimum gap between a nonintegral quotient and the next integer. */
export function exactScale(x: Expression, k: number): boolean {
  if (!isNumber(x) || x.im !== 0) return false;
  const scaled = Math.abs(x.re) * k;
  return (
    Number.isInteger(scaled) &&
    scaled < 2 ** 52 &&
    x.abs().mul(k).isSame(scaled)
  );
}

/** The integer and fractional parts of a scaled amount. Follow the IR
 *  through local bindings without evaluating any operand again. */
function scaledPart(
  v: V,
  b: Lowering['b'],
  frames: Lowering['frames']
): boolean {
  const op = b.defs.get(v);
  const part = op?.op === 'floor' ? b.defs.get(op.args[0]) : op;
  if (!part || part.op !== (op?.op === 'floor' ? 'div.q' : 'mod.int'))
    return false;
  const k = b.constants.get(part.args[1]);
  if (typeof k !== 'number' || !Number.isSafeInteger(k) || k <= 0) return false;
  const round = b.defs.get(part.args[0]);
  if (round?.op !== 'round') return false;
  const mul = b.defs.get(round.args[0]);
  if (
    (mul?.op !== 'mul' && mul?.op !== 'mul.int') ||
    mul.args.length !== 2 ||
    mul.args[0] !== part.args[1]
  )
    return false;
  const abs = b.defs.get(mul.args[1]);
  if (abs?.op !== 'abs' && abs?.op !== 'abs.int') return false;
  for (const frame of frames)
    for (const { numericLiteral: proof } of frame.names.values()) {
      if (!proof || proof.parameter !== abs.args[0]) continue;
      // A search may already have accepted other literal arguments
      // through a back edge without checking their scaled values.
      if (proof.search || !proof.argument || !exactScale(proof.argument, k))
        return false;
      (proof.scales ??= new Set()).add(k);
      return true;
    }
  return false;
}

/** `String(a, b, …)` (CE-2080): the texts of its operands, joined by the
 *  rows of `String`. A text operand is its text. A number literal is the
 *  interpreter's text of it, a constant (`toString()`: `"1/3"`). An
 *  integer (by static type, `scaledPart` or `binaryDigit`) or an input that the
 *  host gives as a number (`isInput`, a parameter of the entry) is the text
 *  of its double (`text.num`), the interpreter's text of the integer or
 *  of the machine number that the host gives. Another number declines: the
 *  interpreter keeps an exact value that is not an integer, and writes it
 *  as a fraction or a radical (`"\(t / 1000)"` is `"2/125"` at `t = 16`).
 *  An operand of another type, and a list, decline too. */
export function stringOf(
  e: Fn,
  cx: {
    b: Lowering['b'];
    frames: Lowering['frames'];
    numbers: boolean;
    /** Numbers are held as `bigint`: a value of the integer lane is an exact integer. */
    exact: boolean;
    value: (x: Expression) => V;
    /** The lane of `v`, `undefined` for a list. */
    lane: (v: V) => string | undefined;
    /** `v` is an input that the host gives: a parameter of the entry
     *  that does not hold the value of a variable of the engine. */
    isInput: (v: V) => boolean;
    integerField: (v: V) => boolean;
    text: (s: string) => V;
    apply: (op: string, args: V[]) => V;
  }
): V[] {
  return e.ops.map((x) => {
    if (isText(x)) {
      const v = cx.value(x);
      // String(Missing) spells “missing”, including in interpolation.
      return cx.b.defs.get(v)?.op === 'text.at'
        ? cx.apply('text.render', [v])
        : v;
    }
    const refuse = () =>
      decline(
        e,
        'String of an operand that is not a string, an integer or a number input'
      );
    if (!cx.numbers) refuse();
    if (isNumber(x)) return cx.text(x.toString());
    const v = cx.value(x);
    const lane = cx.lane(v);
    // A call can prove a scalar string for an unannotated parameter.
    if (lane === 'string') return v;
    if (
      (lane === 'integer' || lane === 'real') &&
      (isSubtype(x.type.type, 'integer') ||
        cx.isInput(v) ||
        cx.exact ||
        cx.integerField(v))
    )
      return cx.apply('text.num', [v]);
    if (lane === 'integer') {
      // An integer dictionary lookup can be absent. Only format the
      // result after its own NaN test selects an integer fallback.
      const choice = cx.b.producers.get(v);
      if (choice?.k === 'if' && choice.outs.length === 1) {
        const test = cx.b.defs.get(choice.cond);
        const found = choice.else.yields[0];
        if (
          test?.op === 'isnan' &&
          test.args[0] === found &&
          cx.b.defs.get(found)?.op === 'lookup.integer' &&
          Number.isSafeInteger(cx.b.constants.get(choice.then.yields[0]))
        )
          return cx.apply('text.num', [v]);
      }
      // An offset computed by integer addition keeps the integer lane
      // even when the boxed expression has type number.
      const op = cx.b.defs.get(v);
      if (op?.op === 'add.int') {
        const base = op.args.find((a) => !cx.b.constants.has(a));
        if (base !== undefined && op.args.some((a) => cx.b.constants.has(a))) {
          for (const frame of cx.frames)
            for (const binding of frame.names.values())
              if (
                binding.v === base &&
                binding.role === 'local' &&
                binding.lane === 'integer'
              )
                return cx.apply('text.num', [v]);
        }
      }
      // Map reads an element in range. A list carried by a loop has
      // checked the element lane at initialization and on every write.
      if (op?.op === 'elem') {
        const source = cx.b.defs.get(op.args[0]);
        if (source?.op === 'variant.field' || source?.op === 'variant.value')
          return cx.apply('text.num', [v]);
        if (
          cx.frames.some((frame) =>
            [...frame.names.values()].some(
              (binding) =>
                binding.v === op.args[0] &&
                binding.lane === 'integer' &&
                binding.whole !== undefined &&
                !binding.whole.widen
            )
          )
        ) {
          // A missing operand can arrive as NaN from an indexed read.
          // The interpreter rejects it in a list of integers.
          const absent = cx.apply('isnan', [v]);
          return cx.apply('text.num', [cx.apply('present', [absent, v])]);
        }
      }
      if (scaledPart(v, cx.b, cx.frames)) return cx.apply('text.num', [v]);
      const bit = binaryDigit(x, v, cx);
      if (bit !== undefined) return cx.apply('text.num', [bit]);
    }
    return refuse();
  });
}

/** `StringReplace(s, RegExp(source, flags), r, count?)` of a literal
 *  pattern: the row `text.rerep` of one string constant, its host flags
 *  (`u` added, as `hostFlags()` of `library/regexp.ts`), `/`, its source;
 *  `undefined` for a target that is not a `RegExp`. */
export function patternReplace(
  e: Fn,
  cx: {
    text: (s: string) => V;
    scalar: (x: Expression) => V;
    apply: (op: string, args: V[]) => V;
  }
): V | undefined {
  const re = e.ops[1];
  if (!isFunction(re, 'RegExp') || e.nops < 3) return undefined;
  if (!isLibraryLowering(re as never, 'RegExp'))
    decline(e, '`StringReplace` of a RegExp that is not the library operator');
  const [src, flags] = re.ops;
  const f =
    flags === undefined ? '' : isString(flags) ? flags.string : undefined;
  if (!isString(src) || f === undefined || re.nops > 2)
    decline(e, '`StringReplace` of a pattern that is not a literal');
  const pattern = cx.text(`${/[uv]/.test(f) ? f : `${f}u`}/${src.string}`);
  return cx.apply(
    `text.rerep${e.nops === 4 ? '.count' : ''}`,
    e.ops.map((x, i) => (i === 1 ? pattern : cx.scalar(x)))
  );
}

/** `Characters(s)`, `GraphemeClusters(s)` and the source of `At(s, i)`: the region
 *  `text.chars`, whose list result has the count of the clusters as its
 *  length. */
export function characters(e: Fn, cx: Lowering): V {
  if (e.operator !== 'At' && (e.nops !== 1 || !isText(e.ops[0])))
    decline(e, `\`${e.operator}\` of an operand that is not a string`);
  return textClusters(e, e.ops[0], cx);
}

/** Membership also reads a string as a collection of grapheme clusters. */
export function textClusters(e: Fn, source: Expression, cx: Lowering): V {
  const s = cx.scalar(source);
  if (cx.type(s).lane !== 'string')
    decline(e, `\`${e.operator}\` of an operand that is not a string`);
  return cx.region('text.chars', [s], [], () => [], e)[1];
}

/** `UnicodeScalars(s)` and `StringSplit(s)`, `StringSplit(s, sep)` of
 *  strings `s` and `sep` (CE-233): the regions `text.scalars`, `text.split`
 *  and `text.split.sep`, whose list result has its count as its length. A
 *  pattern separator (`RegExp`) declines. */
export function textList(e: Fn, cx: Lowering): V {
  const n = e.operator === 'StringSplit' ? 2 : 1;
  if (e.nops < 1 || e.nops > n || !e.ops.every(isText))
    decline(e, `\`${e.operator}\` of an operand that is not a string`);
  const args = e.ops.map((x) => cx.scalar(x));
  if (args.some((v) => cx.type(v).lane !== 'string'))
    decline(e, `\`${e.operator}\` of an operand that is not a string`);
  const op =
    e.operator === 'UnicodeScalars'
      ? 'text.scalars'
      : e.nops === 2
        ? 'text.split.sep'
        : 'text.split';
  return cx.region(op, args, [], () => [], e)[1];
}

/** `ColorToString(c, f)` of a format `f` that is absent (`hex`) or a
 *  string literal of `COLOR_STRING_FORMATS`, read without case, and a
 *  colour `c` of which `channels()` gives the space, the three channels
 *  and the alpha that the interpreter formats: the row
 *  `colortostring.<space>.<f>`. A
 *  string operand, another format and another colour decline. */
export function colorToString(
  e: Fn,
  cx: {
    channels: (x: Expression) => [string, V[]] | undefined;
    apply: (op: string, args: V[]) => V;
  }
): V {
  const [c, f] = e.ops;
  const format =
    f === undefined ? 'hex' : isString(f) ? f.string.toLowerCase() : undefined;
  if (e.nops < 1 || e.nops > 2 || format === undefined)
    decline(e, '`ColorToString` of a format that is not a string literal');
  if (!COLOR_STRING_FORMATS.includes(format))
    decline(e, `\`ColorToString\` of \`"${format}"\`, which is not a format`);
  if (isText(c)) decline(e, '`ColorToString` of a string');
  const read = cx.channels(c);
  if (read === undefined)
    decline(
      e,
      `\`ColorToString\` of a list of colours, or of ${SEVERAL_SPACES}`
    );
  return cx.apply(`colortostring.${read[0]}.${format}`, read[1]);
}
