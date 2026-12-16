import {
  DIGITS,
  FANCY_UNICODE,
  HEX_DIGITS,
  REVERSED_ESCAPED_CHARS,
  ROOT_SIGN_UNICODE,
  SUBSCRIPT_UNICODE,
  SUPERSCRIPT_UNICODE,
  isSubscript,
  isSuperscript,
  isWhitespace,
  isLinebreak,
  isBreak,
  isIdentifierStartProhibited,
  isIdentifierContinueProhibited,
  codePointLength,
} from './characters.js';
import { isValidSymbol } from '../math-json/symbols.js';
import { checkDeadline, type DeadlineFrame } from '../common/interruptible.js';
import {
  infixOperatorForSymbol,
  postfixOperatorForSymbol,
  prefixOperatorForSymbol,
} from './operators.js';

/**
 * The canonical symbol a single-codepoint glyph aliases — the CAPITALIZED
 * identifier entries of {@link FANCY_UNICODE}: `π` → `Pi`, `∞` → `Infinity`,
 * `ℝ` → `RealNumbers`, `ⅈ` → `ImaginaryUnit`, … Canonicalizing at the lexer
 * makes every position — expression, parameter, binding, match pattern —
 * treat the glyph exactly like its ASCII spelling (so `∞` is the Infinity
 * LITERAL wherever `Infinity` is, and `f(π)` draws the same
 * shadows-constant diagnostic as `f(Pi)`); the verbatim `` `π` `` form
 * still names the raw symbol. The table's operator aliases (`×` → `*`,
 * word operators) are deliberately excluded — those resolve in operator
 * position (`fancyOperator` in the parser), and only the capitalized
 * entries are symbol names.
 */
function fancySymbolAlias(text: string): string | undefined {
  if ([...text].length !== 1) return undefined;
  const alias = FANCY_UNICODE.get(text.codePointAt(0)!);
  return alias !== undefined && /^[A-Z]/.test(alias) ? alias : undefined;
}
import { DiagnosticMessage } from './diagnostics.js';
import {
  DocComment,
  SourceSpan,
  StringPart,
  Token,
  TokenType,
} from './tokens.js';

//
// The Epsil lexer turns a source string into a flat `Token[]`.
//
// It does not throw for lexical errors. Two kinds of problems are surfaced:
//   - a wholly unrecognizable character run becomes an `ERROR` token; and
//   - a recognizable-but-malformed token (unterminated string, invalid escape,
//     unbalanced verbatim symbol, unterminated block comment, …) keeps its
//     semantic type and carries `diagnostics`.
//
// Lexical contracts:
//
// • Fullwidth digits (U+FF10–FF19) are valid. The token preserves the written
//   glyphs, and the parser normalizes them later.
//
// • Leading unary signs are separate `OPERATOR` tokens. Only an exponent sign
//   (`1e-2`, `0xFp+1`) belongs to a number token, keeping the lexer
//   context-free.
//
// • One `ERROR` token covers a maximal run of unrecognized characters.
//
// • Lex errors are represented as `Token.diagnostics` (a `DiagnosticMessage[]`),
//   plus the `ERROR` token type for unlexable runs. There is no diagnostic sink
//   in the lexer, so the parser stage harvests `token.diagnostics`.
//

// Frequently used code points, for readability.
const TAB = 0x09;
const SPACE = 0x20;
const QUOTE = 0x22; // "
const HASH = 0x23; // #
const DOLLAR = 0x24; // $
const LPAREN = 0x28; // (
const RPAREN = 0x29; // )
const PLUS = 0x2b; // +
const COMMA = 0x2c; // ,
const MINUS = 0x2d; // -
const DOT = 0x2e; // .
const SLASH = 0x2f; // /
const SEMICOLON = 0x3b; // ;
const BANG = 0x21; // !
const LBRACKET = 0x5b; // [
const BACKSLASH = 0x5c; // \
const RBRACKET = 0x5d; // ]
const BACKTICK = 0x60; // `
const LBRACE = 0x7b; // {
const RBRACE = 0x7d; // }
const STAR = 0x2a; // *
const UNDERSCORE = 0x5f; // _
const LBRACE_ESCAPE = 0x7b; // { (unicode escape)
const RBRACE_ESCAPE = 0x7d; // }

// Characters that may appear in an operator. The lexer maximal-munches a run
// of these into a single `OPERATOR` token; it does NOT classify the operator
// or assign precedence. Comment sequences (`//`, `/*`) and the
// number/string/bracket starters are handled before this set is consulted, so
// including `/` here is safe. `.` is included so the range operator `..` lexes
// as a single OPERATOR token; a bare `.` is the field-access clause (`p.x`,
// claimed by the parser's postfix loop), and decimal literals are handled by
// `scanNumber` before this set is consulted (so `2.x` is the number `2.`
// followed by `x` — a number never takes a field).
const OPERATOR_CHARS = new Set(
  [...'+-*/^=<>!&|~:?%.'].map((c) => c.codePointAt(0)!)
);

/**
 * Whether a run of operator characters is an infix operator of the table
 * followed by a prefix `-` or `!` (`^-`, `=-`, `==!`), and is not an operator
 * itself. Such a run lexes as two tokens, so `10^-3` reads as `10 ^ -3`. A run
 * that is an operator keeps its meaning (`->`, `=>`), and `--` stays one token
 * for the `i--` diagnostic.
 */
