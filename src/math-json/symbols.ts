/**
 * Reserved prefix for parser-generated parameter names.
 *
 * A **literal parameter** in an Epsil function definition (`function f(0) =
 * 1`, `f("yes") = …`) lowers to an anonymous value-typed parameter
 * `["Typed", "literalParam_1", {str: "0"}]` — the name is generated (1-based
 * parameter position), never written by the author, and the body cannot
 * reference it. The prefix is reserved: diagnostic and serialization
 * surfaces render such a parameter by its value type alone (`f(0)`), so the
 * generated name never surfaces. (`_` is NOT used for these: it collides
 * with the wildcard/implicit-parameter conventions, and repeated literal
 * parameters would collide with each other.)
 */
export const LITERAL_PARAM_PREFIX = 'literalParam_';

/** Whether a symbol is a parser-generated literal-parameter name (reserved
 * prefix — see {@link LITERAL_PARAM_PREFIX}). */
export function isLiteralParamName(s: string): boolean {
  return s.startsWith(LITERAL_PARAM_PREFIX);
}

let recommendedScriptsRegex: RegExp;

function isRecommendedScripts(text: string): boolean {
  if (!recommendedScriptsRegex) {
    // Define the recommended script property notation from UAX#31Table 5
    // https://www.unicode.org/reports/tr31/#Table_Recommended_Scripts
    const recommendedScripts = [
      'Zyyy',
      'Zinh',
      'Arab',
      'Armn',
      'Beng',
      'Bopo',
      'Cyrl',
      'Deva',
      'Ethi',
      'Geor',
      'Grek',
      'Gujr',
      'Guru',
      'Hang',
      'Hani',
      'Hebr',
      'Hira',
      'Kana',
      'Knda',
      'Khmr',
      'Laoo',
      'Latn',
      'Mlym',
      'Mymr',
      'Orya',
      'Sinh',
      'Taml',
      'Telu',
      'Thaa',
      'Thai',
      'Tibt',
    ];

    // Combine the recommended script properties into a single regex pattern
    const regexPattern = `^[${recommendedScripts
      .map((x) => `\\p{Script=${x}}`)
      .join('')}]*$`;

    recommendedScriptsRegex = new RegExp(regexPattern, 'u');
  }
  // Test if the input text contains only characters from the
  // recommended scripts
  return recommendedScriptsRegex.test(text);
}

/**
 * Return true if the string is a valid symbol.
 *
 * Check for symbols matching a profile of [Unicode UAX31](https://unicode.org/reports/tr31/)
 *
 * See https://cortexjs.io/math-json/#symbols for a full definition of the
 * profile.
 */

export function isValidSymbol(s: string): boolean {
  // Quick check for simple symbols
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s)) return true;

  // Is it an emoji, with possibly a ZWJ sequence, as in 👨🏻‍🎤,
  // or flags, or characters that are legacy non-presentation emoji
  // (like the sunglass emoji)?
  if (EMOJIS.test(s)) return true;

  // Only consider recommended scripts
  if (!isRecommendedScripts(s)) return false;

  // Non-ASCII symbols
  return /^[\p{XIDS}_]\p{XIDC}*$/u.test(s);
}

/**
 * Whether `text`, written directly after the decimal number `num`, starts a
 * name: `2x`, `2θ`. The number would take a first letter that reads as an
 * exponent (`2e3`, `2p3`) or as a base prefix (`0x1`, `0b1`). A modifier
 * letter is excluded because it reads as an exponent or a subscript (`2ⁿ`).
 */
export function startsNameAfterNumber(num: string, text: string): boolean {
  if (!/^(?!\p{Lm})\p{XIDS}/u.test(text)) return false;
  if (/^[eEpP]\p{Nd}/u.test(text)) return false;
  return !(/^[-+]?0$/.test(num) && /^[bBxX]/.test(text));
}

const VS16 = '\\u{FE0F}'; // Variation Selector-16, forces emoji presentation
const KEYCAP = '\\u{20E3}'; // Combining Enclosing Keycap
const ZWJ = '\\u{200D}'; // Zero Width Joiner

const FLAG_SEQUENCE = '\\p{RI}\\p{RI}';

const TAG_MOD = `(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})`;
const EMOJI_MOD = `(?:\\p{EMod}|${VS16}${KEYCAP}?|${TAG_MOD})`;
// Exclude ASCII chars (#, *, 0-9) which have the Emoji property in Unicode
// but should not be treated as emoji symbols
const EMOJI_NOT_SYMBOL = `(?:(?=\\P{XIDC})(?=[^\\x23\\x2a\\x30-\\x39])\\p{Emoji})`;
const ZWJ_ELEMENT = `(?:${EMOJI_NOT_SYMBOL}${EMOJI_MOD}*|\\p{Emoji}${EMOJI_MOD}+|${FLAG_SEQUENCE})`;
const POSSIBLE_EMOJI = `(?:${ZWJ_ELEMENT})(${ZWJ}${ZWJ_ELEMENT})*`;
const SOME_EMOJI = new RegExp(`(?:${POSSIBLE_EMOJI})+`, 'u');
export const EMOJIS = new RegExp(`^(?:${POSSIBLE_EMOJI})+$`, 'u');
/** A run of emojis at `lastIndex`: set it before each `exec()`. */
export const EMOJIS_AT = new RegExp(`(?:${POSSIBLE_EMOJI})+`, 'uy');

// Examine the string and return a string indicating if it's a valid symbol,
// and if not, why not.
// Useful for debugging. In production, use `isValidSymbol()` instead.
export function validateSymbol(
  s: unknown
):
  | 'valid'
  | 'not-a-string'
  | 'empty-string'
  | 'expected-nfc'
  | 'unexpected-mixed-emoji'
  | 'unexpected-bidi-marker'
  | 'unexpected-script'
  | 'invalid-first-char'
  | 'invalid-char' {
  if (typeof s !== 'string') return 'not-a-string';

  // console.log([...s].map((x) => x.codePointAt(0)!.toString(16)).join(' '));

  if (s === '') return 'empty-string';

  // MathJSON symbols are always stored in Unicode NFC canonical order.
  // See https://unicode.org/reports/tr15/
  if (s.normalize() !== s) return 'expected-nfc';

  // Does the string contain any bidi marker?
  // See https://www.unicode.org/L2/L2022/22028-bidi-prog.pdf
  // > For identifiers, there should be no need to allow
  // > [bidi control characters] at all, even if formally allowed.
  if (/[\u200E\u200F\u2066-\u2069\u202A-\u202E]/.test(s))
    return 'unexpected-bidi-marker';

  if (EMOJIS.test(s)) return 'valid';

  // Does the string contains some emojis (or flags) mixed with other characters?
  if (/\p{XIDC}/u.test(s) && SOME_EMOJI.test(s))
    return 'unexpected-mixed-emoji';

  // Does the string contain scripts that are not recommended?
  if (!isRecommendedScripts(s)) return 'unexpected-script';

  // It's a supported script, but is it a valid symbol?
  if (!isValidSymbol(s)) {
    if (!isValidSymbol(s[0])) return 'invalid-first-char';
    return 'invalid-char';
  }

  return 'valid';
}
