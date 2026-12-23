import type { MathJsonExpression, MathJsonSymbol } from '../../math-json.js';
import {
  EMOJIS,
  isValidSymbol,
  validateSymbol,
} from '../../math-json/symbols.js';
import { SYMBOLS } from './dictionary/definitions-symbols.js';
import type { CommandWord, Parser } from './types.js';
import { INDEXED_COLLECTION_SHAPE_TYPE } from '../../common/type/primitive.js';
import type { Type } from '../../common/type/types.js';

/** Lazy map from LaTeX command (e.g. '\\alpha') to symbol name (e.g.
 * 'alpha'). Built once from the SYMBOLS table on first access; first entry
 * wins (like the `findIndex()` scan it replaces). */
let _symbolNameByLatex: Map<string, string> | null = null;
function getSymbolNameByLatex(): Map<string, string> {
  if (!_symbolNameByLatex) {
    _symbolNameByLatex = new Map();
    for (const [name, latex] of SYMBOLS)
      if (!_symbolNameByLatex.has(latex)) _symbolNameByLatex.set(latex, name);
  }
  return _symbolNameByLatex;
}

/** Lazy map from symbol name to the word of its LaTeX command, for the
 * commands whose word is not the symbol name (`epsilonSymbol` ->
 * `varepsilon`). `Pi` is left out: it is the name of the constant π, not of
 * the letter `\Pi`. */
let _commandWordByName: Map<string, string> | null = null;
function getCommandWordByName(): Map<string, string> {
  if (!_commandWordByName) {
    _commandWordByName = new Map();
    for (const [name, latex] of SYMBOLS) {
      const word = latex.slice(1);
      if (word !== name && word !== 'Pi') _commandWordByName.set(name, word);
    }
  }
  return _commandWordByName;
}

/**
 * The symbol that `name`, read from LaTeX commands, stands for. A command
 * yields to a declaration of its own word: `\varepsilon` is `epsilonSymbol`,
 * but it is `varepsilon` when `varepsilon` is declared, and
 * `\varepsilon_r` is `varepsilon_r` when that name is declared. Only an
 * explicit declaration counts, as for the trigger words
 * (`Parser.triggerWordYields()`), so reading an expression does not change
 * how a later one is read.
 *
 * `start` is the token where the LaTeX of `name` starts, which ends at the
 * index of the parser. A part of the name that this LaTeX writes in letters is
 * kept: `\operatorname{epsilonSymbol}` is always `epsilonSymbol`.
 */
export function yieldToCommandWord(
  parser: Parser,
  name: string,
  start: number
): string {
  let latex: string | undefined;
  const candidate = commandWordName(name, (part) =>
    writesInLetters((latex ??= parser.latex(start, parser.index)), part)
  );
  return candidate !== name && isExplicitlyDeclared(parser, candidate)
    ? candidate
    : name;
}

/**
 * `name` with each part that has a LaTeX command of another word replaced by
 * that word: `varepsilon_r` for `epsilonSymbol_r`. A part for which
 * `inLetters` is true is not written with its command, and is kept.
 */
export function commandWordName(
  name: string,
  inLetters?: (part: string) => boolean
): string {
  const words = getCommandWordByName();
  const parts = name.split('_');
  if (!parts.some((part) => words.has(part))) return name;
  return parts
    .map((part) => {
      const word = words.get(part);
      return word === undefined || inLetters?.(part) ? part : word;
    })
    .join('_');
}

/** Whether `name` has a declaration that is not only inferred from a use. */
function isExplicitlyDeclared(parser: Parser, name: string): boolean {
  const info = parser.resolveSymbol(name);
  return info !== undefined && info.inferred !== true;
}

/**
 * Whether a declaration takes a LaTeX command from the dictionary entry that
 * has `yieldsTo` (see `CommandWord`). `next` is the token after the command.
 * The index of the parser does not change.
 */