function isInfixThenPrefix(run: string): boolean {
  if (run.length < 2 || run === '--') return false;
  if (!run.endsWith('-') && !run.endsWith('!')) return false;
  if (
    infixOperatorForSymbol(run) !== undefined ||
    prefixOperatorForSymbol(run) !== undefined ||
    postfixOperatorForSymbol(run) !== undefined
  )
    return false;
  return infixOperatorForSymbol(run.slice(0, -1)) !== undefined;
}

export class Lexer {
  readonly source: string;
  private pos = 0;
  private tokens: Token[] = [];
  private deadlineTick = 0;

  // Trivia state for the token currently being produced. Refreshed by
  // `scanTrivia()` and consumed by `makeToken()`.
  private _precededByWhitespace = false;
  private _precededByLinebreak = false;
  private _docComments: DocComment[] = [];

  constructor(
    source: string,
    private readonly deadline?: DeadlineFrame
  ) {
    this.source = source;
  }

  //
  // ─── Cursor helpers ───────────────────────────────────────────────────────
  //

  /** Code point at `pos + offset` (offset in UTF-16 units), or -1 past EOF. */
  private cp(offset = 0): number {
    this.checkDeadlineStride();
    return this.source.codePointAt(this.pos + offset) ?? -1;
  }

  /** Code point at an absolute index `i`, or -1 past EOF. */
  private codeAt(i: number): number {
    this.checkDeadlineStride();
    return this.source.codePointAt(i) ?? -1;
  }

  /** Honor an enclosing evaluation budget while scanning a long token. */
  private checkDeadlineStride(): void {
    if (this.deadline !== undefined && (++this.deadlineTick & 0x3ff) === 0)
      checkDeadline(this.deadline);
  }

  private atEnd(): boolean {
    return this.pos >= this.source.length;
  }

  private atLinebreak(): boolean {
    return this.pos < this.source.length && isLinebreak(this.cp());
  }

  private skipInlineSpaces(): void {
    while (this.cp() === SPACE || this.cp() === TAB) this.pos += 1;
  }

  private skipLinebreak(): void {
    const c = this.cp();
    if (c === 0x0d) {
      this.pos += 1;
      if (this.cp() === 0x0a) this.pos += 1;
    } else if (c === 0x0a) {
      this.pos += 1;
      if (this.cp() === 0x0d) this.pos += 1;
    } else if (c === 0x2028 || c === 0x2029) {
      this.pos += 1;
    }
  }

  //
  // ─── Top-level ────────────────────────────────────────────────────────────
  //

  tokenize(): Token[] {
    this.tokens = [];

    // A shebang is only recognized at the very start of the source.
    if (this.cp(0) === HASH && this.cp(1) === BANG) {
      const start = this.pos;
      this.skipUntilLinebreak();
      this.tokens.push(this.makeToken('SHEBANG', start));
    }

    while (true) {
      const errToken = this.scanTrivia();
      if (errToken) {
        this.tokens.push(errToken);
        // An unterminated block comment consumed to EOF; loop once more to emit
        // the EOF token.
        continue;
      }
      if (this.atEnd()) {
        this.tokens.push(this.makeToken('EOF', this.pos));
        break;
      }
      this.tokens.push(this.scanToken());
    }

    return this.tokens;
  }

  private makeToken(
    type: TokenType,
    start: number,
    extra?: Partial<Token>
  ): Token {
    const token: Token = {
      type,
      text: this.source.slice(start, this.pos),
      start,
      end: this.pos,
      precededByWhitespace: this._precededByWhitespace,
      precededByLinebreak: this._precededByLinebreak,
      ...extra,
    };
    if (this._docComments.length > 0) {
      token.docComments = this._docComments;
      this._docComments = [];
    }
    return token;
  }

  //
  // ─── Trivia (whitespace + comments) ───────────────────────────────────────
  //

  /**
   * Consume whitespace and comments, recording the `precededBy*` flags and any
   * doc comments for the next token.
   *
   * Returns an `ERROR` token if an unterminated block comment is encountered
   * (consumed to EOF); otherwise `null`.
   */
  private scanTrivia(): Token | null {
    this._precededByWhitespace = false;
    this._precededByLinebreak = false;
    this._docComments = [];

    while (!this.atEnd()) {
      const c = this.cp();

      if (isWhitespace(c)) {
        if (isLinebreak(c)) this._precededByLinebreak = true;
        this._precededByWhitespace = true;
        this.pos += codePointLength(c);
        continue;
      }

      // Line comment: `//` (ordinary) or `///` (doc)
      if (c === SLASH && this.cp(1) === SLASH) {
        this._precededByWhitespace = true;
        const start = this.pos;
        const isDoc = this.cp(2) === SLASH;
        this.skipUntilLinebreak();
        if (isDoc)
          this._docComments.push({
            text: this.source.slice(start, this.pos),
            start,
            end: this.pos,
          });
        continue;
      }

      // Block comment: `/* … */` (nested) or `/** … */` (doc)
      if (c === SLASH && this.cp(1) === STAR) {
        this._precededByWhitespace = true;
        const start = this.pos;
        const isDoc = this.cp(2) === STAR && this.cp(3) !== SLASH;
        const closed = this.skipBlockComment();
        if (!closed) {
          return this.makeToken('ERROR', start, {
            diagnostics: ['end-of-comment-expected'],
          });
        }
        if (isDoc)
          this._docComments.push({
            text: this.source.slice(start, this.pos),
            start,
            end: this.pos,
          });
        continue;
      }

      break;
    }
    return null;
  }

