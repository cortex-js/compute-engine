import { joinLatex } from './tokenizer.js';
import { DEFINITIONS_INEQUALITIES } from './dictionary/definitions-relational-operators.js';
import type { IndexedLatexDictionary } from './dictionary/indexed-types.js';
import type { SerializerDictionary } from './types.js';

export function isLatexString(s: unknown): s is string {
  if (typeof s === 'string') return s.startsWith('$') && s.endsWith('$');
  return false;
}

export function asLatexString(s: unknown): string | null {
  if (typeof s === 'number') return s.toString();
  if (typeof s === 'string') {
    const str = s.trim();

    if (str.startsWith('$$') && str.endsWith('$$')) return str.slice(2, -2);
    if (str.startsWith('$') && str.endsWith('$')) return str.slice(1, -1);
  }
  if (Array.isArray(s)) {
    // Check after 'string', since a string is also an array...
    return asLatexString(joinLatex(s));
  }
  return null;
}

/**
 * The standard-library blackboard-bold constants that name a **ring** (or a
 * field, which is a ring).
 *
 * These are the only bases for which the ring-construction notations
 * `\mathbb{Z}[\sqrt2]` (adjunction — `Adjoin`) and `\mathbb{Z}_n` /
 * `\mathbb{Z}/n\mathbb{Z}` (quotient — `QuotientRing`) are recognized. The
 * list is explicit rather than derived from the type of the operand: "is a
 * ring" is an algebraic property the type lattice does not model (a
 * `set<integer>` type is carried by `PositiveIntegers` too, which is not a
 * ring), and keeping the dispatch narrow leaves `At`/`Subscript` over every
 * other set-typed base exactly as it was.
 *
 * It lives here — the lowest layer that both consumers can reach — so the
 * LaTeX parselets (`dictionary/definitions-sets.ts`) and the canonical
 * dispatch (`library/ring-constructions.ts`, which cannot be imported from
 * this layer) share ONE list. Same arrangement as `isRelationalOperator`
 * below, which `library/relational-operator.ts` consumes.
 */
export const RING_CONSTANTS: ReadonlySet<string> = new Set([
  'Integers',
  'RationalNumbers',
  'RealNumbers',
  'ComplexNumbers',
]);

/** The operator names of `DEFINITIONS_INEQUALITIES`, collected once on
 * first use: `isRelationalOperator` is asked on every type derivation of a
 * broadcastable head (`broadcastsOverTuples`), and a scan of the dictionary
 * per call was measurable there. Built lazily because the dictionary is a
 * module-level table this module imports; a set built at load time would
 * depend on module initialization order. */
let RELATIONAL_OPERATOR_NAMES: ReadonlySet<string> | undefined;

export function isRelationalOperator(name: string | undefined): boolean {
  if (typeof name !== 'string') return false;
  RELATIONAL_OPERATOR_NAMES ??= new Set(
    DEFINITIONS_INEQUALITIES.map((x) => x.name).filter(
      (n): n is string => typeof n === 'string'
    )
  );
  return RELATIONAL_OPERATOR_NAMES.has(name);
}

export function isInequalityOperator(operator: string | undefined): boolean {
  if (typeof operator !== 'string') return false;
  return ['Less', 'LessEqual', 'Greater', 'GreaterEqual'].includes(operator);
}

export function isEquationOperator(operator: string | undefined): boolean {
  if (typeof operator !== 'string') return false;
  return ['Equal', 'NotEqual'].includes(operator);
}

/**
 * The characters that `escapeText()` escapes: the characters that LaTeX
 * reads as a command or a delimiter, the control characters (U+0000 to
 * U+001F and U+007F to U+009F) and the private-use characters (U+E000 to
 * U+F8FF, and planes 15 and 16).
 */
export const TEXT_SPECIAL_CHARACTERS =
  /[\\{}$%#&_~^\u0000-\u001F\u007F-\u009F\uE000-\uF8FF\u{F0000}-\u{10FFFF}]/u;

/** The escape in `\text{…}` of each character of `TEXT_SPECIAL_CHARACTERS`. */
const TEXT_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '$': '\\$',
  '%': '\\%',
  '#': '\\#',
  '&': '\\&',
  '_': '\\_',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

/**
 * The content of a `\text{…}` for the string `s`: each character that LaTeX
 * reads as a command or a delimiter is escaped (`\#`, `\textbackslash{}`),
 * and each control character or private-use character is written as its
 * code point (`\char"0009{}`), so that the parser reads the content back as
 * `s`.
 */
export function escapeText(s: string): string {
  if (!TEXT_SPECIAL_CHARACTERS.test(s)) return s;
  // The empty group after the code point ends the number: without it, a
  // following `A` to `F` or digit would be read as one more hexadecimal digit.
  return s.replace(
    new RegExp(TEXT_SPECIAL_CHARACTERS.source, 'gu'),
    (c) =>
      TEXT_ESCAPES[c] ??
      `\\char"${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}{}`
  );
}

/**
 * The spelling of a function name in an application: a name spelled upright,
 * `\mathrm{Variance}`, is written `\operatorname{Variance}`, with the spacing
 * of an operator name, as amsmath writes `\sin` and `\log` (CE-2512 C2). Both
 * spellings read back as the same name. Any other spelling (`f`, `\Gamma`, a
 * name with scripts) is returned unchanged.
 *
 * The upright spelling is kept for a name of one letter (`\operatorname{f}`
 * reads back as `f`, not `f_upright`), and for a name whose
 * `\operatorname{name}` is read by `dictionary` as another name:
 * `\operatorname{mod}(a, b)` reads back as `Mod`, not as the user function
 * `mod`.
 */
export function functionNameSpelling(
  latex: string,
  name: string | null,
  dictionary: SerializerDictionary
): string {
  const m = /^\\mathrm\{([a-zA-Z][a-zA-Z0-9]*)\}$/.exec(latex);
  if (!m || m[1].length === 1) return latex;
  if (isTriggerOfOtherName(dictionary, m[1], name)) return latex;
  return `\\operatorname{${m[1]}}`;
}

/**
 * Whether `\operatorname{word}` is read by `dictionary` as a name other than
 * `name`, or by a parse handler. A command `\word` does not count: `\pi`
 * reads as `Pi`, but `\operatorname{pi}` reads as `pi`. A dictionary that is
 * not indexed (only the type of the serializer's dictionary is narrower)
 * reads no word.
 */
function isTriggerOfOtherName(
  dictionary: SerializerDictionary,
  word: string,
  name: string | null
): boolean {
  if (!('operatorNameReadings' in dictionary)) return false;
  const readings = (dictionary as IndexedLatexDictionary).operatorNameReadings;
  return readings.get(word)?.some((reading) => reading !== name) ?? false;
}