export function commandYields(
  parser: Parser,
  { word, bare }: CommandWord,
  next: number
): boolean {
  if (
    bare !== 'none' &&
    isExplicitlyDeclared(parser, word) &&
    (bare === 'any' || readsSubscript(parser, word))
  )
    return true;

  const start = parser.index;
  const checkpoint = parser._diagnosticsCheckpoint();
  parser.index = next;
  // `\gamma'_1` is the derivative of `gamma_1`. A subscript after another
  // superscript is not looked for here, because only the parser of the
  // superscript knows where it ends (`\gamma^n_1` is `\gamma^{n_1}`):
  // `parseSubscriptTriggerAfterBase()` reads it.
  skipPrimes(parser);
  const result = declaredSubscriptedName(parser, word) !== null;
  parser.index = start;
  parser._rollbackDiagnostics(checkpoint);
  return result;
}

/**
 * The declared name that `word` makes with the subscript at the index, with
 * the index after the subscript: `gamma_1` for `gamma` before `_1`. `null`,
 * with the index unchanged, when that name has no explicit declaration.
 */
export function declaredSubscriptedName(
  parser: Parser,
  word: string
): string | null {
  if (parser.peek !== '_') return null;
  const start = parser.index;
  const checkpoint = parser._diagnosticsCheckpoint();
  const joined = absorbSubscripts(parser, word, false);
  if (joined !== word) {
    const name = yieldToCommandWord(parser, joined, start);
    if (isExplicitlyDeclared(parser, name)) return name;
  }
  parser.index = start;
  parser._rollbackDiagnostics(checkpoint);
  return null;
}

const PRIME_MARKS: ReadonlySet<string> = new Set([
  "'",
  '\\prime',
  '\\doubleprime',
  '\\tripleprime',
]);

/** Skip prime marks: `'`, `\prime`, `^\prime` or `^{\prime\prime}`. */
function skipPrimes(parser: Parser): void {
  while (PRIME_MARKS.has(parser.peek)) parser.nextToken();
  const start = parser.index;
  if (!parser.match('^')) return;
  const hasBrace = parser.match('<{>');
  const first = parser.index;
  while (PRIME_MARKS.has(parser.peek)) parser.nextToken();
  if (parser.index === first || (hasBrace && !parser.match('<}>')))
    parser.index = start;
}

/** Whether the declaration of `name` gives a meaning to a subscript: it is an
 * indexed collection or a tuple, a function with a definition, or a symbol
 * with a `subscriptEvaluate` handler. */
function readsSubscript(parser: Parser, name: string): boolean {
  const info = parser.resolveSymbol(name);
  return (
    info?.subscriptEvaluate === true ||
    info?.definedFunction === true ||
    isIndexable(info?.type)
  );
}

/**
 * Whether a subscript on a value of type `type` is an index.
 *
 * A tuple is not a collection, but a subscript reads its components as an
 * index does (`docs/plans/2026-11-29-tuple-as-value.md`, item 3). A union of
 * the two (`broadcastable<tuple<number, number>>`, a point or a tensor of
 * points) is indexed whichever arm it holds.
 */
function isIndexable(type: { matches(t: Type): boolean } | undefined): boolean {
  return (
    type?.matches({
      kind: 'union',
      types: [INDEXED_COLLECTION_SHAPE_TYPE, 'tuple'],
    }) ?? false
  );
}

/** Whether `latex` has the word `word` other than as a command. */
function writesInLetters(latex: string, word: string): boolean {
  // No lookbehind assertion: Safari before 16.4 does not support it
  return new RegExp(`(?:^|[^\\\\a-zA-Z])${word}(?![a-zA-Z])`).test(latex);
}