  /** Advance to (but not past) the next linebreak, or to EOF. */
  private skipUntilLinebreak(): void {
    while (!this.atEnd() && !isLinebreak(this.cp()))
      this.pos += codePointLength(this.cp());
  }

  /** At `/*`. Returns true if the (possibly nested) comment was closed. */
  private skipBlockComment(inLine = false): boolean {
    this.pos += 2; // consume `/*`
    let level = 1;
    while (level > 0 && !this.atEnd()) {
      const c = this.cp();
      if (c === SLASH && this.cp(1) === STAR) {
        level += 1;
        this.pos += 2;
      } else if (c === STAR && this.cp(1) === SLASH) {
        level -= 1;
        this.pos += 2;
      } else {
        if (isLinebreak(c)) {
          if (inLine) return false;
          this._precededByLinebreak = true;
        }
        this.pos += codePointLength(c);
      }
    }
    return level === 0;
  }

  //
  // ─── Token dispatch ───────────────────────────────────────────────────────
  //

  private scanToken(): Token {
    const start = this.pos;
    const c = this.cp();

    switch (c) {
      case LPAREN:
        this.pos += 1;
        return this.makeToken('OPEN_PAREN', start);
      case RPAREN:
        this.pos += 1;
        return this.makeToken('CLOSE_PAREN', start);
      case LBRACKET:
        this.pos += 1;
        return this.makeToken('OPEN_BRACKET', start);
      case RBRACKET:
        this.pos += 1;
        return this.makeToken('CLOSE_BRACKET', start);
      case LBRACE:
        this.pos += 1;
        return this.makeToken('OPEN_BRACE', start);
      case RBRACE:
        this.pos += 1;
        return this.makeToken('CLOSE_BRACE', start);
      case COMMA:
        this.pos += 1;
        return this.makeToken('COMMA', start);
      case SEMICOLON:
        this.pos += 1;
        return this.makeToken('SEMICOLON', start);
    }

    if (c === BACKTICK) return this.scanVerbatimSymbol();
    if (c === DOLLAR) return this.scanLatexIsland();
    if (c === HASH) return this.scanHash();
    if (c === QUOTE) return this.scanString();
    if (DIGITS.has(c)) return this.scanNumber();
    if (OPERATOR_CHARS.has(c)) return this.scanOperator();
    // Script characters are tested before the symbol scanner: none of them is
    // a break character, so the symbol scanner would otherwise take them.
    if (isSuperscript(c)) return this.scanScript('SUPERSCRIPT');
    if (isSubscript(c)) return this.scanScript('SUBSCRIPT');
    if (this.canStartSymbol(c)) return this.scanSymbol();

    return this.scanError();
  }

  private canStartSymbol(c: number): boolean {
    return c >= 0 && !isIdentifierStartProhibited(c) && !isBreak(c);
  }

  /** Would `scanToken` produce something other than an `ERROR` at `c`? */
  private canStartToken(c: number): boolean {
    if (c < 0) return false;
    if (DIGITS.has(c) || OPERATOR_CHARS.has(c)) return true;
    if (isSuperscript(c) || isSubscript(c)) return true;
    // A radical sign is not a token of its own — it stays a single-glyph
    // `ERROR` token that the parser reads as a prefix operator — but it must
    // END the unrecognized run before it, so `√√2` lexes as two signs and not
    // as one two-glyph error.
    if (ROOT_SIGN_UNICODE.has(c)) return true;
    switch (c) {
      case LPAREN:
      case RPAREN:
      case LBRACKET:
      case RBRACKET:
      case LBRACE:
      case RBRACE:
      case COMMA:
      case SEMICOLON:
      case BACKTICK:
      case DOLLAR:
      case HASH:
      case QUOTE:
        return true;
    }
    return this.canStartSymbol(c);
  }

  //
  // ─── Operators ────────────────────────────────────────────────────────────
  //

  private scanOperator(): Token {
    const start = this.pos;
    // Maximal munch: `===` is one token, not `==` then `=`.
    while (!this.atEnd() && OPERATOR_CHARS.has(this.cp())) this.pos += 1;
    // A run that is not an operator but is an infix operator followed by a
    // prefix `-` or `!` is these two tokens: `10^-3` reads as `10 ^ -3`.
    if (isInfixThenPrefix(this.source.slice(start, this.pos))) this.pos -= 1;
    return this.makeToken('OPERATOR', start);
  }

  //
  // ─── Unrecognized character runs ──────────────────────────────────────────
  //

