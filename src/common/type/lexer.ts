import { EMOJIS_AT, isValidSymbol } from '../../math-json/symbols.js';
import {
  isSubscript,
  isSuperscript,
  SUBSCRIPT_UNICODE,
} from '../script-characters.js';

export type TokenType =
  // Literals
  | 'IDENTIFIER'
  | 'STRING_LITERAL'
  | 'NUMBER_LITERAL'
  // A name between backticks, or a bare name with a character that is not
  // ASCII (`θ`). It names a parameter, a field or a symbol, never a type.
  | 'VERBATIM_STRING'
  // Keywords
  | 'TRUE'
  | 'FALSE'
  | 'NAN'
  | 'INFINITY'
  | 'PLUS_INFINITY'
  | 'MINUS_INFINITY'
  | 'COMPLEX_INFINITY'
  // Operators
  | '|'
  | '&'
  | '!'
  | '->'
  | '^'
  // Punctuation
  | '('
  | ')'
  | '<'
  | '>'
  | '['
  | ']'
  | '{'
  | '}'
  | ','
  | ':'
  | '?'
  | '='
  | '*'
  | '+'
  | '.'
  | '..'
  | '<..'
  | '..<'
  | 'x'
  // Special
  | 'EOF'
  | 'WHITESPACE';

export interface Token {
  type: TokenType;
  value: string;
  position: number;
  /** The offset just past the token. The `value` of a name or of a string can
   * be shorter or longer than its source. */
  end: number;
  line: number;
  column: number;
}

export interface LexerError {
  message: string;
  position: number;
  line: number;
  column: number;
}

/**
 * The double-struck letters the type grammar admits as spellings of a
 * primitive number type: `ℝ` (real), `ℤ` (integer), `ℚ` (rational), `ℂ`
 * (complex) and `ℕ` (the non-negative integers, `integer<0..>`). Each is one
 * UTF-16 unit, so the lexer can test a single character.
 */
export function isDoubleStruckTypeGlyph(char: string): boolean {
  return (
    char === 'ℝ' || char === 'ℤ' || char === 'ℚ' || char === 'ℂ' || char === 'ℕ'
  );
}

/**
 * The glyphs that an Epsil program reads as the name of a constant
 * (`fancySymbolAlias()` in `src/epsil/characters.ts`), and that can name a
 * parameter or a field. A type gives them the same name, so that `p.π` reads
 * the field that `tuple<π: real>` declares.
 */
const NAME_ALIASES = new Map([
  ['π', 'Pi'],
  ['ⅈ', 'ImaginaryUnit'],
  ['ⅇ', 'ExponentialE'],
  ['ℂ', 'ComplexNumbers'],
  ['ℝ', 'RealNumbers'],
  ['ℕ', 'NonNegativeIntegers'],
  ['ℤ', 'Integers'],
  ['ℚ', 'RationalNumbers'],
]);

/**
 * The name that an `IDENTIFIER` or `VERBATIM_STRING` token gives to a
 * parameter, a field or a symbol. A bare double-struck letter is an
 * `IDENTIFIER` with the glyph as its value, because it can also be a type.
 */
export function nameOfToken(token: Token): string {
  if (token.type !== 'IDENTIFIER') return token.value;
  return NAME_ALIASES.get(token.value) ?? token.value;
}

/**
 * When `source` starts with `name:`, the label of a parameter or of a field,
 * the offset just past the `:`. Otherwise `undefined`.
 */
export function labelEnd(source: string): number | undefined {
  const lexer = new Lexer(source, { tolerant: true });
  const name = lexer.consumeToken();
  if (name.type !== 'IDENTIFIER' && name.type !== 'VERBATIM_STRING')
    return undefined;
  const colon = lexer.consumeToken();
  return colon.type === ':' ? colon.end : undefined;
}

export class Lexer {
  input: string;
  private pos: number = 0;
  private line: number = 1;
  private column: number = 1;
  private tokens: Token[] = [];

  /**
   * In tolerant mode the lexer does not throw on an unexpected character:
   * instead it emits a synthetic `EOF` token at that position. This is used by
   * the prefix-parse mode (`parseTypePrefix`), where a type is parsed from the
   * *start* of a string that may be followed by arbitrary trailing source (e.g.
   * ` = 5`, `, y`, `)`); the first character that cannot begin a type token
   * marks the natural end of the type.
   */
  private tolerant: boolean;