const SYMBOL_PREFIX: Record<string, string> = {
  // Those are "grouping" prefix that also specify spacing
  // around the symbol. We ignore the spacing, though.
  '\\mathord': '',
  '\\mathop': '',
  '\\mathbin': '',
  '\\mathrel': '',
  '\\mathopen': '',
  '\\mathclose': '',
  '\\mathpunct': '',
  '\\mathinner': '',

  // This is the preferred way to specify a symbol
  // it defines both spacing and font. By default, symbols
  // are wrapped with `\\operatorname{}`.
  '\\operatorname': '',

  // Text commands - extract the text content as a symbol name
  // e.g., x_{\text{max}} -> x_max
  '\\text': '',

  // These styling commands are used to change the font of a symbol
  // They may be problematic, as adjacent symbols may be merged
  // into a single symbol when used in editors, such a MathLive.
  // For example `\mathrm{speed}\mathrm{sound}` can be confused with `\mathrm{speedsound}`
  '\\mathrm': '_upright',
  '\\mathit': '_italic',
  '\\mathbf': '_bold',
  // Aliases for math-mode bold (LaTeX / amsmath / bm package)
  '\\bold': '_bold',
  '\\boldsymbol': '_bold',
  '\\bm': '_bold',
  '\\mathscr': '_script',
  '\\mathcal': '_calligraphic',
  '\\mathfrak': '_fraktur',
  '\\mathsf': '_sansserif',
  '\\mathtt': '_monospace',
  '\\mathbb': '_doublestruck',
};

// These commands can be used inside the body of a symbol.
const SYMBOL_MODIFIER: Record<string, string> = {
  '\\mathring': '_ring',
  '\\hat': '_hat',
  '\\tilde': '_tilde',
  '\\vec': '_vec',
  '\\overline': '_bar',
  '\\underline': '_underbar',
  '\\dot': '_dot',
  '\\ddot': '_ddot',
  '\\dddot': '_dddot',
  '\\ddddot': '_ddddot',
  '\\acute': '_acute',
  '\\grave': '_grave',
  '\\breve': '_breve',
  '\\check': '_check',
};

function parseSymbolToken(
  parser: Parser,
  options: { toplevel: boolean }
): string | null {
  if (parser.atEnd) return null;

  const token = parser.peek;
  let special = {
    '\\_': '_',
    '\\#': 'hash',
  }[token];

  if (!special && !options.toplevel) {
    special = {
      '+': 'plus',
      '-': 'minus',

      '\\plusmn': 'pm',
      '\\pm': 'pm',
      '\\ast': 'ast',
      '\\dag': 'dag',
      '\\ddag': 'ddag',
      '\\bot': 'bottom',
      '\\top': 'top',
      '\\bullet': 'bullet',
      '\\cir': 'circle',
      // `\circ` is the spelling the serializer writes for `circle`
      // (`x_circle` is `\operatorname{x_{\circ}}`).
      '\\circ': 'circle',
      '\\diamond': 'diamond',
      '\\times': 'times',
      '\\square': 'square',
      '\\star': 'star',
    }[token];
  }

  if (special) {
    parser.nextToken();
    return special;
  }

  const symbolName = getSymbolNameByLatex().get(token);
  if (symbolName !== undefined) {
    parser.nextToken();
    return symbolName;
  }

  // Handle \char, \unicode, and ^^ character escapes
  const c = parser.parseChar();
  if (c !== null) {
    // Valid XIDC characters pass through as-is
    if (/^\p{XIDC}+$/u.test(c)) return c;

    // Single non-XIDC character: encode as ____XXXXXX (4 underscores + 6 hex digits)
    // Always 6 digits to avoid ambiguity when followed by hex-valid characters.
    // This keeps the symbol name valid per isValidSymbol()
    if ([...c].length === 1) {
      const cp = c.codePointAt(0)!;
      return '____' + cp.toString(16).toUpperCase().padStart(6, '0');
    }

    return c;
  }

  // Raw token — only pass through if it could be a valid symbol character.
  // This prevents tokens like '#', '&', etc. from being consumed as symbols
  // even if isValidSymbol() has a bug.
  const raw = parser.peek;
  if (raw && /^[\p{XIDC}\p{M}]/u.test(raw)) return parser.nextToken();

  return null;
}