  private scanError(): Token {
    const start = this.pos;
    // Consume at least the current code point, then a maximal run of other
    // characters that cannot start a token and are not whitespace.
    this.pos += codePointLength(this.cp());
    // A glyph that is not an identifier character can still be a SYMBOL
    // alias (`∞` → `Infinity`, `∅` → `EmptySet`, `⧝` → `ComplexInfinity`)
    // — see `fancySymbolAlias`. Checked on the FIRST code point only: a
    // glyph inside a longer unrecognized run stays part of the error.
    const alias = fancySymbolAlias(this.source.slice(start, this.pos));
    if (alias !== undefined)
      return this.makeToken('SYMBOL', start, { text: alias });
    // A radical sign is a single-glyph token: the parser reads it as a
    // prefix operator (`parseRoot`), and only a one-glyph token qualifies.
    // It must not absorb the glyph after it, which may be its operand
    // (`√∞`) or a prefix operator on its operand (`√−2`). The token keeps
    // the `unexpected-symbol` diagnostic every `ERROR` token carries; the
    // diagnostic is reported only where the parser cannot use the token.
    if (ROOT_SIGN_UNICODE.has(this.source.codePointAt(start)!))
      return this.makeToken('ERROR', start, {
        diagnostics: [
          ['unexpected-symbol', this.source.slice(start, this.pos)],
        ],
      });
    while (!this.atEnd()) {
      const c = this.cp();
      if (isWhitespace(c) || this.canStartToken(c)) break;
      this.pos += codePointLength(c);
    }
    const text = this.source.slice(start, this.pos);
    return this.makeToken('ERROR', start, {
      diagnostics: [['unexpected-symbol', text]],
    });
  }

  //
  // ─── Symbols ──────────────────────────────────────────────────────────────
  //

  private scanSymbol(): Token {
    const start = this.pos;
    // Keep the degree sign with the interval symbol in a unit suffix.
    if (
      this.source.startsWith('Δ°C', start) ||
      this.source.startsWith('Δ°F', start)
    ) {
      this.pos += 3;
      return this.makeToken('SYMBOL', start, {
        text: this.source[start + 2] === 'C' ? 'deltaK' : 'deltaF',
      });
    }
    while (!this.atEnd()) {
      const c = this.cp();
      if (isBreak(c) || isIdentifierContinueProhibited(c)) break;
      // A superscript ends the symbol: it is an exponent (`x²` is `x^2`),
      // never part of the name. A subscript ends the name scan too; whether
      // it joins the symbol is decided below.
      if (isSuperscript(c) || isSubscript(c)) break;
      this.pos += codePointLength(c);
    }
    // A glyph alias (`π` → `Pi`, `ⅈ` → `ImaginaryUnit`, `ℝ` →
    // `RealNumbers`) canonicalizes to its ASCII symbol — see
    // `fancySymbolAlias`. Source offsets are untouched, so diagnostics
    // still point at the glyph the author wrote.
    let text =
      fancySymbolAlias(this.source.slice(start, this.pos)) ??
      this.source.slice(start, this.pos);

    // A subscript run of letters and digits directly after the name is part
    // of the SYMBOL, spelled with an underscore: `xₙ` is the symbol `x_n` and
    // `a₁₂` is `a_12`, the same names the LaTeX `x_n` and `a_{12}` produce.
    // A run that holds a sign or a parenthesis (`xₖ₊₁`) is not a name; it is
    // left for `scanScript`, and the parser builds `Subscript(x, k + 1)`.
    if (isSubscript(this.cp())) {
      const runStart = this.pos;
      let subscript = '';
      while (isSubscript(this.cp())) {
        subscript += SUBSCRIPT_UNICODE.get(this.cp())!;
        this.pos += 1;
      }
      if (/^[a-z0-9]+$/i.test(subscript)) text += '_' + subscript;
      else this.pos = runStart;
    }
    if (text === this.source.slice(start, this.pos))
      return this.makeToken('SYMBOL', start);
    return this.makeToken('SYMBOL', start, { text });
  }

  /**
   * A maximal run of superscript (or subscript) characters, as one token whose
   * `value` is the run translated to ASCII (`ⁿ⁺¹` → `n+1`). The parser reads a
   * superscript run after an operand as its exponent and a subscript run as
   * its subscript; a run in any other position is diagnosed there.
   */
  private scanScript(type: 'SUPERSCRIPT' | 'SUBSCRIPT'): Token {
    const table =
      type === 'SUPERSCRIPT' ? SUPERSCRIPT_UNICODE : SUBSCRIPT_UNICODE;
    const start = this.pos;
    let value = '';
    while (table.has(this.cp())) {
      value += table.get(this.cp())!;
      this.pos += 1;
    }
    return this.makeToken(type, start, { value });
  }

  /**
   * A verbatim symbol is enclosed in backticks: `` `while` ``. The content is
   * taken literally — no escape processing — and must be a valid MathJSON
   * symbol name (`isValidSymbol`), so the form only buys the ability to use
   * names the inline form reinterprets, i.e. reserved words.
   */
  private scanVerbatimSymbol(): Token {
    const start = this.pos;
    this.pos += 1; // opening backtick

    let id = '';
    let done = false;
    let atLinebreak = false;

    while (!done && !atLinebreak && !this.atEnd()) {
      const c = this.cp();
      atLinebreak = isLinebreak(c);
      done = c === BACKTICK;
      if (!done) {
        id += String.fromCodePoint(c);
        this.pos += codePointLength(c);
      }
    }

    if (!done) {
      // Reached a linebreak or EOF before the closing backtick.
      return this.makeToken('VERBATIM_SYMBOL', start, {
        value: id,
        diagnostics: [['unbalanced-verbatim-symbol', id]],
      });
    }
    this.pos += 1; // closing backtick

    if (id.length === 0)
      return this.makeToken('VERBATIM_SYMBOL', start, {
        value: id,
        diagnostics: ['empty-verbatim-symbol'],
      });

    if (!isValidSymbol(id))
      return this.makeToken('VERBATIM_SYMBOL', start, {
        value: id,
        diagnostics: [['invalid-symbol-name', id]],
      });

    return this.makeToken('VERBATIM_SYMBOL', start, { value: id });
  }

