/**
 * The JavaScript spellings of the operations of the string lane (README,
 * "The string lane"; CE-1530): the helpers of `text-runtime.ts`, spread
 * into the `JS` syntax of `print-js.ts`.
 */

import {
  COLOR_CHANNEL_SPACES,
  COLOR_STRING_FORMATS,
} from '../../numerics/color-conversion.js';
import type { RegionSpelling } from './print.js';

export const TEXT = {
  'terminal.error': '(() => { throw new Error($0); })()',
  'text.in': '_SYS.ct($0)',
  'text.length': '_SYS.tlength($0)',
  'text.isundef': '($0 === undefined)',
  'text.upper.read': '_SYS.tupper($0)',
  'text.lower.read': '_SYS.tlower($0)',
  'text.upper': '_SYS.tupper($0)',
  'text.lower': '_SYS.tlower($0)',
  'text.fold': '_SYS.cfold($0)',
  'text.trim': '_SYS.trimText($0, undefined, true, true)',
  'text.trim.set': '_SYS.trimText($0, $1, true, true)',
  'text.trimstart': '_SYS.trimText($0, undefined, true, false)',
  'text.trimstart.set': '_SYS.trimText($0, $1, true, false)',
  'text.trimend': '_SYS.trimText($0, undefined, false, true)',
  'text.trimend.set': '_SYS.trimText($0, $1, false, true)',
  'text.repeat': '_SYS.trepeat($0, $1)',
  'text.padstart': `_SYS.padText($0, $1, ' ', true, 'PadStart')`,
  'text.padstart.with': `_SYS.padText($0, $1, $2, true, 'PadStart')`,
  'text.padend': `_SYS.padText($0, $1, ' ', false, 'PadEnd')`,
  'text.padend.with': `_SYS.padText($0, $1, $2, false, 'PadEnd')`,
  'text.replace': '_SYS.srep($0, $1, $2)',
  'text.replace.count': '_SYS.srep($0, $1, $2, $3)',
  'text.rerep': '_SYS.rerep($0, $1, $2)',
  'text.rerep.count': '_SYS.rerep($0, $1, $2, $3)',
  'text.startswith': '_SYS.seqat($0, $1, false)',
  'text.endswith': '_SYS.seqat($0, $1, true)',
  'text.compare': '_SYS.cmpc($0, $1)',
  'text.compare.read': '_SYS.cmpc($0, $1)',
  'text.num': '_SYS.tnum($0)',
  // `IntegerString` and `NumberFrom` (CE-233).
  'text.intstr10': '_SYS.tintstr($0, 10)',
  'text.intstr': '_SYS.tintstr($0, $1)',
  'text.intstr.width': '_SYS.tintstrw($0, $1, $2)',
  'text.numfrom': '_SYS.tnumfrom($0)',
  'text.numfromb': '_SYS.tnumfromb($0, $1)',
  'text.concat': '_SYS.tconcat($0, $1)',
  'text.empty': "''",
  'text.string': '$0',
  'text.render': "($0 ?? 'missing')",
  // A list of strings (CE-1548): its elements, each conditioned, joined.
  'text.joinl': "_SYS.tjoinl($0, '')",
  'text.joinl.read': "_SYS.tjoinl($0, '')",
  'text.joinl.at': '_SYS.tjoinAt($0, $1)',
  'text.joinl.sep': '_SYS.tjoinl($0, $1)',
  'text.joinl.sep.read': '_SYS.tjoinl($0, $1)',
  // An element (CE-1556): from 0 in range, or `At`'s index; conditioned.
  'text.elem': '_SYS.tel($0, $1)',
  'text.at': '_SYS.tat($0, $1)',
  'text.eq': '($0 === $1)',
  'text.ne': '($0 !== $1)',
  // The orders of text (CE-1574): two strings, and the sort of a list.
  'text.cmpu': '_SYS.cmpu($0, $1)',
  'text.indexOf': '_SYS.tindex($0, $1)',
  'text.ordering': '_SYS.tord($0, false)',
  'text.ordering.cp': '_SYS.tord($0, true)',
  // `ColorToString` of the channels of a constructor (`javascript-runtime.ts`).
  ...Object.fromEntries(
    COLOR_CHANNEL_SPACES.flatMap((space) =>
      COLOR_STRING_FORMATS.map((f) => [
        `colortostring.${space}.${f}`,
        `_SYS.colorToString('${space}', $0, $1, $2, $3, '${f}')`,
      ])
    )
  ),
};

/**
 * The spellings of the string lane in the bigint mode (`JS_BIGINT` of
 * `print-js.ts`), where an integer is a `bigint`: those of `TEXT`, except at
 * a boundary between text and an integer. An integer that a helper gives
 * (a length, an order, a code point, an index of `Sort`) is converted with
 * `BigInt()`; an integer that a helper reads as a count, a width or an
 * index is converted with `Number()`, exact up to 2^53 and beyond it a
 * number out of every range that the helper reads, which gives what it
 * gives there (a throw, or `undefined` for `At`); `String` of an integer
 * (`bstr`), `IntegerString` and `NumberFrom` (`bintstr`, `bnumfrom`) are
 * helpers of `bigint-runtime.ts` that print and read every digit, as the
 * interpreter does. The colours have no spelling: the mode declines them.
 */