// The body of a symbol is a sequence of tokens contained
// inside a prefix such as `\mathrm{}`.
// It can include a string of tokens (characters and commands)
// and a list of modifiers (superscript, subscript, etc.)
// and can be wrapped in a prefix (e.g. `\mathbb{}`).
//
// When `allowGroup` is true (the body of a prefix such as `\mathbf{}`), the
// body can start with a brace group that has subscripts of its own:
// `\mathbf{{x_1}_2}` is `x_1_2_bold`. This is the valid LaTeX for two
// subscripts inside a prefix (`\mathbf{x_1_2}` is a "double subscript" error
// in LaTeX).
function parseSymbolBody(parser: Parser, allowGroup = false): string | null {
  let id: string | null = null;
  if (allowGroup && parser.peek === '<{>') {
    const start = parser.index;
    parser.nextToken();
    const group = parseSymbolBody(parser, true);
    if (group === null || group === '' || !parser.match('<}>')) {
      parser.index = start;
      return null;
    }
    id = group;
  } else id = matchPrefixedSymbol(parser);

  const prefix = SYMBOL_MODIFIER[parser.peek] ?? null;

  if (prefix) {
    parser.nextToken();
    if (!parser.match('<{>')) return null;

    const body = parseSymbolBody(parser);
    if (body === null || !parser.match('<}>')) return null;

    id = `${body}${prefix}`;
  }

  //
  // If not a symbol, could be a sequence of tokens
  //
  if (id === null) {
    id = '';
    while (!parser.atEnd) {
      const token = parser.peek;
      if (token === '<}>' || token === '_' || token === '^') break;
      // In the body of a prefix, `\degree` is the `deg` modifier read below:
      // `\mathrm{x\degree}` is `x_deg`. In a subscript it is not changed.
      if (allowGroup && token === '\\degree') break;
      if (token === '<space>') {
        parser.nextToken();
        continue;
      }
      // Try emoji sequences first (they fail parseSymbolToken's XIDC check)
      if (EMOJIS.test(id + token)) {
        id += parser.nextToken();
        continue;
      }
      const next = parseSymbolToken(parser, { toplevel: false });
      if (next === null) return null;
      id += next;
    }
    // If we're immediately followed by a sequence of digits, capture them
    // e.g.  \alpha1234
    while (!parser.atEnd && /\d/.test(parser.peek)) id += parser.nextToken();
  }

  while (!parser.atEnd) {
    if (parser.match('\\degree')) id += '_deg';
    else if (parser.matchAll(['^', '\\circ'])) id += '_deg';
    else if (parser.matchAll(['^', '\\prime'])) id += '_prime';
    else if (parser.matchAll(['^', '<{>', '\\prime', '<}>'])) id += '_prime';
    else if (parser.matchAll(['^', '<{>', '\\doubleprime', '<}>']))
      id += '_dprime';
    else if (parser.matchAll(['^', '<{>', '\\prime', '\\prime', '<}>']))
      id += '_dprime';
    else break;
  }

  const sups: string[] = [];
  const subs: string[] = [];
  while (!parser.atEnd) {
    if (parser.match('_')) {
      const hasBrace = parser.match('<{>');
      const sub = parseSymbolBody(parser);
      if ((hasBrace && !parser.match('<}>')) || sub === null) return null;
      subs.push(sub);
    } else if (parser.match('^')) {
      const hasBrace = parser.match('<{>');
      const sup = parseSymbolBody(parser);
      if ((hasBrace && !parser.match('<}>')) || sup === null) return null;
      sups.push(sup);
    } else break;
  }

  if (sups.length > 0) id += '__' + sups.join('');
  // Each subscript is a part of the name of its own: `\mathrm{x_{1}_{2}}` is
  // `x_1_2`, as `x_{1}_{2}` is (joined without a separator, it was `x_12`).
  if (subs.length > 0) id += '_' + subs.join('_');

  return id;
}

/**
 * Match a prefix symbol.
 *
 * It can be:
 * - a multi-letter symbol: `\operatorname{speed}`
 *  (`\operatorname` specified both the spacing around the symbol and the font)
 * - a multi-prefix symbol: `\mathbin{\mathsf{U}}`
 *  (`\mathbin` specifies the spacing around the symbol,
 *  `\mathsf` specifies the font)
 * - a symbol with modifiers as subscripts/superscript: `\mathrm{\alpha_{12}}` or `\mathit{speed\unicode{"2012}of\unicode{"2012}sound}`
 */