  //
  // ─── Numbers ──────────────────────────────────────────────────────────────
  //
  // Capture the literal's raw extent. The parser converts it to a MathJSON
  // `{num}` without a `parseFloat` round trip.
  //

  private scanNumber(): Token {
    const start = this.pos;

    if (this.cp() === 0x30 && (this.cp(1) === 0x62 || this.cp(1) === 0x42)) {
      // Binary: `0b` / `0B`
      this.pos += 2;
      this.scanBinaryRun();
      if (this.cp() === DOT && this.cp(1) !== DOT) {
        this.pos += 1;
        this.scanBinaryRun();
      }
      this.scanExponent(true);
    } else if (
      this.cp() === 0x30 &&
      (this.cp(1) === 0x78 || this.cp(1) === 0x58)
    ) {
      // Hexadecimal: `0x` / `0X`. Note: `e`/`E` are hex digits, so the
      // exponent marker is only `p`/`P`.
      this.pos += 2;
      this.scanHexRun();
      if (this.cp() === DOT && this.cp(1) !== DOT) {
        this.pos += 1;
        this.scanHexRun();
      }
      this.scanExponent(false);
    } else {
      // Decimal
      this.scanDecimalRun();
      // Consume a fractional part, but not when the dot begins a `..` range
      // operator (`1..5` must lex as `1`, `..`, `5`, not `1.`, `.5`).
      if (this.cp() === DOT && this.cp(1) !== DOT) {
        this.pos += 1;
        this.scanDecimalRun();
      }
      this.scanExponent(true);
    }

    return this.makeToken('NUMBER', start);
  }

  private scanDecimalRun(): void {
    while (DIGITS.has(this.cp()) || this.cp() === UNDERSCORE) this.pos += 1;
  }

  private scanHexRun(): void {
    while (HEX_DIGITS.has(this.cp()) || this.cp() === UNDERSCORE) this.pos += 1;
  }

  private scanBinaryRun(): void {
    while (this.cp() === UNDERSCORE || this.isBinaryDigit(this.cp()))
      this.pos += 1;
  }

  private isBinaryDigit(c: number): boolean {
    return HEX_DIGITS.has(c) && HEX_DIGITS.get(c)! <= 1;
  }

  /**
   * Optionally scan an exponent. Decimal/binary allow `e`/`E`/`p`/`P`;
   * hexadecimal allows only `p`/`P` (`e`/`E` are hex digits). The marker is
   * consumed only when it is followed by an optional sign and at least one
   * decimal digit, so a stray `e` in `2et` remains outside the number token.
   */
  private scanExponent(allowE: boolean): void {
    const c = this.cp();
    const isE = c === 0x65 || c === 0x45; // e / E
    const isP = c === 0x70 || c === 0x50; // p / P
    if (!((allowE && (isE || isP)) || (!allowE && isP))) return;

    let k = 1;
    if (this.cp(1) === PLUS || this.cp(1) === MINUS) k = 2;
    if (!DIGITS.has(this.cp(k))) return;

    this.pos += k; // consume the marker (+ optional sign)
    while (DIGITS.has(this.cp())) this.pos += 1;
  }

  //
  // ─── LaTeX islands ────────────────────────────────────────────────────────
  //
  // `$…$`. `\$` escapes a literal `$` inside
  // the island so it does not close it. The `island` span covers the inner
  // content (between the delimiters).
  //

  private scanLatexIsland(): Token {
    const start = this.pos;
    this.pos += 1; // opening `$`
    const innerStart = this.pos;
    let closed = false;
    while (!this.atEnd()) {
      const c = this.cp();
      if (c === BACKSLASH && this.cp(1) === DOLLAR) {
        this.pos += 2; // escaped `\$`
        continue;
      }
      if (c === DOLLAR) {
        closed = true;
        break;
      }
      this.pos += codePointLength(c);
    }
    const island: SourceSpan = { start: innerStart, end: this.pos };
    if (closed) {
      this.pos += 1; // closing `$`
      return this.makeToken('LATEX_ISLAND', start, { island });
    }
    return this.makeToken('LATEX_ISLAND', start, {
      island,
      diagnostics: [['string-literal-closing-delimiter-expected', '$']],
    });
  }

  //
  // ─── Hash: shebang (handled earlier), pragma, extended string ─────────────
  //

  private scanHash(): Token {
    const start = this.pos;

    // Extended string: one or more `#` followed by `"`.
    let j = this.pos;
    while (this.codeAt(j) === HASH) j += 1;
    if (this.codeAt(j) === QUOTE) return this.scanExtendedString();

    // Pragma: `#` followed by an identifier character.
    const next = this.cp(1);
    if (this.canStartSymbol(next)) {
      this.pos += 1; // `#`
      while (!this.atEnd()) {
        const c = this.cp();
        if (isBreak(c) || isIdentifierContinueProhibited(c)) break;
        this.pos += codePointLength(c);
      }
      return this.makeToken('PRAGMA', start);
    }

    // A lone `#`.
    this.pos += 1;
    return this.makeToken('ERROR', start, {
      diagnostics: [['unexpected-symbol', '#']],
    });
  }