export const TEXT_BIGINT = {
  ...Object.fromEntries(
    Object.entries(TEXT).filter(([op]) => op.startsWith('text.'))
  ),
  'text.length': 'BigInt(_SYS.tlength($0))',
  'text.repeat': '_SYS.trepeat($0, Number($1))',
  'text.padstart': `_SYS.padText($0, Number($1), ' ', true, 'PadStart')`,
  'text.padstart.with': `_SYS.padText($0, Number($1), $2, true, 'PadStart')`,
  'text.padend': `_SYS.padText($0, Number($1), ' ', false, 'PadEnd')`,
  'text.padend.with': `_SYS.padText($0, Number($1), $2, false, 'PadEnd')`,
  'text.replace.count': '_SYS.srep($0, $1, $2, Number($3))',
  'text.rerep.count': '_SYS.rerep($0, $1, $2, Number($3))',
  'text.compare': 'BigInt(_SYS.cmpc($0, $1))',
  'text.compare.read': 'BigInt(_SYS.cmpc($0, $1))',
  'text.num': '_SYS.bstr($0)',
  'text.intstr10': '_SYS.bintstr($0, 10n)',
  'text.intstr': '_SYS.bintstr($0, $1)',
  'text.intstr.width': '_SYS.bintstrw($0, $1, $2)',
  'text.numfrom.int': '_SYS.bnumfrom($0)',
  'text.numfromb': '_SYS.bnumfromb($0, $1)',
  'text.elem': '_SYS.tel($0, Number($1))',
  'text.at': '_SYS.tat($0, Number($1))',
  'text.cmpu': 'BigInt(_SYS.cmpu($0, $1))',
  'text.indexOf': 'BigInt(_SYS.tindex($0, $1))',
  'text.ordering': '_SYS.tord($0, false).map(BigInt)',
  'text.ordering.cp': '_SYS.tord($0, true).map(BigInt)',
};

/** The reads of a sum (`IRType.arms`; CE-2563): its value is the value of
 *  its arm, so the test of a kind is `typeof`, and the value as an arm or
 *  as the sum of the arms left is the value. */
export const SUMS = {
  'variant.common': '$0[$1]',
  'variant.commonLength': '$0[$1].length',
  'variant.tag': '($0._tag === $1)',
  'variant.absent': '($0 === undefined)',
  'variant.null': '($0 === null)',
  'variant.array': 'Array.isArray($0)',
  'variant.number': "(typeof $0 === 'number')",
  'variant.boolean': "(typeof $0 === 'boolean')",
  'variant.string': "(typeof $0 === 'string')",
  'variant.value': '$0',
  'variant.field': '$0[$2]',
  'variant.size': '$0.length',
  'variant.length': '$0[$2].length',
  'sum.absent': '($0 === undefined || Number.isNaN($0))',
  'sum.is.number': "(typeof $0 === 'number')",
  'sum.is.boolean': "(typeof $0 === 'boolean')",
  'sum.is.string': "(typeof $0 === 'string')",
  'sum.is.list': 'Array.isArray($0)',
  'sum.is.object':
    "(typeof $0 === 'object' && $0 !== null && !Array.isArray($0))",
  'sum.is.nominal': {
    text: '(_recordTags.get($0) === $1)',
    helpers: ['_recordTags'],
  },
  'sum.is.dictionary': {
    text: "(typeof $0 === 'object' && $0 !== null && !Array.isArray($0) && !_recordTags.has($0))",
    helpers: ['_recordTags'],
  },
  'sum.is.width': '(Array.isArray($0) && $0.length === $1)',
  'sum.is.tuple': { text: '_tupleTags.has($0)', helpers: ['_tupleTags'] },
  'sum.is.untagged': {
    text: '(Array.isArray($0) && !_tupleTags.has($0))',
    helpers: ['_tupleTags'],
  },
  'sum.take.record': '$0',
  'sum.take.list': '$0',
  'sum.length': '$0.length',
  'sum.field': '$0.at($1)',
  'sum.named': '$0[$1]',
  'tree.length': '$0.length',
  'tree.fold': '$0',
  'sum.take.real': '$0',
  'sum.take.integer': '$0',
  'sum.take.boolean': '$0',
  'sum.take.string': '$0',
  'sum.rest': '$0',
  'sum.output': '((x) => Number.isNaN(x) ? undefined : x)($0)',
};

/** A region of an empty body whose list is the array that the runtime
 *  helper `f` returns for the operands, and whose count is its length,
 *  spelled by `count`. */
export const helperList =
  (f: string, count = (n: string) => n): RegionSpelling =>
  ({ outs: [c, out], args }) => ({
    open: [
      `const ${out} = _SYS.${f}(${args.join(', ')});`,
      `const ${c} = ${count(`${out}.length`)};`,
    ],
    close: () => [],
  });

/** The region rows of the string lane: `Characters(s)`, its grapheme
 *  clusters, each conditioned, and their count; `UnicodeScalars(s)` and
 *  `StringSplit(s, sep)` (CE-233). */
export const TEXT_REGIONS: Record<string, RegionSpelling> = {
  'text.chars': helperList('tchars'),
  'text.scalars': helperList('tscalars'),
  'text.split': helperList('tsplit'),
  'text.split.sep': helperList('tsplitsep'),
};

/** The region rows of the string lane in the bigint mode: their counts,
 *  and the code points of `UnicodeScalars(s)`, are `bigint` values. */
export const TEXT_REGIONS_BIGINT: Record<string, RegionSpelling> = {
  'text.chars': helperList('tchars', (n) => `BigInt(${n})`),
  'text.scalars': ({ outs: [c, out], args }) => ({
    open: [
      `const ${out} = _SYS.tscalars(${args.join(', ')}).map(BigInt);`,
      `const ${c} = BigInt(${out}.length);`,
    ],
    close: () => [],
  }),
  'text.split': helperList('tsplit', (n) => `BigInt(${n})`),
  'text.split.sep': helperList('tsplitsep', (n) => `BigInt(${n})`),
};