function matchPrefixedSymbol(parser: Parser): string | null {
  //
  // Is it a prefix symbol, e.g. `\\mathrm{abc}`?
  //
  const prefix = SYMBOL_PREFIX[parser.peek] ?? null;

  if (prefix === null) return null;

  const start = parser.index;
  parser.nextToken();
  if (parser.match('<{>')) {
    // If the symbol starts with a digit,
    // convert it to a string, e.g. `\mathbb{1}` -> `one_blackboard`
    let body = '';
    const digit =
      {
        0: 'zero',
        1: 'one',
        2: 'two',
        3: 'three',
        4: 'four',
        5: 'five',
        6: 'six',
        7: 'seven',
        8: 'eight',
        9: 'nine',
      }[parser.peek] ?? '';
    if (digit) {
      body = digit;
      parser.nextToken();
    }

    // Check the body for `null` *before* concatenating: `body += null` would
    // coerce to the string "null" (so `\mathrm{\vec}` parsed as the symbol
    // "null"), and the `body === null` test below could never catch it.
    const rest = parseSymbolBody(parser, true);
    if (rest === null || !parser.match('<}>')) {
      parser.index = start;
      return null;
    }
    body += rest;
    // Multi-character symbols do not need a prefix
    // if they are upright (that's their default presentation)
    if (prefix === '_upright' && body.length > 1) return body;
    return body + prefix;
  }

  //
  // Not a prefixed symbol
  //
  parser.index = start;
  return null;
}

/** For error handling, if we have a symbol prefix, assume
 * the symbol is invalid (it would have been captured by
 * `matchSymbol()` otherwise) and return an error expression */
export function parseInvalidSymbol(parser: Parser): MathJsonExpression | null {
  const start = parser.index;
  const id = matchPrefixedSymbol(parser);

  if (id !== null) {
    if (isValidSymbol(id)) return null;
    return parser.error(['invalid-symbol', { str: validateSymbol(id) }], start);
  }

  // matchPrefixedSymbol returned null — it may have partially consumed
  // tokens (prefix + '{') before failing on an invalid body character.
  // Reset and try a permissive fallback: consume the entire \mathrm{...}
  // group to report a proper error.
  parser.index = start;

  const prefix = SYMBOL_PREFIX[parser.peek] ?? null;
  if (prefix === null) return null;

  parser.nextToken();
  if (!parser.match('<{>')) {
    parser.index = start;
    return null;
  }

  // Consume everything inside the braces (including nested braces)
  const bodyStart = parser.index;
  let level = 0;
  while (!parser.atEnd && !(level === 0 && parser.peek === '<}>')) {
    if (parser.peek === '<{>') level += 1;
    if (parser.peek === '<}>') level -= 1;
    parser.nextToken();
  }

  // Extract the body content and check if it's actually invalid.
  // If it's a valid symbol (e.g., pure emoji), restore and return null
  // so other parsing paths can handle it.
  const bodyText = parser.latex(bodyStart, parser.index);
  if (isValidSymbol(bodyText)) {
    parser.index = start;
    return null;
  }

  parser.match('<}>');

  return parser.error(
    ['invalid-symbol', { str: validateSymbol(bodyText) }],
    start
  );
}

/**
 * Speculatively absorb one or more subscripts into the symbol name `id`,
 * e.g. `a` followed by `_1` becomes `a_1`.
 *
 * This ensures 'i_A' is parsed as a single symbol 'i_A', not as a subscript
 * applied to 'i' (which would turn 'i' into ImaginaryUnit first)
 * However, complex subscripts should remain as Subscript expressions:
 * - {n,m} (comma indicates multi-index)
 * - {n+1} (operators indicate an expression)
 * - {(n+1)} (parentheses indicate an expression)
 *
 * When `requireResolution` is true, an absorbed subscript is kept only if the
 * JOINED name resolves to a declaration (via the `resolveSymbol` oracle:
 * per-call/engine handler composed with the engine scope); otherwise the `_`
 * is rewound and the subscript reading (index, Subscript, …) stands.
 *
 * That is the case for:
 * - an indexed-collection base, which normally keeps its subscripts so `B_2`
 *   on a list `B` reads as indexing (`At(B, 2)`). But a subscripted spelling
 *   whose joined name is itself declared in scope is a reference to that
 *   symbol: sibling names (a point `B` alongside `B_2`, `B_3`, …) must outrank
 *   index capture, which would otherwise make every such name unspellable —
 *   and indistinguishable post-parse from genuine `B[2]` indexing.
 * - a trigger-spelled base (`\alpha`, `\theta`, …), whose default reading
 *   (a `Subscript` expression) is kept unless the joined name is declared.
 *
 * The parser index is left just after the last absorbed subscript.
 */