  /**
   * An extended string is delimited by `#"…"#`, `##"…"##`, etc. and contains
   * no escape sequences.
   */
  private scanExtendedString(): Token {
    const start = this.pos;
    while (this.cp() === HASH) this.pos += 1;
    const prefixLen = this.pos - start;
    // A raw string can start with literal quotes (`#"""#` holds one quote).
    // The triple quote opens a multiline string only at the end of its line.
    if (this.source.startsWith('"""', this.pos)) {
      let after = this.pos + 3;
      while (this.codeAt(after) === SPACE || this.codeAt(after) === TAB)
        after++;
      if (after === this.source.length || isLinebreak(this.codeAt(after)))
        return this.scanMultilineString(prefixLen);
    }
    const found = this.skipExtendedString(prefixLen);
    const value = this.source.slice(
      start + prefixLen + 1,
      found ? this.pos - prefixLen - 1 : this.pos
    );

    const diagnostics: DiagnosticMessage[] = [];
    if (!found)
      diagnostics.push([
        'string-literal-closing-delimiter-expected',
        '#'.repeat(prefixLen) + '"',
      ]);
    return this.makeToken('STRING', start, {
      parts: [value],
      diagnostics: diagnostics.length > 0 ? diagnostics : undefined,
    });
  }

  /** At the opening quote after the hashes. Stop before a line break. */
  private skipExtendedString(prefixLen: number): boolean {
    this.pos += 1;
    const suffix = '"' + '#'.repeat(prefixLen);
    while (!this.atEnd() && !this.atLinebreak()) {
      if (this.source.startsWith(suffix, this.pos)) {
        this.pos += suffix.length;
        return true;
      }
      this.pos += codePointLength(this.cp());
    }
    return false;
  }

  //
  // ─── Strings ──────────────────────────────────────────────────────────────
  //

  private scanString(): Token {
    // `"""` → multiline; otherwise single-line (which also handles `""`).
    if (this.cp(1) === QUOTE && this.cp(2) === QUOTE)
      return this.scanMultilineString();
    return this.scanSingleLineString();
  }

  /**
   * A single-line string. Produces a `STRING` token whose `parts` are cooked
   * text segments interleaved with raw `{…}` interpolation spans.
   */
  private scanSingleLineString(): Token {
    const start = this.pos;
    this.pos += 1; // opening quote

    const diagnostics: DiagnosticMessage[] = [];
    let unmatchedBraces: number[] | undefined;
    const parts: StringPart[] = [];
    let current = '';
    let found = false;

    while (!this.atEnd()) {
      const c = this.cp();
      if (c === QUOTE) {
        found = true;
        this.pos += 1; // closing quote
        break;
      }
      if (isLinebreak(c)) break;
      if (c === LBRACE || (c === BACKSLASH && this.cp(1) === LPAREN)) {
        parts.push(current);
        current = '';
        parts.push(this.scanInterpolationSpan(diagnostics, true));
      } else if (c === BACKSLASH) {
        current += this.scanEscapeSequence(diagnostics);
      } else {
        if (c === RBRACE) (unmatchedBraces ??= []).push(this.pos);
        current += String.fromCodePoint(c);
        this.pos += codePointLength(c);
      }
    }

    if (current) parts.push(current);

    if (!found) {
      if (parts.length === 0 && (this.atEnd() || this.atLinebreak())) {
        // A lone quote at end of line/source: probably a stray closing quote.
        diagnostics.push(['string-literal-opening-delimiter-expected', '"']);
      } else {
        diagnostics.push(['string-literal-closing-delimiter-expected', '"']);
      }
    }

    // Represent the empty string as a single empty cooked segment.
    if (parts.length === 0) parts.push('');

    // Report a bare brace only for a closed, otherwise valid string.
    if (unmatchedBraces !== undefined && diagnostics.length === 0)
      diagnostics.push(['unexpected-symbol', '}']);
    return this.makeToken('STRING', start, {
      parts,
      unmatchedBraces,
      diagnostics: diagnostics.length > 0 ? diagnostics : undefined,
    });
  }

  /** The highlighter can enter a multiline string partway through. */
  static interpolationAt(
    source: string,
    start: number,
    inLine: boolean
  ): SourceSpan {
    const lexer = new Lexer(source);
    lexer.pos = start;
    return lexer.scanInterpolationSpan([], inLine);
  }