  constructor(input: string, options?: { tolerant?: boolean }) {
    this.input = input;
    this.tolerant = options?.tolerant ?? false;
  }

  // Save current lexer state for backtracking
  saveState() {
    return {
      pos: this.pos,
      line: this.line,
      column: this.column,
      tokens: [...this.tokens],
    };
  }

  // Restore lexer state for backtracking
  restoreState(state: {
    pos: number;
    line: number;
    column: number;
    tokens: Token[];
  }) {
    this.pos = state.pos;
    this.line = state.line;
    this.column = state.column;
    this.tokens = state.tokens;
  }

  /**
   * Continue lexing from the character at `position` of the input, which is
   * on the line `line` at the column `column`, and drop the tokens already
   * read ahead. The parser calls this to read the text of a token again in a
   * different way: in a dimension position, `0x2` is the shape `0 x 2`, not
   * a hexadecimal literal, so the parser takes the `0` and lexes again from
   * the `x`.
   */
  resumeAt(position: number, line: number, column: number): void {
    this.pos = position;
    this.line = line;
    this.column = column;
    this.tokens = [];
  }

  error(message: string): never {
    throw new Error(
      `Lexer error at line ${this.line}, column ${this.column}: ${message}`
    );
  }

  private peek(offset: number = 0): string {
    const index = this.pos + offset;
    return index < this.input.length ? this.input[index] : '';
  }