export function absorbSubscripts(
  parser: Parser,
  id: string,
  requireResolution: boolean | (() => boolean)
): string {
  while (!parser.atEnd) {
    const currentPeek = parser.peek;
    if (currentPeek !== '_') break;

    const underscoreIndex = parser.index;
    // The name this iteration would produce, committed at the end of the
    // loop body via `commit()`.
    let suffix: string | null = null;
    // The two letters of an unbraced subscript that the non-strict grammar
    // splits (`a_kx^k` is `a_k·x^k`), or `null`.
    let splitRun: string | null = null;
    const commit = (): boolean => {
      if (suffix === null) return false;
      const candidate = id + '_' + suffix;
      const declines =
        typeof requireResolution === 'boolean'
          ? requireResolution && parser.resolveSymbol(candidate) === undefined
          : parser.resolveSymbol(candidate) === undefined &&
            requireResolution() &&
            parser.resolveSymbol(candidate) === undefined;
      if (declines) {
        // Keep the name that the join would have made: a binder (a sum
        // index, a comprehension variable, a parameter) that is spelled
        // with this subscript is the joined name, not an element access.
        parser._recordDeclinedSubscriptJoin?.(
          id,
          candidate,
          underscoreIndex,
          parser.index
        );
        parser.index = underscoreIndex;
        return false;
      }
      id = candidate;
      return true;
    };

    parser.nextToken(); // consume '_'
    const hasBrace = parser.match('<{>');
    if (hasBrace) {
      // Braced subscript: only include in symbol name if it contains
      // only simple tokens (letters, digits, and nested subscripts).
      // If it starts with '(' or contains operators, it's an expression.
      const firstToken = parser.peek;
      if (
        firstToken === '(' ||
        firstToken === '\\lparen' ||
        firstToken === '\\left'
      ) {
        // Starts with parenthesis - it's an expression, not a symbol
        parser.index = underscoreIndex;
        break;
      }

      const subStart = parser.index;
      const body = parseSymbolBody(parser);
      const sub = body ? body : (libraryFunctionText(parser, subStart) ?? body);
      // An empty braced subscript (`x_{}`) is meaningless decoration:
      // consume and drop it rather than folding it into the symbol name
      // (which would produce a spurious `x_` symbol).
      if (sub === '' && parser.peek === '<}>') {
        parser.match('<}>');
        continue;
      }
      // Check for indicators that this is an expression, not a simple symbol:
      // - null result
      // - contains comma (multi-index)
      // - contains operators (converted to 'plus', 'minus', etc. by parseSymbolBody)
      // - doesn't end with closing brace
      const hasOperators = sub !== null && /plus|minus|times|ast/.test(sub);
      if (
        sub === null ||
        sub.includes(',') ||
        hasOperators ||
        parser.peek !== '<}>'
      ) {
        parser.index = underscoreIndex;
        break;
      }
      parser.match('<}>');
      suffix = sub;
    } else {
      // Unbraced subscript: only accept a single letter or digit
      // In non-strict mode, consume all consecutive digits
      const subToken = parser.peek;
      if (parser.options.strict === false && /^[0-9]$/.test(subToken)) {
        let digits = '';
        while (!parser.atEnd && /^[0-9]$/.test(parser.peek)) {
          digits += parser.peek;
          parser.nextToken();
        }
        suffix = digits;
        // A letter directly after the digits ends the subscript: `x_1y` is
        // read as `x_1·y`, and a person can mean `x_{1y}`.
        if (/^\p{L}$/u.test(parser.peek))
          parser._emitAmbiguity?.(
            'ambiguous-implicit-subscript',
            underscoreIndex,
            parser.index + 1,
            { base: id, subscript: Number(digits) }
          );
      } else if (
        parser.options.strict === false &&
        /^[a-zA-Z]$/.test(subToken)
      ) {
        // In non-strict mode, an unbraced run of ASCII letters is the whole
        // subscript, as if it were braced: `x_max` is `x_{max}`. The run ends
        // at the first token that is not a letter. One exception keeps the
        // usual reading of adjacent indexed symbols: when the run has exactly
        // two letters and is followed by `_`, `^` or a digit, the second
        // letter is a new symbol that takes that script (`a_nb_n` is
        // `a_n·b_n`, `a_kx^k` is `a_k·x^k`, `a_nx2` is `a_n·x_2`).
        const runStart = parser.index;
        let letters = '';
        while (!parser.atEnd && /^[a-zA-Z]$/.test(parser.peek)) {
          letters += parser.peek;
          parser.nextToken();
        }
        if (
          letters.length === 2 &&
          (parser.peek === '_' ||
            parser.peek === '^' ||
            /^[0-9]$/.test(parser.peek))
        ) {
          splitRun = letters;
          letters = letters[0];
          parser.index = runStart + 1;
        }
        suffix = letters;
      } else if (
        /^[a-zA-Z0-9]$/.test(subToken) ||
        /^\p{XIDS}$/u.test(subToken)
      ) {
        parser.nextToken();
        suffix = subToken;
      } else {
        // A command is a subscript here only when its word gives a declared
        // name: `x_\varepsilon` is `x_varepsilon` when that is declared, and
        // `x_\gamma` is `x_gamma`, not the constant as an index of `x`.
        parser.nextToken();
        const name = getSymbolNameByLatex().get(subToken);
        if (
          name === undefined ||
          !isExplicitlyDeclared(
            parser,
            yieldToCommandWord(parser, `${id}_${name}`, underscoreIndex)
          )
        ) {
          // Not a valid subscript token, backtrack the '_'
          parser.index = underscoreIndex;
          break;
        }
        suffix = name;
      }
    }

    // Commit the absorbed subscript, or rewind (a base whose joined name is
    // not declared: the subscript is an index or a `Subscript` expression).
    if (!commit()) break;
    // The split has a second common reading: `x_ab^2` is `x_a·b^2`, and a
    // person can mean `x_{ab}^2`, which is the reading of `x^2_ab`. The span
    // is the `_` and the two letters.
    if (splitRun !== null)
      parser._emitAmbiguity?.(
        'ambiguous-implicit-subscript',
        underscoreIndex,
        underscoreIndex + 3,
        { base: id.slice(0, id.length - 2), subscript: splitRun[0] }
      );
  }

  return id;
}