  /**
   * Balance `{…}`. Scan obsolete `\(…)` only to recover and suggest an edit.
   * Use a stack so strings inside expressions can themselves interpolate
   * without recursing on the JavaScript stack. A hole ends on the same line.
   */
  private scanInterpolationSpan(
    diagnostics: DiagnosticMessage[],
    inLine = false
  ): SourceSpan {
    const braced = this.cp() === LBRACE;
    const closer = braced ? RBRACE : RPAREN;
    this.pos += braced ? 1 : 2;
    const start = this.pos;
    const stack = [closer];
    while (!this.atEnd()) {
      const c = this.cp();
      if (isLinebreak(c)) break;
      const end = stack[stack.length - 1];
      if (c === end) {
        if (stack.length === 1) break;
        stack.pop();
      } else if (end === QUOTE) {
        if (c === LBRACE) stack.push(RBRACE);
        else if (c === BACKSLASH) {
          if (this.cp(1) === LPAREN) {
            stack.push(RPAREN);
            this.pos += 2;
          } else this.scanEscapeSequence([]);
          continue;
        }
      } else if (end === DOLLAR) {
        if (c === BACKSLASH && this.cp(1) === DOLLAR) this.pos += 1;
      } else if (end !== BACKTICK) {
        if (c === QUOTE || c === BACKTICK || c === DOLLAR) stack.push(c);
        else if (c === HASH) {
          const prefix = this.pos;
          while (this.cp() === HASH) this.pos += 1;
          if (this.cp() === QUOTE) this.skipExtendedString(this.pos - prefix);
          continue;
        } else if (c === SLASH && this.cp(1) === SLASH) {
          this.skipUntilLinebreak();
          break;
        } else if (c === SLASH && this.cp(1) === STAR) {
          const comment = this.pos;
          if (!this.skipBlockComment(true)) {
            // Recover at the delimiter so the sub-parser can report the
            // unterminated comment without losing the rest of the string.
            this.pos = comment + 2;
            while (!this.atEnd() && !this.atLinebreak() && this.cp() !== end)
              this.pos += codePointLength(this.cp());
          }
          continue;
        } else if (
          (end === RBRACE && c === LBRACE) ||
          (end === RPAREN && c === LPAREN)
        )
          stack.push(end);
      }
      this.pos += codePointLength(c);
    }
    if (this.cp() !== closer && inLine) {
      // Keep the final quote for the enclosing string in `"value {x"`.
      const lastQuote = this.source.lastIndexOf('"', this.pos - 1);
      if (lastQuote >= start) this.pos = lastQuote;
    }
    const span: SourceSpan = { start, end: this.pos };
    if (!braced) diagnostics.push(['legacy-interpolation']);
    if (this.cp() === closer) this.pos += 1;
    else if (braced) diagnostics.push(['closing-bracket-expected', '}']);
    return span;
  }

  /** Ordinary and raw multiline strings share the indentation and line
   * break rules. Raw strings keep backslashes and braces as written. */
  private scanMultilineString(hashCount = 0): Token {
    const start = this.pos - hashCount;
    const hashes = '#'.repeat(hashCount);
    const closing = '"""' + hashes;
    this.pos += 3; // `"""`

    // Anything after the opening `"""` up to the linebreak must be inline
    // whitespace only.
    this.skipInlineSpaces();
    if (!this.atLinebreak() && !this.atEnd()) {
      return this.makeToken('STRING', start, {
        parts: [''],
        diagnostics: ['multiline-string-expected'],
      });
    }
    this.skipLinebreak();

    const diagnostics: DiagnosticMessage[] = [];
    let unmatchedBraces: number[] | undefined;

    // Collect lines. Each line is an ordered list of segments (cooked string /
    // interpolation span) plus a `continues` flag (line ended with `\`).
    const lines: { segments: StringPart[]; continues: boolean }[] = [];
    let segments: StringPart[] = [];
    let text = '';
    let closed = false;
    let prefix = '';

    while (!this.atEnd()) {
      const c = this.cp();

      // Closing `"""`? The text accumulated on this line is the indentation
      // prefix.
      if (c === QUOTE && this.source.startsWith(closing, this.pos)) {
        prefix = text;
        this.pos += closing.length;
        closed = true;
        break;
      }

      if (isLinebreak(c)) {
        if (text) segments.push(text);
        text = '';
        lines.push({ segments, continues: false });
        segments = [];
        this.skipLinebreak();
        continue;
      }

      if (hashCount > 0) {
        text += String.fromCodePoint(c);
        this.pos += codePointLength(c);
        continue;
      }

      if (c === BACKSLASH && this.isContinuation()) {
        // Line continuation: drop the `\`, trailing inline whitespace, and the
        // newline; the next line joins directly.
        if (text) segments.push(text);
        text = '';
        lines.push({ segments, continues: true });
        segments = [];
        this.consumeContinuation();
        continue;
      }

      if (c === LBRACE || (c === BACKSLASH && this.cp(1) === LPAREN)) {
        if (text) segments.push(text);
        text = '';
        segments.push(this.scanInterpolationSpan(diagnostics));
        continue;
      }

      if (c === BACKSLASH) {
        text += this.scanEscapeSequence(diagnostics);
        continue;
      }

      if (c === RBRACE) (unmatchedBraces ??= []).push(this.pos);
      text += String.fromCodePoint(c);
      this.pos += codePointLength(c);
    }

    if (!closed) {
      // Unterminated: flush the pending line and report.
      if (text) segments.push(text);
      if (segments.length > 0) lines.push({ segments, continues: false });
      diagnostics.push([
        'string-literal-closing-delimiter-expected',
        hashes + '"""',
      ]);
    }

    // Validate the closing indentation and strip it from each nonblank line.
    let validPrefix = true;
    for (const ch of prefix) if (ch !== ' ' && ch !== '\t') validPrefix = false;

    if (!validPrefix) diagnostics.push('multiline-whitespace-expected');
    else if (prefix.length > 0) {
      for (const line of lines) {
        if (this.isBlankLine(line.segments)) continue;
        const head = line.segments[0];
        if (typeof head === 'string' && head.startsWith(prefix)) {
          line.segments[0] = head.slice(prefix.length);
        } else {
          // Every nonblank line MUST begin with the closing indentation.
          diagnostics.push('multiline-whitespace-expected');
          break;
        }
      }
    }

    // Assemble the parts: join lines with `\n`, except continued lines join
    // directly to the following line.
    const parts: StringPart[] = [];
    let acc = '';
    for (let i = 0; i < lines.length; i++) {
      for (const seg of lines[i].segments) {
        if (typeof seg === 'string') {
          acc += seg;
        } else {
          if (acc) {
            parts.push(acc);
            acc = '';
          }
          parts.push(seg);
        }
      }
      const isLast = i === lines.length - 1;
      if (!isLast && !lines[i].continues) acc += '\n';
    }
    if (acc || parts.length === 0) parts.push(acc);

    // Report a bare brace only for a closed, otherwise valid string.
    if (unmatchedBraces !== undefined && diagnostics.length === 0)
      diagnostics.push(['unexpected-symbol', '}']);
    return this.makeToken('STRING', start, {
      parts,
      unmatchedBraces,
      diagnostics: diagnostics.length > 0 ? diagnostics : undefined,
    });
  }