  private advance(): string {
    const char = this.input[this.pos++];
    if (char === '\n') {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
    return char;
  }

  private match(str: string): boolean {
    if (this.input.slice(this.pos, this.pos + str.length) === str) {
      for (let i = 0; i < str.length; i++) {
        this.advance();
      }
      return true;
    }
    return false;
  }

  private isEOF(): boolean {
    return this.pos >= this.input.length;
  }

  /**
   * Consume the trivia the type grammar ignores: whitespace, line comments
   * (from `//` to the end of the line) and block comments (from a slash-star
   * to the matching star-slash).
   *
   * Comments are skipped here rather than stripped by the callers because a
   * type string is not always written by hand in isolation: the Epsil parser
   * hands this lexer a slice of program source (a `type Name = object{…}`
   * body, an annotation), so a comment written inside a multi-line field list
   * reaches the type grammar verbatim. Without this, the `/` of the comment is
   * an unexpected character, the field list is cut short, and its braces are
   * left over as errors in the enclosing language.
   *
   * A `/` that begins neither comment form is left untouched: no rule of the
   * type grammar consumes one, so it still reaches `nextToken`'s final
   * "Unexpected character" error (or, in tolerant mode, ends the prefix
   * parse). Block comments NEST, matching the Epsil lexer's `skipBlockComment`
   * and the raw-source scanners in the Epsil parser, so the three agree on
   * where a comment ends.
   */
  private skipTrivia(): void {
    while (!this.isEOF()) {
      if (/\s/.test(this.peek())) {
        this.advance();
        continue;
      }
      if (this.peek() === '/' && this.peek(1) === '/') {
        // Line comment: consume to (but not past) the line break, which the
        // next turn of the loop skips as ordinary whitespace.
        while (!this.isEOF() && !/[\n\r\u2028\u2029]/.test(this.peek()))
          this.advance();
        continue;
      }
      if (this.peek() === '/' && this.peek(1) === '*') {
        this.skipBlockComment();
        continue;
      }
      break;
    }
  }

  /**
   * Consume a nested block comment whose opening slash-star is at the
   * current position.
   *
   * An unterminated comment consumes the rest of the input. In tolerant
   * (prefix) mode that simply ends the type — the caller is parsing a type
   * from the start of a longer source it will diagnose itself — but a
   * whole-string parse reports it, so a truncated type string fails loudly
   * instead of silently parsing as whatever preceded the comment.
   */
  private skipBlockComment(): void {
    this.advance(); // consume '/'
    this.advance(); // consume '*'
    let level = 1;
    while (level > 0 && !this.isEOF()) {
      if (this.peek() === '/' && this.peek(1) === '*') {
        level++;
        this.advance();
        this.advance();
      } else if (this.peek() === '*' && this.peek(1) === '/') {
        level--;
        this.advance();
        this.advance();
      } else this.advance();
    }
    if (level > 0 && !this.tolerant) this.error('Unterminated comment');
  }

  private readIdentifier(): string {
    let value = '';
    while (!this.isEOF() && /[a-zA-Z0-9_]/.test(this.peek())) {
      value += this.advance();
      // A qualified name `g::Point`: a type that the namespace `g` exports
      // (`import "./geometry.epsil" as g` in Epsil). The resolver reads the
      // whole name.
      if (
        this.peek() === ':' &&
        this.peek(1) === ':' &&
        /[a-zA-Z_]/.test(this.peek(2))
      ) {
        value += this.advance();
        value += this.advance();
      }
    }
    return value;
  }

  /**
   * Read the name at the current position when it has a character that is not
   * ASCII: a valid symbol name (`θ`, `Δx`, `直径`, an emoji), read as an Epsil
   * program reads it. A subscript is a part of the name (`x₁` is `x_1`), a
   * superscript ends it, and `π` is `Pi`.
   *
   * Returns `undefined`, and reads nothing, for an ASCII name and for
   * characters that are not a name.
   */
  private readNonAsciiName(): string | undefined {
    const { input, pos: start } = this;
    let end = start;
    while (/[a-zA-Z0-9_]/.test(input.charAt(end))) end += 1;
    // Most names are ASCII: they stop here.
    if (end >= input.length || input.charCodeAt(end) < 0x80) return undefined;

    while (end < input.length) {
      const c = input.codePointAt(end)!;
      const char = String.fromCodePoint(c);
      if (isSubscript(c) || isSuperscript(c) || !/^\p{XIDC}$/u.test(char))
        break;
      end += char.length;
    }

    if (end === start) {
      EMOJIS_AT.lastIndex = start;
      end += EMOJIS_AT.exec(input)?.[0].length ?? 0;
      if (end === start) return undefined;
    }

    let name = input.slice(start, end).normalize('NFC');
    // A number-set glyph with no subscript stays a glyph: it can be a type.
    if (!isDoubleStruckTypeGlyph(name) || isSubscript(input.charCodeAt(end)))
      name = NAME_ALIASES.get(name) ?? name;

    let subscript = '';
    let subscriptEnd = end;
    while (isSubscript(input.charCodeAt(subscriptEnd))) {
      subscript += SUBSCRIPT_UNICODE.get(input.charCodeAt(subscriptEnd))!;
      subscriptEnd += 1;
    }
    // A run with a sign or a parenthesis (`xₖ₊₁`) is not a part of a name.
    if (/^[a-z0-9]+$/i.test(subscript)) {
      name += '_' + subscript;
      end = subscriptEnd;
    }

    // An ASCII name before a character that is not a part of it (`real²`).
    if (/^[a-zA-Z0-9_]*$/.test(input.slice(start, end))) return undefined;
    if (!isValidSymbol(name)) return undefined;

    while (this.pos < end) this.advance();
    return name;
  }

  private readVerbatimString(): string {
    if (!this.match('`')) return '';

    let value = '';
    while (!this.isEOF() && this.peek() !== '`') {
      if (this.match('\\`')) {
        value += '`';
      } else if (this.match('\\\\')) {
        value += '\\';
      } else {
        value += this.advance();
      }
    }

    if (this.isEOF()) {
      this.error('Unterminated verbatim string');
    }

    this.advance(); // consume closing backtick
    return value;
  }

  private readStringLiteral(): string {
    const quote = this.advance(); // consume opening quote
    let value = '';

    while (!this.isEOF() && this.peek() !== quote) {
      if (this.match('\\' + quote)) {
        value += quote;
      } else if (this.match('\\\\')) {
        value += '\\';
      } else {
        value += this.advance();
      }
    }

    if (this.isEOF()) {
      this.error('Unterminated string literal');
    }

    this.advance(); // consume closing quote
    return value;
  }

  private readNumber(): string {
    let value = '';

    // Handle sign
    if (this.peek() === '-' || this.peek() === '+') {
      value += this.advance();
    }

    // Handle hex and binary. The token keeps the source spelling, with the
    // sign first (`-0x10`, `0B11`): the parser decodes it by its radix
    // (`parseNumberLiteral()` in `parser.ts`). The digits can be missing
    // (`0x`): a dimension reads `0xN` as `0 x N`, and a value position
    // refuses a literal with no digits.
    if (this.peek() === '0' && /[xX]/.test(this.peek(1))) {
      value += this.advance() + this.advance();
      while (!this.isEOF() && /[0-9a-fA-F]/.test(this.peek())) {
        value += this.advance();
      }
      return value;
    }

    if (this.peek() === '0' && /[bB]/.test(this.peek(1))) {
      value += this.advance() + this.advance();
      while (!this.isEOF() && /[01]/.test(this.peek())) {
        value += this.advance();
      }
      return value;
    }

    // Handle decimal
    while (!this.isEOF() && /[0-9]/.test(this.peek())) {
      value += this.advance();
    }

    // Handle decimal point
    if (this.peek() === '.' && /[0-9]/.test(this.peek(1))) {
      value += this.advance(); // consume '.'
      while (!this.isEOF() && /[0-9]/.test(this.peek())) {
        value += this.advance();
      }
    }

    // Handle scientific notation
    if (this.peek() === 'e' || this.peek() === 'E') {
      value += this.advance();
      if (this.peek() === '+' || this.peek() === '-') {
        value += this.advance();
      }
      while (!this.isEOF() && /[0-9]/.test(this.peek())) {
        value += this.advance();
      }
    }

    return value;
  }

  /** A token that ends at the current position. `length` is the number of
   * source characters that it covers. */
  private createToken(
    type: TokenType,
    value: string,
    length: number = value.length
  ): Token {
    return {
      type,
      value,
      position: this.pos - length,
      end: this.pos,
      line: this.line,
      column: this.column - length,
    };
  }

  private nextToken(): Token | null {
    this.skipTrivia();

    if (this.isEOF()) {
      return this.createToken('EOF', '');
    }

    const start = this.pos;
    const char = this.peek();

    // Two-character operators
    if (this.match('->')) {
      return this.createToken('->', '->');
    }
    // Open-endpoint range markers (ranged types, 2026-08-28): `<..` after
    // a lower bound spells "bound < x", `..<` before an upper bound spells
    // "x < bound". Both are compound tokens — marker adjacency is
    // lexically mandatory, so `0 < ..` never forms a marker — and are
    // tried before the plain `..` and `<` tokens they would otherwise
    // split into.
    // Adjacency is enforced HERE: `<..` forms only when the `<` touches the
    // character before it (the bound), and `..<` only when the `<` touches
    // the character after it — so `0 <..` and `..< 3` lex as the plain
    // tokens they would be read as, and the parser rejects them.
    if (
      this.peek() === '<' &&
      this.input.startsWith('<..', this.pos) &&
      this.pos > 0 &&
      // The character before must be part of a BOUND (a digit, `∞`/`oo`, a
      // sign, a decimal point): after the opening bracket `real<..<3>` the
      // `<` is that bracket, not a marker, and `real <..` is not adjacent.
      // A hexadecimal bound can end with a letter digit (`0xA<..`), so the
      // whole literal before the `<` is checked for it. No lookbehind here:
      // Safari supports them only from 16.4 (see no-lookbehind.test.ts).
      (/[0-9.∞o+-]/.test(this.input[this.pos - 1]) ||
        /(?:^|[^0-9A-Za-z_])0[xX][0-9a-fA-F]+$/.test(
          this.input.slice(0, this.pos)
        ))
    ) {
      this.match('<..');
      return this.createToken('<..', '<..');
    }
    if (
      this.input.startsWith('..<', this.pos) &&
      this.pos + 3 < this.input.length &&
      !/\s/.test(this.input[this.pos + 3])
    ) {
      this.match('..<');
      return this.createToken('..<', '..<');
    }
    if (this.match('..')) {
      return this.createToken('..', '..');
    }
    if (this.match('+∞') || this.match('+oo')) {
      return this.createToken(
        'PLUS_INFINITY',
        this.input.slice(start, this.pos)
      );
    }
    if (this.match('-∞') || this.match('-oo')) {
      return this.createToken(
        'MINUS_INFINITY',
        this.input.slice(start, this.pos)
      );
    }
    // The unsigned complex infinity. `~` starts no other token, so any other
    // use of it stays the error (or, in tolerant mode, the end of the type)
    // that it is today.
    if (this.match('~∞') || this.match('~oo')) {
      return this.createToken(
        'COMPLEX_INFINITY',
        this.input.slice(start, this.pos)
      );
    }
    if (this.match('+infinity') || this.match('+Infinity')) {
      return this.createToken(
        'PLUS_INFINITY',
        this.input.slice(start, this.pos)
      );
    }
    if (this.match('-infinity') || this.match('-Infinity')) {
      return this.createToken(
        'MINUS_INFINITY',
        this.input.slice(start, this.pos)
      );
    }

    // Names and keywords (check this before single character tokens)
    const isAsciiName = /[a-zA-Z_]/.test(char);
    if (isAsciiName || char > '\x7f') {
      const name = this.readNonAsciiName();
      // A double-struck letter that names a number set is an IDENTIFIER whose
      // value is the glyph itself; the parser maps it to the primitive it
      // spells (`ℝ` → `real`, see `GLYPH_TYPE_ALIASES` in `parser.ts`).
      //
      // The glyph names a type only when it is the whole name: `ℝfoo` and
      // `ℝ2` are not `real` followed by `foo` or `2`. Otherwise, a prefix
      // parse of `ℝfoo = 3` would end after one character, and the Epsil
      // parser, which resumes just past the type, would skip the rest of its
      // `ℝfoo` token without a diagnostic.
      if (name !== undefined && isDoubleStruckTypeGlyph(name))
        return this.createToken('IDENTIFIER', name);
      if (name !== undefined)
        return this.createToken('VERBATIM_STRING', name, this.pos - start);
    }

    if (isAsciiName) {
      const value = this.readIdentifier();

      // Check for keywords
      switch (value) {
        case 'true':
          return this.createToken('TRUE', value);
        case 'false':
          return this.createToken('FALSE', value);
        // The exact-lowercase `nan` and `infinity` are the names of the two
        // numeric PRIMITIVE types, so they fall through as identifiers and the
        // parser reads them with every other primitive name. The capitalized
        // spellings and the `oo`/`∞` symbols stay VALUE literals: they are how
        // a signature writes the singleton `oo`, and nothing names a primitive
        // `NaN` or `Infinity`.
        // `Indeterminate` is an input spelling of `NaN`: it reads as the
        // same value literal.
        case 'NaN':
        case 'Indeterminate':
          return this.createToken('NAN', value);
        case 'Infinity':
        case 'oo':
          return this.createToken('INFINITY', value);
        default:
          return this.createToken('IDENTIFIER', value);
      }
    }

    // Single-character operators and punctuation
    switch (char) {
      case '|':
        this.advance();
        return this.createToken('|', '|');
      case '&':
        this.advance();
        return this.createToken('&', '&');
      case '!':
        this.advance();
        return this.createToken('!', '!');
      case '^':
        this.advance();
        return this.createToken('^', '^');
      case '(':
        this.advance();
        return this.createToken('(', '(');
      case ')':
        this.advance();
        return this.createToken(')', ')');
      case '<':
        this.advance();
        return this.createToken('<', '<');
      case '>':
        this.advance();
        return this.createToken('>', '>');
      case '[':
        this.advance();
        return this.createToken('[', '[');
      case ']':
        this.advance();
        return this.createToken(']', ']');
      case '{':
        // Braces delimit the field list of a `record{…}` / `object{…}` type.
        // They are ordinary tokens, so in TOLERANT (prefix) mode a brace no
        // longer ends the scan by itself; the parser is what decides whether a
        // `{` continues the type. It only ever consumes one directly after
        // `record`/`object` and only when the text after it looks like a field
        // list, so an Epsil block body (`… -> string { … }`) is left
        // unconsumed and still ends the prefix parse.
        this.advance();
        return this.createToken('{', '{');
      case '}':
        this.advance();
        return this.createToken('}', '}');
      case ',':
        this.advance();
        return this.createToken(',', ',');
      case ':':
        this.advance();
        return this.createToken(':', ':');
      case '?':
        this.advance();
        return this.createToken('?', '?');
      case '=':
        // The `=` that introduces the default value of a function parameter,
        // `(x: number, k: number = 2) -> number`. A `=` followed by `=` or
        // `>` is not this token: it stays an unexpected character, so in
        // tolerant (prefix) mode `==` and `=>` still end the type, as every
        // `=` did before this token existed.
        if (this.peek(1) === '=' || this.peek(1) === '>') break;
        this.advance();
        return this.createToken('=', '=');
      case '*':
        this.advance();
        return this.createToken('*', '*');
      case '.':
        // No grammar rule consumes a lone `.` anymore (it terminated the
        // REMOVED prefix `forall` clause), but the token is kept so the
        // parser's legacy-`forall` migration diagnostic can recognize
        // `forall T. …` instead of failing with a raw lexer error. (`..`, the
        // numeric-range separator, is matched before this switch; a decimal
        // point is consumed by `readNumber`.)
        this.advance();
        return this.createToken('.', '.');
      case '+':
        if (/[0-9]/.test(this.peek(1))) {
          return this.createToken('NUMBER_LITERAL', this.readNumber());
        }
        this.advance();
        return this.createToken('+', '+');
      case 'x':
        // Treat 'x' as TIMES only in dimension contexts (like 2x3)
        // Check if it's between numbers
        if (/[0-9]/.test(this.peek(1))) {
          this.advance();
          return this.createToken('x', 'x');
        }
        // Otherwise it should be treated as identifier, but we already checked for that
        // This case should not be reached often
        this.advance();
        return this.createToken('x', 'x');
    }

    // String literals
    if (char === '"' || char === "'") {
      const value = this.readStringLiteral();
      return this.createToken('STRING_LITERAL', value, this.pos - start);
    }

    // Verbatim strings
    if (char === '`') {
      const value = this.readVerbatimString();
      return this.createToken('VERBATIM_STRING', value, this.pos - start);
    }

    // Numbers
    if (/[0-9]/.test(char) || (char === '-' && /[0-9]/.test(this.peek(1)))) {
      const number = this.readNumber();

      // Special case: if number is followed immediately by 'x' and then another number,
      // treat it as a dimension pattern (like 2x3)
      if (this.peek() === 'x' && /[0-9]/.test(this.peek(1))) {
        // Don't consume the 'x' here, let it be handled as TIMES token
      }

      return this.createToken('NUMBER_LITERAL', number);
    }

    // This was moved up before single character tokens

    // Special Unicode symbols
    if (char === '∞') {
      this.advance();
      return this.createToken('INFINITY', '∞');
    }

    // In tolerant (prefix) mode, an unexpected character is not an error: it
    // marks the end of the parseable type. Report it as EOF so the parser
    // stops without consuming it.
    if (this.tolerant) return this.createToken('EOF', '');

    this.error(`Unexpected character: ${char}`);
  }

  tokenize(): Token[] {
    const tokens: Token[] = [];

    while (!this.isEOF()) {
      const token = this.nextToken();
      if (token) {
        tokens.push(token);
        if (token.type === 'EOF') break;
      }
    }

    return tokens;
  }

  peekToken(): Token {
    if (this.tokens.length === 0) {
      const token = this.nextToken();
      if (token) this.tokens.push(token);
    }
    return this.tokens[0] || this.createToken('EOF', '');
  }

  consumeToken(): Token {
    if (this.tokens.length === 0) {
      const token = this.nextToken();
      if (token) return token;
    }
    return this.tokens.shift() || this.createToken('EOF', '');
  }

  matchToken(type: TokenType): boolean {
    const token = this.peekToken();
    if (token.type === type) {
      this.consumeToken();
      return true;
    }
    return false;
  }

  expectToken(type: TokenType): Token {
    const token = this.consumeToken();
    if (token.type !== type) {
      this.error(`Expected ${type}, got ${token.type}`);
    }
    return token;
  }
}