/**
 * The text of a braced subscript that is only the command of a library
 * function, with no argument: `max` for the `\max` of `v_{\max}`, which then
 * reads as the name `v_max`, as `v_{\text{max}}` does. The subscript starts
 * at `start`, after the `{`. Gives `null`, with the parser at `start`, for
 * any other subscript.
 */
function libraryFunctionText(parser: Parser, start: number): string | null {
  parser.index = start;
  const command = parser.peek;
  if (!/^\\[a-zA-Z]+$/.test(command)) return null;
  parser.nextToken();
  const alone = parser.peek === '<}>';
  parser.index = start;
  if (!alone) return null;
  // The group is read as the subscript parser reads it: `{\max}` is `Max`.
  parser.index = start - 1;
  const expr = parser.parseGroup();
  const isName =
    typeof expr === 'string' &&
    parser.index === start + 2 &&
    parser.isLibraryFunction(expr);
  // The caller reads the closing `}`.
  parser.index = isName ? start + 1 : start;
  return isName ? command.slice(1) : null;
}

/**
 * Absorb the subscripts at the index into the name `id`. `start` is the token
 * where the LaTeX of `id` starts, when the caller knows it.
 */
export function absorbSymbolSubscripts(
  parser: Parser,
  id: string,
  start = parser.index
): string {
  const joined = joinSymbolSubscripts(parser, id);
  return joined === id ? id : yieldToCommandWord(parser, joined, start);
}