  /** A blank line has no interpolation spans and only whitespace text. */
  private isBlankLine(segments: StringPart[]): boolean {
    for (const seg of segments) {
      if (typeof seg !== 'string') return false;
      for (const ch of seg) if (ch !== ' ' && ch !== '\t') return false;
    }
    return true;
  }

  /** At a `\`: is it a line continuation (`\` + inline spaces + linebreak)? */
  private isContinuation(): boolean {
    let i = this.pos + 1;
    while (this.codeAt(i) === SPACE || this.codeAt(i) === TAB) i += 1;
    return i >= this.source.length || isLinebreak(this.codeAt(i));
  }

  /** Consume a `\` continuation: the `\`, trailing inline spaces, and newline. */
  private consumeContinuation(): void {
    this.pos += 1; // `\`
    this.skipInlineSpaces();
    this.skipLinebreak();
  }

  //
  // ─── Escape sequences ─────────────────────────────────────────────────────
  //
  // Return cooked replacement text and append any diagnostics. An invalid
  // escape returns its source text (backslash + character) so input is not
  // silently dropped.
  //
  // An escape never takes in a line break or reads past the end of the
  // source, so that an unclosed single-line string ends at the end of its
  // line and its token ends inside the source (CE-1579). A malformed `\u`
  // escape never takes in the closing quote either (CE-1781).
  //

  private scanEscapeSequence(diagnostics: DiagnosticMessage[]): string {
    const bs = this.pos; // at the backslash
    const next = this.cp(1);

    const replacement = REVERSED_ESCAPED_CHARS.get(next);
    if (replacement !== undefined) {
      this.pos = bs + 2;
      return String.fromCodePoint(replacement);
    }

    if (next < 0 || isLinebreak(next)) {
      // A `\` at the end of the line or of the source (`"C:\`).
      this.pos = bs + 1;
      diagnostics.push(['invalid-escape-sequence', '\\']);
      return '\\';
    }

    if (next !== 0x75) {
      // Not `\u…`: an unrecognized escape such as `\z`.
      const text = '\\' + String.fromCodePoint(next);
      this.pos = bs + 1 + codePointLength(next);
      diagnostics.push(['invalid-escape-sequence', text]);
      return text;
    }

    // Unicode escape: `\u0041` (exactly 4 hex digits) or `\u{41}` (1 to 8
    // hex digits).
    //
    // The escape takes in hex digits only, and the `}` that follows them in
    // the braced form. A malformed escape therefore ends before the first
    // character that is not a hex digit: the closing quote still closes the
    // string, and a `\` still starts the next escape or interpolation. Every
    // hex digit is one UTF-16 code unit.
    let i = bs + 2; // after `\u`
    const braced = this.codeAt(i) === LBRACE_ESCAPE;
    if (braced) i += 1;
    const digitsStart = i;
    const maxDigits = braced ? 8 : 4;
    let code = 0;
    while (i - digitsStart < maxDigits) {
      const digit = HEX_DIGITS.get(this.codeAt(i));
      if (digit === undefined) break;
      code = 16 * code + digit;
      i += 1;
    }
    const count = i - digitsStart;
    let valid = braced ? count > 0 : count === 4;
    if (braced) {
      if (this.codeAt(i) === RBRACE_ESCAPE) i += 1;
      else valid = false;
    }
    this.pos = i;

    if (!valid) {
      // The message quotes the escape as written (`\u12`, `\u{`).
      diagnostics.push([
        'invalid-unicode-codepoint-string',
        this.source.slice(bs, i),
      ]);
      return '�';
    }
    if (code > 0x10ffff) {
      diagnostics.push([
        'invalid-unicode-codepoint-value',
        'U+' + ('00000' + code.toString(16)).slice(-8).toUpperCase(),
      ]);
      return '�';
    }
    if (code >= 0xd800 && code <= 0xdfff) {
      diagnostics.push([
        'invalid-unicode-codepoint-value',
        'U+' + ('0000' + code.toString(16)).slice(-4).toUpperCase(),
      ]);
      return '�';
    }
    return String.fromCodePoint(code);
  }
}

/** Convenience: tokenize `source` into a `Token[]`. Lexical errors never
 * throw; an explicitly supplied expired deadline still cancels the scan. */
export function tokenize(source: string, deadline?: DeadlineFrame): Token[] {
  return new Lexer(source, deadline).tokenize();
}