/** Resolve exact joined names before asking a draft for the base's kind. */
function joinSymbolSubscripts(parser: Parser, id: string): string {
  const info = parser.resolveSymbol(id);
  if (info?.subscriptEvaluate) return id;
  // A function with a definition keeps its subscript, unless the joined name
  // is declared: `f_3` is `Subscript(f, 3)`, which the canonical form reads
  // as `f(3)` when `f` is a function of the current scope. A function of the
  // library does not count (`N_0` is a name), and neither does a function
  // that is only declared (`ce.declare('f', 'function')`): `f_n'` is the
  // derivative of the function `f_n`.
  if (info?.definedFunction === true && !parser.isLibraryFunction(id))
    return absorbSubscripts(parser, id, true);
  const isCollection = isIndexable(info?.type);
  const prepare = (parser.options as { _prepareIndexedBase?: unknown })
    ._prepareIndexedBase;
  // Exact joined names require no inferred fact about the base.
  return absorbSubscripts(
    parser,
    id,
    prepare === undefined || isCollection
      ? isCollection
      : () => isIndexable(parser.resolveSymbol(id, 'indexed-base')?.type)
  );
}

/**
 * Match a symbol.
 *
 * It can be:
 * - a sequence of emojis: `👍🏻👍🏻👍🏻`
 * - a single-letter: `a`
 * - some LaTeX commands: `\alpha`
 * - a multi-letter id with a prefix: `\operatorname{speed}`
 * - an id with multiple prefixes:
 *  `\mathbin{\mathsf{T}}`
 * - an id with modifiers:
 *    - `\mathrm{\alpha_{12}}` or
 *    - `\mathit{speed\unicode{"2012}of\unicode{"2012}sound}`
 */
export function parseSymbol(parser: Parser): MathJsonSymbol | null {
  //
  // Is it a single-letter symbol (possibly with subscript)?
  //
  if (/^[a-zA-Z]$/.test(parser.peek) || /^\p{XIDS}$/u.test(parser.peek)) {
    const id = parser.nextToken();
    if (parser.peek !== '_') return id;

    return absorbSymbolSubscripts(parser, id);
  }

  //
  // Is it a prefixed symbol?
  //
  const start = parser.index;
  let id = matchPrefixedSymbol(parser);

  //
  // Is it a sequence of emojis? (they don't need to be wrapped)
  //
  if (!id) {
    id = '';
    while (!parser.atEnd && EMOJIS.test(id + parser.peek))
      id += parser.nextToken();
    if (!id) id = null;
  }

  //
  // Is it a single-token symbol?
  // (other than a letter, it could be a command, e.g. \alpha)
  //
  const index = parser.index;
  id ??= parseSymbolToken(parser, { toplevel: true });

  if (id) {
    id = id.normalize();
    if (isValidSymbol(id)) {
      id = yieldToCommandWord(parser, id, start);
      // A subscripted base folds the subscript into the symbol NAME under
      // the same rule as the single-letter branch above, whatever the base's
      // spelling — a single command (`\alpha`), a prefixed symbol
      // (`\operatorname{speed}`), or an emoji run. Canonical form folds all
      // of them into the joined name; raw form matching that is the
      // script-independent fold rule (see the dictionary-symbol branch of
      // `Parser.parseSymbol()` in `parse.ts`, and
      // `raw-subscript-fold-parity.test.ts`). Three guards: a base with
      // `subscriptEvaluate` owns the meaning of its subscripts and never
      // absorbs them; a name claimed as a FUNCTION trigger owns its call
      // syntax including the subscript (`\operatorname{log}_2(x)` binds the
      // 2 as the log base — folding `log_2` would preempt that parser, see
      // `Parser.isFunctionTriggerName`); and an indexed-collection base
      // absorbs only a DECLARED joined name, so the element-access reading
      // survives.
      if (parser.peek === '_' && !parser.isFunctionTriggerName(id))
        id = absorbSymbolSubscripts(parser, id, start);
      return id;
    }
  }

  //
  // Not a valid symbol
  //
  parser.index = index;
  return null;
}
