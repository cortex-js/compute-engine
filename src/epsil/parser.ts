import { selectorBody, endInnerBracket } from './selector-syntax.js';
import { MathJsonExpression, MathJsonSymbol } from '../math-json/types.js';
import {
  LITERAL_PARAM_PREFIX,
  isLiteralParamName,
} from '../math-json/symbols.js';
import { Origin } from '../common/debug.js';
import { checkDeadline, type DeadlineFrame } from '../common/interruptible.js';
import {
  parseType,
  parseTypeParameterClause,
  parseTypePrefix,
} from '../common/type/parse.js';
import { labelEnd } from '../common/type/lexer.js';
import { EFFECT_LABELS } from '../common/type/effects.js';
import type {
  FunctionSignature,
  Type,
  TypeResolver,
} from '../common/type/types.js';
import { typeToString } from '../common/type/serialize.js';
import {
  DECLARED_MISSING_MESSAGE,
  declaredTypeNamesMissing,
} from '../common/type/utils.js';
import { TypeVariableError } from '../common/type/instantiate.js';
import {
  isStringObject,
  mapArgs,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import {
  DIGITS,
  FANCY_UNICODE,
  HEX_DIGITS,
  ROOT_SIGN_UNICODE,
} from './characters.js';
import {
  DiagnosticMessage,
  FatalParsingError,
  type Fixit,
  ParsingDiagnostic,
} from './diagnostics.js';
import { UNIT_DOT, isUnitDot, isUnitProduct, unitEnd } from './unit-literal.js';
import { NO_PARAMETER_SIGNATURE } from './utils.js';
import { unitSpelling } from '../compute-engine/numerics/unit-aliases.js';
import { getUnitDimension } from '../compute-engine/numerics/unit-data.js';
import { tokenize } from './lexer.js';
import {
  CONDITIONAL_PRECEDENCE,
  OperatorDef,
  TYPE_TEST_PRECEDENCE,
  infixOperatorForSymbol,
  operatorDefByName,
  postfixOperatorForSymbol,
  prefixOperatorForSymbol,
} from './operators.js';
import {
  CONTEXTUAL_STATEMENT_WORDS,
  HARD_RESERVED_WORDS,
  LITERAL_WORDS,
  RESERVED_WORDS,
} from './reserved-words.js';
import { SourceSpan, Token, TokenType } from './tokens.js';
import { CHAINABLE_COMPARISONS } from '../compute-engine/latex-syntax/comparison-chain.js';

/** Precedence of the prefix operators (`-`, `!`, and fancy aliases). Read from
 * the shared table so it can never drift. */
const PREFIX_PRECEDENCE = prefixOperatorForSymbol('!')!.precedence;

/** Precedence of `Multiply`, used for invisible multiplication (`2x`). Read
 * from the shared table so it stays in sync. */
const MULTIPLY_PRECEDENCE = infixOperatorForSymbol('*')!.precedence;

/** Precedence of a superscript exponent (`x²`) and of a subscript (`xₖ₊₁`).
 * A script is written against its operand, so it binds like the postfix
 * factorial — tighter than every infix operator, `^` included: `2^x²` is
 * `2^(x^2)` and `-x²` is `-(x^2)`, as the written form reads. Read from the
 * shared table so it stays in sync with the other postfix operator. */
const SCRIPT_PRECEDENCE = postfixOperatorForSymbol('!')!.precedence;

/** The minimum precedence at which a radical sign (`√`, `∛`, `∜`) parses its
 * operand. The operand is what a function call would take: postfix clauses
 * and scripts (`√x²` is `Sqrt(x^2)`, `√f(x)` is `Sqrt(f(x))`), another
 * prefix operator (`√-x`, `√√2`), but not an infix operator — `√x^2` is
 * `Sqrt(x)^2` and `√2x` is `Sqrt(2)·x`. This is how Lean reads `√`, and it
 * keeps `√2x` the "√2 times x" every reader expects. */
const ROOT_OPERAND_PRECEDENCE = infixOperatorForSymbol('^')!.precedence + 1;

/** Bound recursive expression descent before the JavaScript stack becomes
 * the language's accidental resource limit. */
const MAX_EXPRESSION_NESTING = 256;
const EXPRESSION_NESTING_ABORT = Symbol('expression-nesting-abort');

/** The legacy spelling of the mapsto arrow, replaced by `=>`. Still lexed and
 * parsed as the arrow, but reported (`mapsto-arrow-legacy`) with a fixit. */
const LEGACY_MAPSTO_ARROW = '|->';

/** The codes of the diagnostics that expect more input. At the end of the
 * input such a diagnostic is `incomplete` (`ParsingDiagnostic.incomplete`):
 * more text can remove the error. */
const INCOMPLETE_CODES: ReadonlySet<string> = new Set([
  'closing-bracket-expected',
  'conditional-else-expected',
  'dictionary-entry-expected',
  'dictionary-key-value-expected',
  'end-of-comment-expected',
  'expression-expected',
  'if-let-equal-expected',
  'literal-expected',
  'match-case-arrow-expected',
  'opening-bracket-expected',
  'primary-expected',
  'protocol-member-signature-expected',
  'protocol-name-expected',
  'string-literal-closing-delimiter-expected',
  'string-literal-opening-delimiter-expected',
  'symbol-expected',
  'type-annotation-error',
  'unexpected-symbol',
  'while-let-equal-expected',
]);

/** The codes of the lexical diagnostics of a token that is not closed. On the
 * last token of the input such a diagnostic is `incomplete`. */
const UNCLOSED_TOKEN_CODES: ReadonlySet<string> = new Set([
  'closing-bracket-expected',
  'end-of-comment-expected',
  'string-literal-closing-delimiter-expected',
  'string-literal-opening-delimiter-expected',
  'unbalanced-verbatim-symbol',
]);

/** The types of the tokens that can end an operand, so that an operator after
 * one of them is in infix position. */
const OPERAND_END_TOKENS: ReadonlySet<TokenType> = new Set<TokenType>([
  'NUMBER',
  'SYMBOL',
  'VERBATIM_SYMBOL',
  'STRING',
  'LATEX_ISLAND',
  'SUPERSCRIPT',
  'SUBSCRIPT',
  'CLOSE_PAREN',
  'CLOSE_BRACKET',
  'CLOSE_BRACE',
]);

/** The two rows a bare `=` resolves to. Reading them from the shared table
 * keeps the positional `=` identical to the explicit spellings — same head,
 * same precedence, same associativity, same relational chaining. */
const ASSIGN_OPERATOR = infixOperatorForSymbol(':=')!;
const EQUAL_OPERATOR = infixOperatorForSymbol('==')!;

/** The characters that can head a prefix operator run (`-x`, `!a`, `+3`). */
const PREFIX_SIGILS = new Set(['!', '-', '+']);

/** The bare words admitted in a definition's **effect specifier slot** — the
 * Swift-style position between the parameter list and `->`
 * (`function roll(n) random -> integer { … }`). The effect labels (the closed
 * `EFFECT_LABELS` roster, spread below so a label admission needs no edit
 * here) plus the two set spellings `any` (unknown effects) and `pure`
 * (stated-empty). See
 * `docs/EFFECTS-MODEL.md`, "Epsil surface". */
const EFFECT_SPECIFIER_WORDS: ReadonlySet<string> = new Set<string>([
  ...EFFECT_LABELS,
  'any',
  'pure',
]);

/** The ALGEBRAIC words a definition's specifier slot also accepts, alongside
 * the effect words: `function op(a, b) commutative associative -> number {…}`.
 * They are definition ATTRIBUTES (the operator flags the engine applies when a
 * call is canonicalized — operand sorting, flattening, `f(f(x))` folds), not
 * part of the signature, so they leave the slot as
 * `["DefineFunction", …, {commutative: True, …}]` rather than riding on the
 * ascribed type. */
const ALGEBRAIC_SPECIFIER_WORDS: ReadonlySet<string> = new Set<string>([
  'commutative',
  'associative',
  'idempotent',
  'involution',
]);

/** Every word the specifier slot consumes — what the math-form lookahead
 * (`isMathFunctionDef`) skips between the parameter list and `->`. */
export const SPECIFIER_WORDS: ReadonlySet<string> = new Set<string>([
  ...EFFECT_SPECIFIER_WORDS,
  ...ALGEBRAIC_SPECIFIER_WORDS,
]);

/** A plain identifier — the names that can be spelled in a signature's named
 * argument list (`(n: integer)`). */
const PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The effect words of a definition's specifier slot, with their source span
 * (used to place a diagnostic on an invalid specifier). `algebraic` holds the
 * algebraic words of the same slot (`ALGEBRAIC_SPECIFIER_WORDS`), which are
 * definition attributes rather than signature effects; `words` may be empty
 * when only algebraic words were written. */
type EffectSpecifier = {
  words: string[];
  algebraic: string[];
  start: number;
  end: number;
};

/** One declaration of a definition's **type-parameter clause** —
 * `function f<T, U: number>(…)` (the M2 sugared generic form). The bound is
 * the verbatim source slice, so it re-assembles into the trailing `where`
 * clause exactly as written. */
type TypeParamDecl = { name: string; bound: string | null };

/** A parsed type-parameter clause and its source span (the span covers
 * `<` … `>` and anchors the clause's diagnostics). */
type TypeParamClause = {
  decls: TypeParamDecl[];
  start: number;
  end: number;
};

/** A type-grammar identifier (the clause's variable names live in the type
 * namespace, not the Epsil binding namespace). */
const TYPE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*/;

/** The trailing `where` clause of a definition head: the names it quantifies,
 * its verbatim source text (which rides into the assembled signature), and its
 * span. */
type WhereClause = {
  names: string[];
  text: string;
  start: number;
  end: number;
};

/** The marked parameters of a parameter list: `bind i` (a bound variable of
 * a hold definition) and `hold e` (a held parameter), each with the token of
 * its marker. */
type ParamMarkers = {
  bind: { name: string; tok: Token }[];
  hold: { name: string; tok: Token }[];
};

/** The trailing `where` clause of a CONDITIONAL conformance
 * (`type list<T> is Comparable where T is Comparable { … }`): its verbatim
 * source text, its span, and the names it binds — which are in scope for the
 * implementation block's member signatures. */
type ConformanceClause = {
  text: string;
  start: number;
  end: number;
  names: ReadonlySet<string>;
};

/** Reported for a `where` clause in an annotation position that cannot carry
 * one. Verbatim from the type layer's own nested-clause rejection
 * (`instantiate.ts`), so the two surfaces say the same thing. */
const NESTED_WHERE_CLAUSE_MESSAGE =
  'A `where` clause can only quantify a top-level signature (or one arm of an overload set), not a nested one. Parenthesize a nested clause: `((A) -> B where A, B)`';

/** The contextual variance marker of a type-parameter clause, followed by (the
 * start of) the parameter's name. Mirrors `parseTypeParameterClause`'s reader;
 * `inout` is listed first so it is preferred over its `in` prefix. */
const VARIANCE_MARKER = /^(inout|in|out)\s+(?=[A-Za-z_])/;

/** If a comment starts at `pos`, the offset just past it; otherwise `pos`
 * unchanged. Block comments NEST, as they do in the lexer. Used by the
 * raw-source scanners, which would otherwise read a commented-out `where` as
 * a real clause. */
function skipComment(src: string, pos: number): number {
  if (src[pos] !== '/') return pos;
  if (src[pos + 1] === '/') {
    let p = pos + 2;
    while (p < src.length && !/[\n\r\u2028\u2029]/.test(src[p])) p += 1;
    return p;
  }
  if (src[pos + 1] !== '*') return pos;
  let p = pos + 2;
  let level = 1;
  while (level > 0 && p < src.length) {
    if (src[p] === '/' && src[p + 1] === '*') {
      level += 1;
      p += 2;
    } else if (src[p] === '*' && src[p + 1] === '/') {
      level -= 1;
      p += 2;
    } else p += 1;
  }
  return p;
}

/** Skip a string literal starting at `pos` (its opening quote), honoring
 * backslash escapes; returns the offset just past the closing quote (or the
 * end of `src` for an unterminated one). Used by the raw-source scanners,
 * which must not read a quote's contents as syntax. */
function skipStringLiteral(src: string, pos: number): number {
  const quote = src[pos];
  pos += 1;
  while (pos < src.length && src[pos] !== quote) {
    if (src[pos] === '\\') pos += 1;
    pos += 1;
  }
  return Math.min(pos + 1, src.length);
}

/** Does this OPERATOR token, following `type Name`, head a `type` statement?
 * `=` opens the body; `<` opens a type-parameter clause. `<>` is listed too
 * because the lexer maximal-munches a run of operator characters, so the empty
 * clause of `type alias Pair<> = …` arrives as ONE token — and it must still be
 * recognized, diagnosed and recovered as a type statement. */
function isTypeStatementHead(text: string): boolean {
  return text === '=' || text === '<' || text === '<>';
}

/** A resolver that accepts EVERY name, used only to ask the type grammar a
 * purely syntactic question (see `denotesTypeTarget`). Whether a named type
 * actually exists is a semantic verdict the engine reports at execution — it
 * must not change how a statement is READ. */
const ANY_TYPE_NAME_RESOLVER: TypeResolver = {
  get names(): string[] {
    return [];
  },
  forward: () => undefined,
  resolve: (name: string) => name as any,
  // A purely syntactic reader also accepts every `where T is P` conformance.
  // The engine checks the constraint at each call site.
  conformsTo: () => true,
};

/** Does `text` denote a conformance TARGET — i.e. does it parse, in full, as a
 * type expression? This is what separates `type list<integer> is Hashable`
 * (a conformance declaration) from `type + 1 is integer` (a type test on a
 * binding named `type`, since `type` is only a contextual keyword). */
function denotesTypeTarget(text: string): boolean {
  const target = text.trim();
  if (target.length === 0) return false;
  try {
    return (
      parseTypePrefix(target, ANY_TYPE_NAME_RESOLVER).end === target.length
    );
  } catch {
    return false;
  }
}

/**
 * The name of the first head variable a conformance target BOUNDS
 * (`list<T: number>`), or `null`.
 *
 * The trailing `where` clause is the single binding site of a conditional
 * conformance, so a bound in the head has no legal reading — and the type
 * subparser would only report `Expected >, got :`. Recognized here, lexically:
 * an identifier followed by `:` inside the head's angle brackets. (A named tuple
 * element — `tuple<a: integer>` — is a legitimate `name:` inside angle
 * brackets, so the scan requires the identifier to be a bare, argument-position
 * one: it stops at the first depth-1 `,`-separated entry that is not one.)
 */
/**
 * The protocol NAME of a `protocol-in-type-position` failure raised by a type
 * resolver, or `null` for any other error.
 *
 * The name is read back out of the message: a `TypeVariableError` carries only a
 * `code` and its text through `parseType()`'s wrap, so the backticked name in
 * the message is the channel. Both resolvers that raise it (this parser's and
 * the engine's) spell the message the same way.
 */
function protocolInTypePosition(e: unknown): string | null {
  if ((e as { code?: string }).code !== 'protocol-in-type-position')
    return null;
  const text =
    (e as { rawMessage?: string }).rawMessage ??
    (e instanceof Error ? e.message : '');
  return /`([^`]+)`/.exec(text)?.[1] ?? null;
}

function boundInConformanceHead(text: string): string | null {
  const m = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*</.exec(text);
  if (m === null) return null;
  let depth = 1;
  let pos = m[0].length;
  let atEntryStart = true;
  let name: string | null = null;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === '<' || ch === '(' || ch === '[') {
      depth += 1;
      atEntryStart = false;
      pos += 1;
      continue;
    }
    if (ch === '>' || ch === ')' || ch === ']') {
      depth -= 1;
      if (depth === 0) return null;
      atEntryStart = false;
      pos += 1;
      continue;
    }
    if (ch === ',' && depth === 1) {
      atEntryStart = true;
      name = null;
      pos += 1;
      continue;
    }
    if (ch === ':' && depth === 1 && name !== null) return name;
    if (/\s/.test(ch)) {
      pos += 1;
      continue;
    }
    const id = atEntryStart
      ? /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(pos))
      : null;
    if (id === null) {
      atEntryStart = false;
      name = null;
      pos += 1;
      continue;
    }
    name = id[0];
    atEntryStart = false;
    pos += id[0].length;
  }
  return null;
}

//
// The Epsil parser turns a `Token[]` (from the Epsil `Lexer`) into a MathJSON
// expression plus a list of `ParsingDiagnostic`.
//
// It is modeled structurally on `src/common/type/parser.ts` (a `current`
// token, `advance`/`match`/`expect`) with two deliberate differences:
//
//   • It **never throws** (except the `#error` pragma, which throws a
//     `FatalParsingError` caught in `parseEpsil`). `error()` appends a
//     diagnostic and continues; `expect()` on a mismatch emits a diagnostic
//     and does not consume.
//   • It performs **panic-mode recovery** at two levels: within a bracketed
//     construct it skips to the matching closer; at the top level it skips to
//     the next statement boundary (a token preceded by a line break, or a
//     `;`). Each recovery emits exactly one diagnostic for the skipped region.
//
// Grammar for operators, calls, indexing, and collections:
//
//   quantity   = number horizontal-space+ unit-factor (("*" | "⋅") unit-factor)* ("/" unit-factor)?
//   primary    = quantity | number | symbol | verbatim-symbol | string | pragma
//              | parenthesized | tuple | list | set | dictionary
//   postfix    = primary ( call-clause | index-clause | field-clause )*   // tightest
//   unary      = prefix-op unary | postfix
//   expression = unary (postfix-op | infix-op expression | invisible-multiply)*
//   program    = shebang? (statement separator?)* EOF
//
// A `call-clause` is `( args )` and an `index-clause` is `[ args ]`, neither
// preceded by whitespace. A symbol callee `f(x)` becomes `["f", x]`; a
// compound callee `(g)(x)` becomes `["Apply", g, x]`; a number callee is never
// a call (`2(x)` is invisible multiplication). Indexing is 1-based:
// `xs[i]` → `["At", xs, i]`.
//
// `Invisible-multiply` inserts a `Multiply` (at `Multiply` precedence) when a
// number literal is immediately followed — no whitespace — by a token that
// begins a primary (`2x`, `2i`, `2(x+1)`).
//
// Precedence, associativity, and spelling come from the shared operator table
// (`operators.ts`), consumed by both parser and serializer.
//
// ─── The whitespace rule ────────────────────────────────────────────────────
//
// An infix operator continues the current expression only if it has whitespace
// on both sides or neither (recorded by `precededByWhitespace`):
//
//   • `a + b`, `a+b`  → infix.
//   • `a +b`          → NOT infix: `a` ends; `+b` begins a new (prefix)
//                        statement. This makes separator-free programs parse
//                        deterministically.
//   • `a+ b`          → `asymmetric-operator-whitespace` diagnostic; recovers
//                        by treating the operator as infix so parsing continues.
//
// A prefix operator must have **no** whitespace before its operand (`-x`, not
// `- x`). Symmetrically, a **postfix** operator (`!` Factorial) must have **no**
// whitespace before itself (`x!`, not `x !`). That abutment rule is also what
// disambiguates postfix `!` (Factorial) from prefix `!` (Not): a `!` that abuts
// the preceding operand is a postfix factorial (`x!`), while a `!` preceded by
// whitespace is not a postfix, so `x !y` ends the `x` expression and `!y`
// begins a new (prefix `Not`) statement — a separator diagnostic on one line,
// never a silent misparse. (`x!=y` stays `NotEqual`: the lexer munches `!=`
// into one token, so no `!` postfix is ever seen.)
//
// ─── Statement sequencing ───────────────────────────────────────────────────
//
// Top-level (and block-level) statements are separated by a linebreak
// (`precededByLinebreak`) or `;`. Two full expressions on one line with no
// separator are a diagnostic (no silent `Block`-juxtaposition — now that calls
// land, `f(x)` is a call, not `Block(f, x)`).
//
// The top-level shape: 0 statements → `Nothing`, 1 statement → that expression
// (not wrapped), N statements → `["Block", …]`.
//

export class Parser {
  readonly source: string;
  readonly url?: string;

  /** Absolute offset in the *original* source of position 0 of `source`.
   * Non-zero only for the recursive sub-parse of a string interpolation
   * (`{…}`) span, so its diagnostics and `sourceOffsets` land at the right
   * absolute position. */
  readonly baseOffset: number;

  readonly diagnostics: ParsingDiagnostic[] = [];

  /** Injected LaTeX parser for `$…$` islands (Part 3). Absent → an island is a
   * `latex-parsing-unavailable` diagnostic. Structurally mirrors the engine's
   * `ILatexSyntax` injection so `src/epsil` never statically imports
   * `latex-syntax`. `offset` is the source offset of the opening `$`. */
  private readonly parseLatex?: (
    latex: string,
    offset: number
  ) => MathJsonExpression;

  /** When false (the default), the host-state pragmas `#env`/`#navigator` do
   * NOT read the host environment — they emit a `host-pragma-disabled`
   * diagnostic instead (an embedded notebook must not leak host state into a
   * document at parse time). The benign pragmas (`#line`/`#column`/`#url`/
   * `#filename`/`#date`/`#time`) are always available. */
  private readonly allowHostPragmas: boolean;

  /** The value of a pragma that depends on where or when the source is
   * parsed (`#line`, `#column`, `#date`, `#time`) carries the name of the
   * pragma in the key `pragma`. The formatter compares the program before
   * and after: with the key, a line that moves, or a second that passes
   * between the two parses, is not a difference between them. */
  private readonly pragmasAsWritten: boolean;

  /** Whether a name is a function of a library of the engine, so that a math
   * style definition `name(x) := …` would replace it for every later
   * computation on the engine (`parseMathFunctionDef()`). The caller that
   * runs the program on an engine gives it. Absent, no name is a library
   * function. */
  private readonly isLibraryFunction?: (name: string) => boolean;

  private tokens: Token[];
  /** The token of a block comment that the source does not close, which the
   * constructor removed from `tokens`. `parseProgram` reports it. */
  private readonly unclosedComment: Token | null = null;
  private pos = 0;
  /** Current recursive `parseExpression` depth, bounded by
   * `MAX_EXPRESSION_NESTING`. A string interpolation is parsed by a SEPARATE
   * `Parser` instance running on the enclosing parser's JavaScript stack, so
   * that sub-parser is seeded with the enclosing depth (constructor option
   * `nestingDepth`) and the whole descent shares one budget. */
  private expressionNesting: number;
  private deadlineTick = 0;
  private readonly deadline?: DeadlineFrame;

  /** The `blockDepth` of the body of the `function` being parsed, or -1:
   * a `return` at that depth before its `}` ends the function. */
  private functionBodyDepth = -1;

  /** Stack of open-bracket tokens, for bracket-level panic recovery. */
  private brackets: Token[] = [];
  private readonly indexOpens = new WeakSet<Token>();

  private inIndex(): boolean {
    return this.indexOpens.has(this.brackets[this.brackets.length - 1]);
  }

  /** The local start offsets of the `(` tokens that open a CALL argument
   * list (`f(…)`, `c.m(…)`), as opposed to a grouping or a lambda parameter
   * list. `lambdaMistypedAsPair` reads it: a bare symbol right after the
   * call's `(` is the key of a rule argument (`f(GridLines -> [10, 10])`),
   * not a lambda parameter. */
  private callArgumentOpens = new Set<number>();
  /** The local start of the argument being parsed, for each call argument
   * list, by the offset of its `(`. */
  private callArgumentStarts = new Map<number, number>();

  /** Implicit guards accumulated while patternizing a single `match` case:
   * type tests (`n: integer`) and membership tests (`n in xs`). Reset
   * at the start of each case's pattern parse and conjoined with the explicit
   * guard. See `parseMatch`. */
  private patternGuards: MathJsonExpression[] = [];

  /** Bracket depths at which a `match` case BODY is being parsed. At the top
   * level of a case body, a linebreak followed by an infix operator must END
   * the body — the next line is a new case — rather than continue the
   * expression: without this, a case body followed by a pinned case
   * (`1 => "one"` / `== lim => …`) silently fused into `"one" == lim`, and the
   * `=>` then diagnosed. Depth-gated so parenthesized subexpressions inside
   * the body keep the ordinary continuation behavior. */
  private matchBodyStops: number[] = [];

  /** Bracket depths at which a `=>` belongs to a `match` case rather than to
   * an expression — that is, the depths at which a case's PATTERN and its
   * optional `if` GUARD are being parsed.
   *
   * The mapsto (lambda) arrow and the case arrow are the same glyph `=>`, so
   * everything a case parses before its arrow must refuse to consume one:
   * without this, `n if valid => n` reads `valid => n` as a lambda guard and
   * leaves the arm bodiless, and `xs |> f => n` in the same position is
   * swallowed whole by the pipe-stage lambda sugar. Every site that can
   * consume the arrow consults `atMapstoStop()`: the infix loop, the pattern
   * infix loop, and `pipeStageLambdaTail`.
   *
   * Depth-gated exactly like `matchBodyStops`, so a lambda genuinely wanted in
   * a guard still works when parenthesized (`n if (f => f)(n) => …`): inside
   * the parentheses `this.brackets` is deeper than the recorded depth, and the
   * arrow is an ordinary mapsto again. The stop is popped before the arm BODY
   * is parsed, so `0 => x => x + 1` reads as a case whose body is a lambda.
   */
  private mapstoStops: number[] = [];

  /** Bracket depths at which a bare `=` ends a pattern instead of being read
   * as an operator — the depths at which an `if let` head's PATTERN is being
   * parsed. In `if let [x, y] = point { … }` the `=` separates the pattern
   * from the subject; without this stop the pattern infix loop would consume
   * it and read `[x, y] = point` as one comparison-shaped pattern. Depth-gated
   * exactly like `mapstoStops`: an `=` nested inside brackets within the
   * pattern (`(a = b)`) is deeper than the recorded depth and is left to the
   * pattern grammar. Popped before the subject is parsed. */
  private assignStops: number[] = [];

  /** Type names this program may refer to in an annotation: the host-supplied
   * names (`typeNames`, seeded from the engine's type resolver) plus every name
   * declared by a `type` statement parsed so far. Consulted by `typeResolver`,
   * which is handed to every type subparse — without it even a host-declared
   * type name would fail at parse time with `Unknown type`. */
  private readonly knownTypeNames: Set<string>;

  /** The type parameters of each generic type that a `type` statement of
   * this program declares, by type name. A conformance with no `where`
   * clause (`type box<T> is Sized`) gives its members the same bounds. */
  private readonly declaredTypeParams = new Map<
    string,
    readonly TypeParamDecl[]
  >();

  /** The type parameters of a generic type that the host declared (the
   * `typeParameters` option), read when the program does not declare it. */
  private readonly hostTypeParams?: (
    name: string
  ) => readonly TypeParamDecl[] | undefined;

  /** The protocol names this program may refer to — the engine's registry,
   * seeded by `executeEpsil`, plus every name a `protocol` statement parsed so
   * far declares.
   *
   * Kept separate from {@link knownTypeNames}: a protocol name is not a type,
   * and adding one there would make `x: Comparable` parse. It is consulted on
   * the unknown-type path only, to turn a generic
   * `type-annotation-error` into the `protocol-in-type-position` guidance that
   * points at the constrained-variable spelling. */
  private readonly protocolNames: Set<string>;

  /** The local names of the `import` statements parsed so far. A name that
   * is neither a known type nor a known protocol is read as a type in an
   * annotation: it can name a type that the source of the import exports,
   * which the parse of a module does not know (the loader parses a module
   * before the module that it imports runs). The engine resolves it. */
  private readonly importedNames = new Set<string>();

  /** The local names of the whole-source imports parsed so far
   * (`import "./geometry.epsil" as g`): each one can be the module name of a
   * qualified name `g::area` and of a type `g::Point` (see
   * {@link parseQualifiedName}). */
  private readonly namespaceNames: Set<string>;

  /** Whether the program has an `import all` from a source: every unknown
   * name of an annotation can then be one of its names, and the engine
   * resolves it (see {@link importedNames}). */
  private importsAll = false;

  /** Set while {@link namesAType} asks the resolver: the names of an
   * `import all` are not deferred then. */
  private askingNamesAType = false;

  /** Resolver shim over `knownTypeNames`, handed to every `parseTypePrefix` /
   * `parseType` call. The built `Type` is discarded by this parser (parse-time
   * typing is only a syntax check), so resolving a name to the bare name is
   * enough to make the reference parse. */
  private readonly typeResolver: TypeResolver;

  /** Each known sum VARIANT name mapped to the sum that declared it — the
   * host's (`executeEpsil` reads them off the engine's type registry) plus
   * every one this program's own sum statements added.
   *
   * Consulted by the sum-sugar trigger only, and load-bearing there: a variant
   * DOES name a type once it is declared, so re-running
   * `type X = red | green` would otherwise stop reading as the sugar and
   * silently redeclare `X` as an opaque nominal whose body is a union. */
  private readonly sumVariants: Record<string, string>;

  /** Statement-block nesting depth (incremented by `parseBlock`). A type
   * belongs to the scope of the program, so a `type` statement at depth > 0
   * is a hard error (`type-declaration-not-top-level`; declarations are not
   * hoisted). The parser does not check a second declaration at depth 0: the
   * static pass and the registry report it (`type-redefinition`). */
  private blockDepth = 0;

  /** The names that a `function` statement defined earlier in each enclosing
   * block, the program first and the innermost block last (`parseBlock()`
   * pushes and pops a set). A math-style definition of such a name defines a
   * function of the program, not the library function of the same name, so
   * `function Sin(x) { 5 }` followed by `Sin(0) := 7` adds a clause, and the
   * same definition in a nested block defines a local function
   * (`parseMathFunctionDef()`). A `{…}` interpolation starts with a copy of
   * the names of the blocks around it. A `function` statement later in the block does
   * not count: the refusal is then reported, and no value is wrong. */
  private functionNameScopes: Set<string>[];

  /**
   * Lexically enclosing loop bodies (`while`/`for`) — the `break`/`continue`
   * context. Zero means "not in a loop", and those words are then a
   * `control-outside-loop` diagnostic.
   *
   * It is SAVED AND RESET TO ZERO across every function/lambda boundary, not
   * merely incremented: a `break` inside a lambda defined in a loop body must
   * not escape to that loop. This is not a style rule — the engine's `Block`
   * short-circuits on `Break`/`Continue` structurally, so a parser-only depth
   * check without the function boundary would let a `Break` returned from a
   * lambda body reach whatever loop happened to be running.
   */
  private loopDepth = 0;

  /**
   * True only while the OUTERMOST expression of a statement is being parsed —
   * the one position where a bare `=` means `Assign` rather than `Equal`.
   *
   * `parseExpression` consumes the flag on entry (reads it, then clears it),
   * so exactly one Pratt loop ever sees it true: every nested call — a call
   * argument, a collection element, a parenthesized group, an operator's right
   * operand — sees `false` and reads `=` as a comparison. `parseStatement`
   * sets it only on its fall-through expression-statement path, never around
   * the keyword heads, so an `if`/`while` condition and a `match` subject are
   * expression position too.
   */
  private assignPosition = false;

  /**
   * The `Equal` node most recently built from a BARE `=` (never from `==`).
   * Detects `a = b = 5`: the outer `=` assigns while the inner one compares,
   * an easily missed boolean assignment. Identity comparison against the
   * assignment's right operand is exact because `wrap()` returns a fresh object
   * for each node.
   */
  private lastBareEqualNode: MathJsonExpression | null = null;

  /**
   * Nodes that came out of a parenthesized group holding exactly one value —
   * `(expr)`, whose parentheses are redundant and leave no trace on the node
   * (the group returns its content, whose span excludes them).
   *
   * Only one construct cares: a mapsto LHS, where the extra pair of
   * parentheses is what distinguishes the ONE destructured parameter of
   * `((p, q)) => p && q` from the TWO parameters of `(p, q) => p && q`. Node
   * identity is exact — `wrap()` returns a fresh object per node — and holding
   * the nodes weakly keeps a parse from retaining every `(expr)` group it ever
   * saw: membership is only ever asked about a node the caller already holds.
   */
  private readonly redundantlyParenthesized = new WeakSet<object>();

  /**
   * For each node that came out of a parenthesized group holding exactly one
   * value (`(expr)` in an expression, `(p)` in a pattern), the local
   * `[start, end]` of the group, parentheses included.
   *
   * The node keeps its own span, which excludes the parentheses: checks that
   * read the authored text of a node (`(x) = 5` assigns, `(x) -> x^2` is a
   * lambda with the wrong arrow) depend on it. A node that CONTAINS the group
   * must cover the parentheses, or `(a) + (b)` spans `a) + (b`. The
   * {@link outerStart} and {@link outerEnd} helpers read this map for that.
   * With nested groups, `((a))`, the outer group is recorded last and wins.
   */
  private readonly parenthesizedSpans = new WeakMap<object, [number, number]>();
  // A lone slot in brackets can take the topic of an enclosing stage.
  private inPipeOperand = false;
  private readonly pipeSlots = new WeakSet<object>();
  // A grouped name before an arrow may still turn out to be a rule stage.
  private pendingArrows?: Map<MathJsonExpression, MathJsonExpression>;
  private readonly pairArrows = new WeakMap<object, [number, number]>();

  /**
   * The `And` nodes that {@link extendComparisonChain} made for a chain of
   * comparisons that mixes operators (`a < b <= c`). The next comparison
   * operator extends such a node instead of comparing its truth value. An
   * `And` written with `&&` is not in this set.
   */
  private readonly comparisonChains = new WeakSet<object>();

  /**
   * The relation nodes that {@link combineInfix} made from an infix operator
   * (`a < b`, `a == b`). Only such a node is a link that the next relational
   * operator can extend. A call written with its name,
   * `IdenticallyEqual(1, 1) == true`, is an operand: the result compares its
   * truth value.
   */
  private readonly infixRelations = new WeakSet<object>();

  /** Set by {@link recoverAtStatementBoundary}: the statement that just
   * returned `null` has ALREADY emitted its diagnostic and resynchronized to
   * the next statement boundary. The statement loops (`parseProgram`,
   * `parseBlock`) check and clear it: they skip their own recovery (which
   * would swallow the next statement) and carry on with the following
   * statement instead of bailing out of the block. */
  private statementRecovered = false;

  /** A second statement produced by the statement just parsed, to be appended
   * to the program right after it.
   *
   * Set ONLY by the combined declare-and-conform form
   * (`type Point = tuple<…> is Comparable`), which lowers to TWO statements:
   * a `DeclareType` followed by a `DeclareConformance`. Emitting a
   * `Block` instead is not an option — a nested `Block` pushes a scope, and
   * both statements are top-level only. Drained by `parseProgram`; the form is
   * top-level only, so `parseBlock` never sees one. */
  private pendingStatement: MathJsonExpression | null = null;

  /** The `Export` of the names of the declaration just parsed, written with
   * the `export` prefix, to be appended to the program after it and after
   * its {@link pendingStatement}: `export type Square = tuple<side: real> is
   * Shape` lowers to a `DeclareType`, a `DeclareConformance` and an
   * `Export`. Drained by `parseProgram`. */
  private pendingExport: MathJsonExpression | null = null;

  /** Whether the parser reads the statements of a whole program
   * (`parseProgram({ program: true })`), not an interpolation or a script
   * run. An `import` or `export` statement is valid only at the top level of
   * a program: here, with {@link blockDepth} 0. */
  private programLevel = false;

  /** Whether the program has a top-level statement before the current one
   * that is not an `import` and does not start with a pragma. An `import`
   * after one is `import-not-first`. */
  private nonImportSeen = false;

  /** While a `function f<T>(…)` definition HEAD is being parsed, the names its
   * type-parameter clause quantifies (G7 — the clause scopes over the head
   * only). `null` everywhere else. */
  private typeParamNames: ReadonlySet<string> | null = null;

  /** The `bind`-marked and the `hold`-marked parameters of the parameter
   * list most recently parsed (`parseParameterList`). Reset at every
   * parameter list, so the consumer must take them (`takeParamMarkers`)
   * IMMEDIATELY after its own parameter list — before parsing a body, whose
   * nested definitions parse parameter lists of their own. */
  private pendingParamMarkers: ParamMarkers = { bind: [], hold: [] };

  /** Take (and clear) the `bind` and `hold` markers of the parameter list
   * just parsed. */
  private takeParamMarkers(): ParamMarkers {
    const taken = this.pendingParamMarkers;
    this.pendingParamMarkers = { bind: [], hold: [] };
    return taken;
  }

  /** Clause names resolved during one type subparse. The type parser provides
   * an exact answer where a text scan would have to guess about nested types,
   * shadowing, and names such as `T` versus `Tx`. */
  private typeParamHits: Set<string> | null = null;

  /** Whether the source is a span of an enclosing parser's source. */
  private readonly isSpan: boolean;

  /** Whether the end of the source is the end of the input. */
  private readonly endsInput: boolean;

  /**
   * The nodes a radical sign or a superscript exponent built over a numeric
   * coefficient — `√2`, `2²`, `√√2`, `2⁻¹`. Such a node may lead an invisible
   * multiplication exactly as a bare number literal does (`√2x` is
   * `Sqrt(2)·x`, `2²x` is `2^2·x`, as `2x` is `2·x`). Membership is by node
   * identity, so only the GLYPH spellings qualify: the call `Sqrt(2)x` and
   * the infix `2^2x` are not in the set and keep their existing readings.
   */
  private glyphCoefficients = new Set<MathJsonExpression>();

  constructor(
    source: string,
    options?: {
      url?: string;
      offset?: number;
      parseLatex?: (latex: string, offset: number) => MathJsonExpression;
      allowHostPragmas?: boolean;
      pragmasAsWritten?: boolean;
      typeNames?: readonly string[];
      protocolNames?: readonly string[];
      sumVariants?: Readonly<Record<string, string>>;
      /** See `parseEpsil`. */
      typeParameters?: (name: string) => readonly TypeParamDecl[] | undefined;
      deadline?: DeadlineFrame;
      isLibraryFunction?: (name: string) => boolean;
      /** The names that `function` statements of the enclosing parser defined
       * in the blocks around a `{…}` interpolation (`functionNameScopes`). */
      functionNames?: ReadonlySet<string>;
      /** Expression-nesting depth already consumed by an enclosing parser
       * whose stack this one runs on (see `expressionNesting`). */
      nestingDepth?: number;
      /** The namespaces that the imports of the enclosing parser bind
       * (`namespaceNames`), for a `{…}` interpolation. */
      namespaceNames?: ReadonlySet<string>;
      /** The source is a span of an enclosing parser's source (a `{…}`
       * hole, the ASCII translation of a script run): the end of this source
       * is not the end of the input (see `closingBracketFixit`). */
      span?: boolean;
      /** A span that runs to the end of the input of the enclosing parser
       * (an unclosed `{` hole at the end of the source): the end of this
       * source is the end of the input (see `isIncomplete`). */
      endsInput?: boolean;
    }
  ) {
    this.source = source;
    this.url = options?.url;
    this.baseOffset = options?.offset ?? 0;
    this.isSpan = options?.span ?? false;
    this.endsInput = !this.isSpan || (options?.endsInput ?? false);
    this.parseLatex = options?.parseLatex;
    this.allowHostPragmas = options?.allowHostPragmas ?? false;
    this.pragmasAsWritten = options?.pragmasAsWritten ?? false;
    this.deadline = options?.deadline;
    this.isLibraryFunction = options?.isLibraryFunction;
    this.functionNameScopes = [new Set(options?.functionNames)];
    this.expressionNesting = options?.nestingDepth ?? 0;
    this.namespaceNames = new Set(options?.namespaceNames);
    this.knownTypeNames = new Set(options?.typeNames ?? []);
    this.hostTypeParams = options?.typeParameters;
    this.protocolNames = new Set(options?.protocolNames ?? []);
    this.sumVariants = { ...options?.sumVariants };
    const names = this.knownTypeNames;
    const protocols = this.protocolNames;
    this.typeResolver = {
      get names(): string[] {
        return [...names];
      },
      forward: () => undefined,
      // Parse-time typing is a SYNTAX check, and conformance is not a
      // syntactic property: the parser has no engine, hence no protocol
      // registry, so every `where T is P` slot is admitted here and checked at
      // the call site by the engine's own resolver (protocols design P19).
      conformsTo: () => true,
      resolve: (name: string) => {
        // A PROTOCOL in type position. The engine's own resolver makes the same
        // diagnosis on the same path (`engine-type-resolver.ts`), but the Epsil
        // parser never reaches it: it resolves annotations against its own
        // known-name set and reports `Unknown type` first. Raised as the same
        // `TypeVariableError`, so the code survives `parseType`'s wrap.
        if (!names.has(name) && protocols.has(name))
          throw new TypeVariableError(
            'protocol-in-type-position',
            `\`${name}\` is a protocol, not a type. Use a constrained variable: \`where T is ${name}\``
          );
        if (
          !names.has(name) &&
          !this.importedNames.has(name) &&
          !(this.importsAll && !this.askingNamesAType) &&
          !this.namespaceNames.has(name.split('::')[0])
        )
          return undefined;
        // Record a reference to a name the enclosing definition's clause
        // quantifies — see `typeParamHits`.
        if (this.typeParamNames?.has(name)) this.typeParamHits?.add(name);
        return name as any;
      },
    };
    this.tokens = tokenize(source, this.deadline);
    // A block comment that is not closed runs to the end of the source. The
    // parser reads it as a comment, which is valid after any token, and not
    // as a token that a statement cannot contain: the parse is the one of
    // the same source with the comment closed, and `parseProgram` adds
    // `end-of-comment-expected`. The `EOF` token takes the flags that the
    // closed comment would give it.
    const comment = this.tokens[this.tokens.length - 2];
    if (
      comment?.type === 'ERROR' &&
      comment.diagnostics?.includes('end-of-comment-expected')
    ) {
      const eof = this.tokens[this.tokens.length - 1];
      this.tokens.splice(-2, 2, {
        ...eof,
        precededByWhitespace: comment.precededByWhitespace,
        precededByLinebreak: comment.precededByLinebreak,
      });
      this.unclosedComment = comment;
    }
  }

  //
  // ─── Token cursor ─────────────────────────────────────────────────────────
  //

  private get current(): Token {
    return this.tokens[this.pos];
  }

  private peek(n = 1): Token {
    return this.tokens[Math.min(this.pos + n, this.tokens.length - 1)];
  }

  private advance(): Token {
    if (this.deadline !== undefined && (++this.deadlineTick & 0x3ff) === 0)
      checkDeadline(this.deadline);
    const token = this.current;
    if (token.type !== 'EOF') this.pos += 1;
    return token;
  }

  private match(type: TokenType): boolean {
    if (this.current.type === type) {
      this.advance();
      return true;
    }
    return false;
  }

  /** Non-consuming type test. Unlike a direct `this.current.type === …`
   * comparison, calling through a method avoids persistent control-flow
   * narrowing of the `current` accessor across later `advance()` calls. */
  private check(type: TokenType): boolean {
    return this.current.type === type;
  }

  //
  // ─── Diagnostics ──────────────────────────────────────────────────────────
  //

  /** Append a diagnostic covering the (local) `[start, end]` range. */
  private error(
    message: DiagnosticMessage,
    start: number,
    end: number,
    severity: 'warning' | 'error' = 'error'
  ): void {
    const diagnostic: ParsingDiagnostic = {
      severity,
      message,
      range: [this.baseOffset + start, this.baseOffset + end],
    };
    if (
      Array.isArray(message) &&
      message[0] === 'closing-bracket-expected' &&
      typeof message[1] === 'string'
    ) {
      const fixit = this.closingBracketFixit(message[1]);
      if (fixit !== undefined) diagnostic.fixits = [fixit];
    }
    if (this.isIncomplete(message, start)) diagnostic.incomplete = true;
    // Two parse levels can report the same error at the same place
    // (`let f = (` reports the missing expression in the parentheses and the
    // missing value of the `let`): keep one. Only the last diagnostics are
    // compared, so a long list of errors costs no quadratic time.
    if (this.repeatsRecentDiagnostic(diagnostic)) return;
    // A generic error where a recent error starts (`1 + * 2`: the missing
    // operand, then the `*` itself) is a consequence of that error.
    if (this.followsRecentError(diagnostic)) return;
    this.diagnostics.push(diagnostic);
  }

  /** Whether `diagnostic` is a generic error (`unexpected-symbol`,
   * `expression-expected`) at the start of one of the last errors. A
   * specific diagnostic is always kept. */
  private followsRecentError(diagnostic: ParsingDiagnostic): boolean {
    if (diagnostic.severity !== 'error') return false;
    const code =
      typeof diagnostic.message === 'string'
        ? diagnostic.message
        : diagnostic.message[0];
    if (code !== 'unexpected-symbol' && code !== 'expression-expected')
      return false;
    const start = diagnostic.range[0];
    const first = Math.max(0, this.diagnostics.length - 4);
    for (let i = this.diagnostics.length - 1; i >= first; i--) {
      const other = this.diagnostics[i];
      if (other.severity === 'error' && other.range[0] === start) return true;
    }
    return false;
  }

  /** Whether one of the last diagnostics has the severity, the message and
   * the range of `diagnostic`. */
  private repeatsRecentDiagnostic(diagnostic: ParsingDiagnostic): boolean {
    const key = JSON.stringify(diagnostic.message);
    const [start, end] = diagnostic.range;
    const first = Math.max(0, this.diagnostics.length - 4);
    for (let i = this.diagnostics.length - 1; i >= first; i--) {
      const other = this.diagnostics[i];
      if (
        other.severity === diagnostic.severity &&
        other.range[0] === start &&
        other.range[1] === end &&
        JSON.stringify(other.message) === key
      )
        return true;
    }
    return false;
  }

  /** Whether the diagnostic `message` that the parser reports at the (local)
   * offset `start` means that the input ended too soon
   * (`ParsingDiagnostic.incomplete`): its code expects more input and the
   * parser is at the end of the input. A type subparse reads the source text
   * and does not move the cursor, so for a `type-annotation-error` the test
   * is that `start` is at or after the end of the last token. */
  private isIncomplete(message: DiagnosticMessage, start: number): boolean {
    if (!this.endsInput) return false;
    const code = typeof message === 'string' ? message : message[0];
    if (!INCOMPLETE_CODES.has(code)) return false;
    const last = this.tokens[this.tokens.length - 2];
    if (code === 'type-annotation-error') return start >= (last?.end ?? 0);
    // The parser reports the last token itself: an infix operator after an
    // operand, that waits for its right operand (`let a = 1 +`, `x in`), or
    // an unclosed string after code (`1 "abc`). An infix operator where
    // an operand starts (`let a = *`) stays an error.
    if (code === 'unexpected-symbol' && this.current === last) {
      const token = this.current;
      if (this.isInfixOperatorAfterOperand(token)) return true;
      return (
        this.reachesEndOfSource(token) &&
        (token.diagnostics?.some((m) =>
          UNCLOSED_TOKEN_CODES.has(typeof m === 'string' ? m : m[0])
        ) ??
          false)
      );
    }
    if (this.current.type !== 'EOF') return false;
    // An unclosed bracket is reported at its opening bracket. Another
    // diagnostic at the end of the input is at the last token or after it;
    // one before the last token is about a construct that the input closed
    // (`let ()`).
    return code === 'closing-bracket-expected' || start >= (last?.start ?? 0);
  }

  /** Whether `token`, the last token, is an infix operator after a token
   * that ends an operand (`1 +`, `3! +`, `1 ×`), not after a word that
   * starts one (`return *`, `not *`). */
  private isInfixOperatorAfterOperand(token: Token): boolean {
    const text =
      token.type === 'ERROR' ? this.fancyOperator(token) : token.text;
    if (text === null || infixOperatorForSymbol(text) === undefined)
      return false;
    if (!['OPERATOR', 'SYMBOL', 'ERROR'].includes(token.type)) return false;
    const before = this.tokens[this.tokens.length - 3];
    if (before === undefined) return false;
    // A postfix operator ends its operand (`3!`).
    if (before.type === 'OPERATOR')
      return postfixOperatorForSymbol(before.text) !== undefined;
    if (!OPERAND_END_TOKENS.has(before.type)) return false;
    if (before.type !== 'SYMBOL' || LITERAL_WORDS.has(before.text)) return true;
    return !(
      RESERVED_WORDS.has(before.text) ||
      CONTEXTUAL_STATEMENT_WORDS.has(before.text) ||
      infixOperatorForSymbol(before.text) !== undefined ||
      prefixOperatorForSymbol(before.text) !== undefined
    );
  }

  /** Whether the lexer ended `token` at the end of the source, not at a line
   * break: an unclosed token that more text can close. */
  private reachesEndOfSource(token: Token): boolean {
    // An escape at the end of the input gives the token an end one past the
    // source (CE-1579).
    return token.end >= this.source.length;
  }

  /** The fixit of a `closing-bracket-expected` that the parser reports: the
   * insertion of `bracket` after the last token, so before trailing white
   * space and comments (`f(1 // note` gives `f(1) // note`). It is given only
   * when the parser reached the end of the input: for a bracket missing
   * before another token (`f(1]`), the insertion at the end would leave the
   * error. A parser of a span (a `{…}` hole, a script run) gives none: the
   * end of its source is not the end of the input, and the source of a script
   * run is a translation. A fixit of an error is a guess
   * (`ParsingDiagnostic.fixits`). */
  private closingBracketFixit(bracket: string): Fixit | undefined {
    if (this.isSpan || this.current.type !== 'EOF') return undefined;
    // An escape at the end of the input gives the last token an end one past
    // the source (CE-1579).
    const at = Math.min(
      this.tokens[this.tokens.length - 2]?.end ?? 0,
      this.source.length
    );
    return [this.baseOffset + at, this.baseOffset + at, bracket];
  }

  /** The fixit of the `string-literal-closing-delimiter-expected` of the
   * string `token`: the insertion of the closing `delimiter`, or `undefined`
   * when the insertion would be an escape (`"C:\`).
   *
   * A single-line string (`"…`, `#"…`) runs to the end of its line, so the
   * delimiter goes after the last character that is neither white space nor
   * a closing bracket (`{ "Buzz }` gives `{ "Buzz" }`), but not before the
   * end of its last `{…}` hole, or at the end of the line when no such
   * character follows the opening delimiter. A multiline string (`"""`) gets
   * its delimiter on a new line after its last line of text, and a LaTeX
   * island (`$`) after its last character that is not white space.
   *
   * A single-line string and a LaTeX island also get a caret range (the
   * fourth element of `Fixit`): the text after the opening delimiter and
   * after the last hole, where an editor inserts the delimiter at the caret
   * (CE-1520). */
  private closingStringDelimiterFixit(
    delimiter: string,
    token: Token
  ): Fixit | undefined {
    const source = this.source;
    const start = token.start;
    const end = token.end;
    let at = end;
    let text = delimiter;
    // The positions where the delimiter can go at the caret (`Fixit`): none
    // for a multiline string, whose delimiter goes on a line of its own.
    let caret: [number, number] | undefined;
    if (delimiter === '$') caret = [start + 1, end];
    const multiline = delimiter.startsWith('"""');
    if (multiline || delimiter === '$') {
      while (at > start && /\s/.test(source[at - 1])) at -= 1;
      if (multiline) {
        // After the trailing spaces of the last line of text, which are part
        // of the value.
        while (at < end && (source[at] === ' ' || source[at] === '\t')) at += 1;
        text = '\n' + delimiter;
      }
    } else {
      // The opening delimiter (`##"`) has the length of the closing one (`"##`).
      const contentStart = start + delimiter.length;
      // The delimiter that closes the last hole is not a bracket that the string
      // ran over.
      let floor = contentStart;
      for (const part of token.parts ?? [])
        if (typeof part !== 'string') floor = Math.max(floor, part.end + 1);
      let last = end;
      while (
        last > floor &&
        (/\s/.test(source[last - 1]) || ')]}'.includes(source[last - 1]))
      )
        last -= 1;
      if (last > contentStart) at = last;
      caret = [floor, end];
    }
    if (delimiter === '"' || delimiter === '$') {
      let backslashes = 0;
      while (at - backslashes > start && source[at - backslashes - 1] === '\\')
        backslashes += 1;
      // In a LaTeX island, every `\` before a `$` escapes it (`\\$` too).
      if (backslashes % 2 === 1 || (delimiter === '$' && backslashes > 0))
        return undefined;
    }
    const offset = this.baseOffset;
    // Escape only bare braces kept inside the string. Braces in a hole
    // or after the inserted quote still belong to the surrounding code.
    const braces = token.unmatchedBraces;
    if (braces && braces[0] < at) {
      let previous = braces[0];
      let replacement = '';
      for (const brace of braces) {
        if (brace >= at) break;
        replacement += source.slice(previous, brace) + '\\';
        previous = brace;
      }
      replacement += source.slice(previous, at) + text;
      return [offset + braces[0], offset + at, replacement];
    }
    if (caret === undefined) return [offset + at, offset + at, text];
    return [
      offset + at,
      offset + at,
      text,
      [offset + caret[0], offset + caret[1]],
    ];
  }

  /** A lexical `closing-bracket-expected` marks an interpolation. Point
   * to the opening delimiter and offer its mate at the end of the hole
   * when the string is closed and its inner brackets balance. */
  private harvest(token: Token): void {
    const diagnostics = token.diagnostics;
    if (!diagnostics) return;
    const openHole = diagnostics.some(
      (m) => Array.isArray(m) && m[0] === 'closing-bracket-expected'
    );
    const hole = openHole
      ? (token.parts ?? []).find(
          (part): part is { start: number; end: number } =>
            typeof part !== 'string' &&
            this.source[part.start - 1] === '{' &&
            this.source[part.end] !== '}'
        )
      : undefined;
    const stringClosed = !diagnostics.some(
      (m) =>
        Array.isArray(m) && m[0] === 'string-literal-closing-delimiter-expected'
    );
    const legacy = (token.parts ?? []).filter(
      (part): part is SourceSpan =>
        typeof part !== 'string' && this.source[part.start - 1] === '('
    );
    let legacyIndex = 0;
    for (const message of diagnostics) {
      const diagnostic: ParsingDiagnostic = {
        severity: 'error',
        message,
        range: [this.baseOffset + token.start, this.baseOffset + token.end],
      };
      if (Array.isArray(message) && message[0] === 'legacy-interpolation') {
        const part = legacy[legacyIndex++];
        // A malformed multiline string can drop its last line as indent.
        if (part) {
          const start = this.baseOffset + part.start - 2;
          const end = this.baseOffset + part.end;
          diagnostic.range = [start, start + 2];
          if (this.source[part.end] === ')') {
            // An empty interpolation used to contribute no text.
            diagnostic.fixits = this.source.slice(part.start, part.end).trim()
              ? [
                  [start, start + 2, '{'],
                  [end, end + 1, '}'],
                ]
              : [[start, end + 1, '']];
          }
        }
      }
      if (
        token.unmatchedBraces !== undefined &&
        Array.isArray(message) &&
        message[0] === 'unexpected-symbol'
      ) {
        const at = this.baseOffset + token.unmatchedBraces[0];
        diagnostic.range = [at, at + 1];
        diagnostic.fixits = token.unmatchedBraces.map((brace) => [
          this.baseOffset + brace,
          this.baseOffset + brace + 1,
          '\\}',
        ]);
      }
      if (
        hole !== undefined &&
        Array.isArray(message) &&
        message[0] === 'closing-bracket-expected'
      ) {
        const open = '{';
        const close = '}';
        diagnostic.range = [
          this.baseOffset + hole.start - 1,
          this.baseOffset + hole.start,
        ];
        let depth = 0;
        for (const ch of this.source.slice(hole.start, hole.end)) {
          if (ch === open) depth += 1;
          else if (ch === close) depth -= 1;
        }
        if (stringClosed && depth === 0)
          diagnostic.fixits = [
            [this.baseOffset + hole.end, this.baseOffset + hole.end, close],
          ];
      }
      if (
        !openHole &&
        Array.isArray(message) &&
        message[0] === 'string-literal-closing-delimiter-expected' &&
        typeof message[1] === 'string'
      ) {
        const fixit = this.closingStringDelimiterFixit(message[1], token);
        if (fixit !== undefined) diagnostic.fixits = [fixit];
      }
      // An unclosed string, comment or hole that the end of the input ended
      // (not a single-line string that a line break ended).
      const code = typeof message === 'string' ? message : message[0];
      if (
        this.endsInput &&
        UNCLOSED_TOKEN_CODES.has(code) &&
        this.reachesEndOfSource(token)
      )
        diagnostic.incomplete = true;
      this.diagnostics.push(diagnostic);
    }
  }

  //
  // ─── MathJSON node construction ───────────────────────────────────────────
  //
  // Every produced node carries absolute `sourceOffsets: [start, end]`.
  //

  private wrap(
    value: MathJsonExpression | number | string | readonly MathJsonExpression[],
    start: number,
    end: number
  ): MathJsonExpression {
    const sourceOffsets: [number, number] = [
      this.baseOffset + start,
      this.baseOffset + end,
    ];

    if (Array.isArray(value)) {
      // The parameter list can follow the body (Function(body, _)).
      // An explicit parameter named _ owns its uses in brackets.
      if (
        value[0] === 'Function' &&
        value.length > 2 &&
        value
          .slice(2)
          .some(
            (p) =>
              symbol(p) === '_' ||
              (operator(p) === 'Typed' && symbol(operand(p, 1)) === '_')
          )
      )
        restoreBoundSlots(value[1]);
      if (
        value[0] === 'Loop' ||
        value[0] === 'ParallelLoop' ||
        value[0] === 'Comprehension' ||
        value[0] === 'ParallelComprehension'
      ) {
        // Each index binds its guard, later clauses and the body, but
        // not the collection that supplies its values.
        for (let i = 2; i < value.length; i++) {
          const clause = nodeArgs(value[i]);
          if (!clause || clause[0] !== 'Element' || symbol(clause[1]) !== '_')
            continue;
          for (const guard of clause.slice(3)) restoreBoundSlots(guard);
          for (const later of value.slice(i + 1)) restoreBoundSlots(later);
          restoreBoundSlots(value[1]);
          break;
        }
      }
      return {
        fn: value as [MathJsonSymbol, ...MathJsonExpression[]],
        sourceOffsets,
      };
    }

    if (typeof value === 'number')
      return { num: value.toString(), sourceOffsets };

    if (typeof value === 'string') {
      if (value[0] === "'" && value[value.length - 1] === "'")
        return { str: value.slice(1, -1), sourceOffsets };
      return { sym: value, sourceOffsets };
    }

    return { ...(value as object), sourceOffsets } as MathJsonExpression;
  }

  //
  // ─── Top-level ────────────────────────────────────────────────────────────
  //

  /**
   * Parse the whole token stream.
   *
   * Returns `null` when there is no expression at all (an empty program, or an
   * empty string interpolation); the caller maps that to `Nothing` (top level)
   * or drops it (interpolation).
   *
   * With `options.program` (the whole source of a program, not an
   * interpolation or a script run), a program whose only statement is a
   * `Block` (`do { … }`) is wrapped in a second `Block`. The outer `Block` is
   * the program and the inner one is a nested scope, as it is when the block
   * comes after another statement. Without the wrapper, the program and the
   * block would be the same `Block` node, and the block's declarations would
   * be top-level declarations.
   */
  parseProgram(options?: { program?: boolean }): MathJsonExpression | null {
    try {
      return this.parseProgramUnchecked(options?.program === true);
    } catch (error) {
      if (error === EXPRESSION_NESTING_ABORT) return null;
      throw error;
    } finally {
      if (this.unclosedComment !== null) this.harvest(this.unclosedComment);
    }
  }

  private parseProgramUnchecked(program: boolean): MathJsonExpression | null {
    // An optional shebang at the very start.
    if (this.current.type === 'SHEBANG') this.advance();

    this.programLevel = program;
    const exprs: MathJsonExpression[] = [];

    while (this.current.type !== 'EOF') {
      const startPos = this.pos;
      const token = this.current;
      const diagBefore = this.diagnostics.length;
      this.statementRecovered = false;
      const expr = this.parseStatement();
      if (expr !== null) {
        if (token.type !== 'PRAGMA' && operator(expr) !== 'Import')
          this.nonImportSeen = true;
        exprs.push(expr);
        // The combined `type Name = … is Protocol` form lowers to two
        // top-level statements; the second is queued rather than nested.
        if (this.pendingStatement !== null) {
          exprs.push(this.pendingStatement);
          this.pendingStatement = null;
        }
        if (this.pendingExport !== null) {
          exprs.push(this.pendingExport);
          this.pendingExport = null;
        }
        this.expectStatementSeparator();
      } else {
        this.pendingStatement = null;
        this.pendingExport = null;
        // If the failed parse already emitted a diagnostic, don't double-report.
        if (this.diagnostics.length === diagBefore)
          this.reportUnexpected(token);
        // …and if it already resynchronized, don't recover a second time: that
        // would swallow the next statement.
        if (this.statementRecovered) this.statementRecovered = false;
        else this.recoverAtTopLevel();
      }
      // Guard against a non-advancing iteration.
      if (this.pos === startPos) this.advance();
    }

    if (exprs.length === 0 && !program) return null;
    if (exprs.length === 1 && !program) return exprs[0];

    const first = exprs[0] as { sourceOffsets?: [number, number] };
    const last = exprs[exprs.length - 1] as {
      sourceOffsets?: [number, number];
    };
    return {
      fn: [program ? 'Program' : 'Block', ...exprs] as [
        MathJsonSymbol,
        ...MathJsonExpression[],
      ],
      sourceOffsets: [
        first?.sourceOffsets?.[0] ?? this.baseOffset,
        last?.sourceOffsets?.[1] ?? this.baseOffset,
      ],
    };
  }

  //
  // ─── Statements ───────────────────────────────────────────────────────────
  //

  /**
   * A statement is (in priority order):
   *   1. A keyword-led construct: `let`/`const` declaration, `function`
   *      definition, `if`, `while`, or `for`. These keywords stay reserved in
   *      *expression* position (a bare `if`/`while`/… value is a diagnostic);
   *      they are only heads here, in statement position.
   *   2. A math-style function definition `f(x) = expr` (typed params
   *      supported).
   *   3. A type annotation `target: Type` / `target: Type = expr`
   *      (a declaration — see `tryParseAnnotation`).
   *   4. An ordinary expression.
   *
   * Annotations and the keyword heads are only recognized here (statement
   * position), never inside the expression grammar, so their tokens (`<`, `>`,
   * `->`, `|`, `&`, and the keyword words) never enter it.
   */
  private parseStatement(): MathJsonExpression | null {
    const t = this.current;
    if (this.atHashComment()) return this.parseHashComment();
    if (t.type === 'SYMBOL') {
      switch (t.text) {
        case 'return': {
          // `return x`: Epsil has no `return` statement (`return` is not an
          // active word, so it heads a statement only before a value on the
          // same line). The value is parsed as the statement. The fixit
          // removes `return` when it ends the body of a `function`; an
          // early `return` in a nested block has no local rewrite.
          if (!this.startsElement(this.peek(1))) break;
          const kw = this.advance();
          const value = this.parseExpression(0);
          const valueStart =
            value === null ? undefined : this.localStart(value);
          const fixits: Fixit[] =
            valueStart !== undefined &&
            this.blockDepth === this.functionBodyDepth &&
            this.check('CLOSE_BRACE')
              ? [[this.baseOffset + kw.start, this.baseOffset + valueStart, '']]
              : [];
          this.reportOtherLanguage('return', kw.start, kw.end, fixits);
          return value;
        }
        case 'def': {
          // `def f(x):`, a Python definition: reported, and skipped with its
          // indented body.
          const name = this.peek(1);
          if (
            name.type !== 'SYMBOL' ||
            name.precededByLinebreak ||
            this.peek(2).type !== 'OPEN_PAREN'
          )
            break;
          const kw = this.advance();
          this.skipToLineEnd();
          const end = this.previousEnd();
          this.reportOtherLanguage('def', kw.start, end);
          this.skipIndentedLines();
          return this.wrap({ sym: 'Nothing' }, kw.start, end);
        }
        case 'let':
          return this.parseDeclaration(false);
        case 'const':
          return this.parseDeclaration(true);
        case 'function':
          return this.parseFunctionDefinition();
        case 'if':
          return this.parseIf();
        case 'while':
          return this.parseWhile();
        case 'for':
          return this.parseFor();
        case 'parallel': {
          // `parallel` is a CONTEXTUAL keyword, like `hold`: it is the head
          // of a statement only when a `for` follows it on the same line
          // (`parallel for x in xs { … }`). Everywhere else it stays an
          // identifier, so `parallel = 5` and a `parallel` statement followed
          // by a `for` on the next line keep their meaning.
          const next = this.peek(1);
          if (
            next.type === 'SYMBOL' &&
            next.text === 'for' &&
            !next.precededByLinebreak
          ) {
            const parallelTok = this.advance();
            return this.parseFor(parallelTok);
          }
          break;
        }
        case 'import':
          return this.parseImportStatement();
        case 'export':
          return this.parseExportStatement();
        case 'from': {
          // `from` is a CONTEXTUAL keyword: it heads a statement only before
          // a string on the same line (`from "./x.epsil" import area`).
          // Everywhere else it is an ordinary name (`from = 2`).
          const next = this.peek(1);
          if (next.type === 'STRING' && !next.precededByLinebreak)
            return this.parseImportStatement(this.advance());
          break;
        }
        case 'match':
          return this.parseMatch();
        case 'break':
        case 'continue':
          return this.parseLoopControl();
        case 'type':
          // `type` is a CONTEXTUAL keyword: it stays a legal identifier
          // everywhere (`type = 5`, `type: integer = 4`, `let type = 5`, a bare
          // `type`). Only the unambiguous statement shape — `type Name =` or
          // the reserved generic slot `type Name<` — claims it as a head.
          if (this.isTypeStatement()) return this.parseTypeStatement();
          break;
        case 'protocol':
          // `protocol` is an ACTIVE word (it can no longer name a binding), so
          // it claims the statement unconditionally — a malformed declaration
          // is diagnosed rather than silently read as an expression.
          return this.parseProtocolStatement();
        case 'hold': {
          // `hold` is a CONTEXTUAL keyword, like `type`: it stays a legal
          // identifier everywhere (`hold = 5`, `hold(x)`, `let hold = …`), and
          // claims the statement only as the PREFIX of a function definition
          // — `hold function f(e) { … }` or the math style `hold f(e) = …`.
          // The definition's arguments are then bound to its parameters
          // unevaluated (see `parseFunctionDefinition`).
          const next = this.peek(1);
          if (next.type === 'SYMBOL' && next.text === 'function') {
            const holdTok = this.advance();
            return this.parseFunctionDefinition(holdTok);
          }
          const save = this.pos;
          const holdTok = this.advance();
          if (this.isMathFunctionDef())
            return this.parseMathFunctionDef(holdTok);
          this.pos = save;
          break;
        }
      }
    }

    if (this.isMathFunctionDef()) return this.parseMathFunctionDef();

    const annotation = this.tryParseAnnotation();
    if (annotation !== undefined) return annotation;

    // The expression-statement path — the ONE position where a bare `=` is an
    // assignment. Set only here, never around the keyword heads above, so an
    // `if`/`while` condition and a `match` subject are expression position and
    // read `=` as a comparison.
    this.assignPosition = true;
    try {
      return this.parseExpression(0);
    } finally {
      this.assignPosition = false;
    }
  }

  //
  // ─── Statement blocks (keyword-introduced `{ … }`) ────────────────────────
  //
  // A block follows a keyword or a body arrow. Its value is its last
  // expression. The empty block is `["Block"]`.
  private parseBlock(arrowBody = false): MathJsonExpression {
    const openIndex = this.pos;
    const open = this.advance(); // '{'
    this.brackets.push(open);

    // No type-name snapshot here: `type` statements are top-level only (a
    // block-local one is a hard error), so `knownTypeNames` only ever grows.
    this.blockDepth += 1;
    this.functionNameScopes.push(new Set());

    const stmts: MathJsonExpression[] = [];
    let dictionaryBody = false;
    for (;;) {
      if (this.check('CLOSE_BRACE') || this.check('EOF')) break;
      const firstInBody = arrowBody && stmts.length === 0;
      if (
        firstInBody &&
        this.check('OPERATOR') &&
        (this.current.text === '...' || this.current.text === '->')
      ) {
        dictionaryBody = true;
        this.recoverInBracket();
        break;
      }
      const startPos = this.pos;
      const diagBefore = this.diagnostics.length;
      this.statementRecovered = false;
      const stmt = this.parseStatement();
      // A sole `name: value` can parse as a declaration with a literal
      // type. A lone pair used to return a dictionary. In both cases,
      // suggest parentheses. Initializers and later statements still
      // distinguish a declaration in a block.
      if (firstInBody) {
        const entryEnd =
          this.check('COMMA') ||
          this.check('CLOSE_BRACE') ||
          this.current.text === 'for' ||
          this.current.text === 'parallel';
        const bareColon =
          isValueColon(this.tokens[startPos + 1]) &&
          (stmt === null ||
            (operator(stmt) === 'Declare' && operand(stmt, 3) === null));
        const pair =
          stmt !== null &&
          operator(stmt) === 'KeyValuePair' &&
          this.outerStart(stmt) === this.localStart(stmt);
        // A literal type can also be just the start of a value, as in
        // `{total: 2 + 3}`. A declaration would need a statement boundary.
        const continuesValue =
          bareColon &&
          !this.check('SEMICOLON') &&
          !this.check('EOF') &&
          !this.current.precededByLinebreak;
        if (
          isValueColon(this.current) ||
          continuesValue ||
          (this.check('COMMA') &&
            stmt !== null &&
            symbolNameOf(stmt) !== null) ||
          (entryEnd && (bareColon || pair))
        ) {
          this.diagnostics.length = diagBefore;
          this.statementRecovered = false;
          dictionaryBody = true;
          this.recoverInBracket();
          break;
        }
      }
      if (stmt === null) {
        if (this.diagnostics.length === diagBefore)
          this.reportUnexpected(this.current);
        // A statement that already resynchronized to the next boundary only
        // costs its own statement: keep parsing the rest of the block.
        if (this.statementRecovered) {
          this.statementRecovered = false;
          if (this.pos === startPos) this.advance();
          continue;
        }
        this.recoverInBracket();
        break;
      }
      stmts.push(stmt);
      while (this.consumeOtherLanguageTail());
      // Separator: `;`, a linebreak, or the closing brace/EOF.
      if (this.check('SEMICOLON')) {
        this.advance();
      } else if (
        this.check('CLOSE_BRACE') ||
        this.check('EOF') ||
        this.current.precededByLinebreak
      ) {
        // A valid statement boundary.
      } else {
        this.error(
          ['unexpected-symbol', this.current.text],
          this.current.start,
          this.current.end
        );
        this.recoverInBracket();
        break;
      }
      if (this.pos === startPos) this.advance();
    }

    this.brackets.pop();

    let end: number;
    if (this.check('CLOSE_BRACE')) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', '}'], open.start, open.end);
      end = this.current.start;
      if (this.atStrayCloser()) this.advance();
    }

    this.blockDepth -= 1;
    this.functionNameScopes.pop();

    if (dictionaryBody) {
      const start = this.baseOffset + open.start;
      const finish = this.baseOffset + end;
      this.diagnostics.push({
        severity: 'error',
        message: ['dictionary-body-parentheses'],
        range: [start, start + 1],
        fixits: [
          [start, start, '('],
          ...this.dictionaryBodyEdits(openIndex + 1),
          [finish, finish, ')'],
        ],
      });
    }

    return this.wrap(
      ['Block', ...stmts] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /** `function(x) { … }` in expression position: reported, with a fixit
   * to `(x) => { … }` when a block follows the parameters. */
  private parseFunctionKeywordLiteral(): MathJsonExpression {
    const kw = this.advance(); // 'function'
    const paren = this.current;
    this.skipParenthesized();
    const fixits: Fixit[] = [];
    let end = this.previousEnd();
    let body: MathJsonExpression | undefined;
    if (this.check('OPEN_BRACE') && !this.current.precededByLinebreak) {
      const brace = this.current;
      fixits.push(
        [this.baseOffset + kw.start, this.baseOffset + paren.start, ''],
        [this.baseOffset + brace.start, this.baseOffset + brace.start, '=> ']
      );
      body = this.inLoopContext(0, () => this.parseBlock());
      end = this.localEnd(body) ?? this.previousEnd();
    }
    this.reportOtherLanguage('function', kw.start, kw.end, fixits);
    return body ?? this.wrap({ sym: 'Nothing' }, kw.start, end);
  }

  /** Whether the `for` or `while` at the cursor, in expression position, heads
   * a whole loop: a `{` follows on the line, before the end of the element.
   * A loop that starts a line is usually the next statement, after an
   * expression that is not complete. It is an element only as an argument in
   * parentheses, when a `,` or the `)` follows its block. */
  private atLoopInExpression(): boolean {
    let depth = 0;
    let blockOpen = -1;
    for (let i = this.pos + 1; i < this.tokens.length; i++) {
      const t = this.tokens[i];
      if (t.type === 'EOF') return false;
      if (blockOpen < 0 && depth === 0) {
        if (t.precededByLinebreak) return false;
        if (t.type === 'COMMA' || t.type === 'SEMICOLON') return false;
        if (t.type === 'OPEN_BRACE') {
          if (!this.current.precededByLinebreak) return true;
          const before = this.tokens[this.pos - 1]?.type;
          if (
            this.brackets.at(-1)?.type !== 'OPEN_PAREN' ||
            (before !== 'OPEN_PAREN' && before !== 'COMMA')
          )
            return false;
          blockOpen = i;
        }
      }
      if (closerOf(t.type) !== undefined) depth += 1;
      else if (isCloseToken(t.type)) {
        if (depth === 0) return false;
        depth -= 1;
        if (depth === 0 && blockOpen >= 0) {
          const after = this.tokens[i + 1]?.type;
          return after === 'COMMA' || after === 'CLOSE_PAREN';
        }
      }
    }
    return false;
  }

  /** A `for` or `while` loop in expression position: reported, with a fixit
   * that wraps the loop in `do { … }`, and parsed so that its own errors
   * show. The fixit is left out when a closing brace is missing in the loop. */
  private parseLoopInExpression(): MathJsonExpression {
    const kw = this.current;
    const diagnostic: ParsingDiagnostic = {
      severity: 'error',
      message: ['loop-in-expression', kw.text],
      range: [this.baseOffset + kw.start, this.baseOffset + kw.end],
    };
    this.diagnostics.push(diagnostic);
    const diagBefore = this.diagnostics.length;
    const loop = kw.text === 'for' ? this.parseFor() : this.parseWhile();
    const end = this.previousEnd();
    if (loop === null) {
      // The head has an error. Skip the rest of it, so that the enclosing
      // list does not report its words as elements.
      if (this.brackets.length > 0) this.recoverInBracket();
      return this.wrap({ sym: 'Nothing' }, kw.start, end);
    }
    // With a missing `}` in the loop, the end of its block is not known.
    const closed = !this.diagnostics
      .slice(diagBefore)
      .some(
        (d) =>
          d.message[0] === 'closing-bracket-expected' && d.message[1] === '}'
      );
    if (closed)
      diagnostic.fixits = [
        [this.baseOffset + kw.start, this.baseOffset + kw.start, 'do { '],
        [this.baseOffset + end, this.baseOffset + end, ' }'],
      ];
    return loop;
  }

  /** `do { … }`: a statement block in expression position. The `do` keyword
   * turns the brace-delimited block (otherwise the `{…}` collection grammar)
   * into a `Block`, so it can appear anywhere an expression can (an assignment
   * RHS or an argument). A `do` not followed by
   * `{` is a diagnostic (with a fix-it suggesting `{`). */
  private parseDoBlock(): MathJsonExpression | null {
    const kw = this.advance(); // 'do'
    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      this.diagnostics[this.diagnostics.length - 1].fixits = [
        [this.baseOffset + kw.end, this.baseOffset + kw.end, ' {}'],
      ];
      return null;
    }
    const block = this.parseBlock();
    // Widen the block's span to include the `do` keyword.
    return this.wrap(
      fnOps(block) ?? (['Block'] as MathJsonExpression[]),
      kw.start,
      this.localEnd(block) ?? this.previousEnd()
    );
  }

  //
  // ─── Modules (`import` / `export`) ────────────────────────────────────────
  //
  //   import a, b as c              → ["Import", Nothing, a, ["Tuple", b, c]]
  //   import (a, b,)                → ["Import", Nothing, a, b]
  //   from "./g.epsil" import area  → ["Import", {str:"./g.epsil"}, area]
  //   from "./g.epsil" import all   → ["Import", {str:"./g.epsil"}, All]
  //   import "logo" as logo         → ["Import", {str:"logo"},
  //                                      ["Tuple", default, logo, Whole]]
  //   export a, b as c              → ["Export", a, ["Tuple", b, c]]
  //   export const k = 5            → ["Declare", k, …], ["Export", k]
  //
  // Both statements are valid only at the top level of a program, and the
  // imports come first. `import` and `export` are active words; `from` is a
  // keyword only at the start of a statement and before a string, `as` and
  // `all` only inside these statements. An import of a name `All` is written
  // `["Tuple", All, All]`, so that it is not the symbol `All` of `import all`.
  // See `docs/EPSIL-LANGUAGE-MODEL.md`, "Imports and exports".
  //

  /** Whether the statement being parsed is a direct statement of a program,
   * the one place where `import` and `export` are valid. */
  private atTopLevelOfProgram(): boolean {
    return this.programLevel && this.blockDepth === 0;
  }

  /** Whether `token` ends a statement: the end of the input, a `;`, the `}`
   * of the enclosing block, or a token on a new line. */
  private endsStatement(token: Token): boolean {
    return (
      token.type === 'EOF' ||
      token.type === 'SEMICOLON' ||
      token.type === 'CLOSE_BRACE' ||
      token.precededByLinebreak
    );
  }

  /** The specifier string of an import, at the cursor: a single-line string
   * with no interpolation, a name that the host or the loader reads, not a
   * value of the program. */
  private parseImportSpecifier(): MathJsonExpression {
    const specTok = this.advance(); // STRING
    this.harvest(specTok);
    const parts = specTok.parts ?? [];
    if (/^#*"""/.test(specTok.text))
      this.error(
        ['invalid-import-specifier', 'multiline'],
        specTok.start,
        specTok.end
      );
    else if (parts.some((part) => typeof part !== 'string'))
      this.error(
        ['invalid-import-specifier', 'interpolated'],
        specTok.start,
        specTok.end
      );
    const text = parts.filter((part) => typeof part === 'string').join('');
    return this.wrap({ str: text }, specTok.start, specTok.end);
  }

  /** `import item, …`, `import (item, …)` or `import all`, with an optional
   * `from "specifier"` head whose `from` token is `fromTok` (already
   * consumed, the cursor on the string); or the whole-source import
   * `import "specifier" as local`. */
  private parseImportStatement(fromTok?: Token): MathJsonExpression | null {
    const start = (fromTok ?? this.current).start;
    let source: MathJsonExpression | null = null;
    if (fromTok !== undefined) {
      source = this.parseImportSpecifier();
      const t = this.current;
      if (t.type !== 'SYMBOL' || t.text !== 'import' || t.precededByLinebreak) {
        this.error(['literal-expected', 'import'], t.start, t.end);
        this.recoverAtStatementBoundary();
        return null;
      }
    }
    const kw = this.advance(); // 'import'
    if (
      fromTok === undefined &&
      this.check('STRING') &&
      !this.current.precededByLinebreak
    )
      return this.parseWholeSourceImport(kw);
    source ??= this.wrap({ sym: 'Nothing' }, kw.start, kw.end);

    let items: MathJsonExpression[];
    const next = this.current;
    if (
      next.type === 'SYMBOL' &&
      next.text === 'all' &&
      !next.precededByLinebreak &&
      this.endsStatement(this.peek(1))
    ) {
      const allTok = this.advance();
      // A host import names its names: a cell that imported every name of a
      // notebook would depend on every block.
      if (fromTok === undefined)
        this.error(['import-all-without-from'], kw.start, allTok.end);
      else this.importsAll = true;
      items = [this.wrap({ sym: 'All' }, allTok.start, allTok.end)];
    } else {
      const list = this.parseModuleItems(kw, 'empty-import-list');
      if (list === null) return null;
      // A name `All` is the pair `(All, All)`: the bare symbol is `all`.
      items = list.map((item) =>
        symbol(item) === 'All'
          ? this.wrap(
              ['Tuple', item, { ...(item as object) } as MathJsonExpression],
              this.localStart(item) ?? kw.start,
              this.localEnd(item) ?? kw.end
            )
          : item
      );
    }

    this.noteImportedNames(items);
    return this.finishImport(source, items, start);
  }

  /** Note the local names of the import items `items`: a local name of a
   * type or of a protocol that the parser knows (an alias) is a type or a
   * protocol name too, and every local name is in `importedNames`. */
  private noteImportedNames(items: readonly MathJsonExpression[]): void {
    for (const item of items) {
      const name = symbol(item) ?? symbol(operand(item, 1));
      const local = symbol(item) ?? symbol(operand(item, 2));
      if (name === null || local === null || name === 'All') continue;
      this.importedNames.add(local);
      if (local === name) continue;
      if (this.knownTypeNames.has(name)) this.knownTypeNames.add(local);
      if (this.protocolNames.has(name)) this.protocolNames.add(local);
      if (this.sumVariants[name] !== undefined)
        this.sumVariants[local] = this.sumVariants[name];
    }
  }

  /** `import "specifier" as local`, after the `import` keyword `kw`: the
   * source as a whole, which is the export `default` of the source. The item
   * is `["Tuple", default, local, Whole]`, with the range from the string to
   * the local name; the symbol `Whole` marks the form, and a reader of the
   * first two names sees `from "specifier" import default as local`. `as` is
   * required: a specifier is not a name. */
  private parseWholeSourceImport(kw: Token): MathJsonExpression | null {
    const source = this.parseImportSpecifier();
    const as = this.current;
    if (as.type !== 'SYMBOL' || as.text !== 'as' || as.precededByLinebreak) {
      // At the string when the statement ends there (`import "logo"`).
      if (this.endsStatement(as))
        this.error(
          ['literal-expected', 'as'],
          this.localStart(source) ?? kw.start,
          this.previousEnd()
        );
      else this.error(['literal-expected', 'as'], as.start, as.end);
      this.recoverAtStatementBoundary();
      return null;
    }
    this.advance();
    const local = this.parseModuleItemName();
    if (local === null) {
      this.recoverAtStatementBoundary();
      return null;
    }
    const name = symbol(local);
    if (name !== null) this.namespaceNames.add(name);
    const itemStart = this.localStart(source) ?? kw.start;
    const item = this.wrap(
      ['Tuple', { sym: 'default' }, local, { sym: 'Whole' }],
      itemStart,
      this.previousEnd()
    );
    return this.finishImport(source, [item], kw.start);
  }

  /** The `Import` statement from `start` to the last token, with the
   * diagnostics of its place in the program. */
  private finishImport(
    source: MathJsonExpression,
    items: MathJsonExpression[],
    start: number
  ): MathJsonExpression {
    const end = this.previousEnd();
    if (!this.atTopLevelOfProgram())
      this.error(['misplaced-import'], start, end);
    else if (this.nonImportSeen) this.error(['import-not-first'], start, end);
    return this.wrap(['Import', source, ...items], start, end);
  }

  /** `export item, …`, or `export` before a `const`, `let`, function,
   * `type` or `protocol` declaration. The prefix form lowers to the
   * declaration, followed by an `Export` of its names (`pendingExport`)
   * whose range runs from the `export` keyword to the end of the
   * declaration. A sum type exports its name, not its variants. */
  private parseExportStatement(): MathJsonExpression | null {
    const kw = this.advance(); // 'export'
    const misplaced = !this.atTopLevelOfProgram();
    if (misplaced) this.error(['misplaced-export'], kw.start, kw.end);
    const t = this.current;
    if (t.type === 'SYMBOL' && !t.precededByLinebreak) {
      // A doc comment before `export` documents the declaration, which
      // reads it from its own first token.
      if (kw.docComments !== undefined && t.docComments === undefined)
        this.tokens[this.pos] = { ...t, docComments: kw.docComments };
      if (
        t.text === 'protocol' ||
        (t.text === 'type' && this.isTypeStatement()) ||
        this.isExportableDeclaration()
      ) {
        const declaration = this.parseStatement();
        if (declaration === null || misplaced) return declaration;
        // The declaration and its `Export` both cover the statement from the
        // `export` keyword, as a `hold` definition covers its prefix.
        const end = this.localEnd(declaration) ?? this.previousEnd();
        const names = declaredNames(declaration);
        if (names.length > 0)
          this.pendingExport = this.wrap(['Export', ...names], kw.start, end);
        // A conformance declares no name: it goes with its type and its
        // protocol. The declaration is kept.
        else if (operator(declaration) === 'DeclareConformance')
          this.error(['invalid-export', 'conformance'], kw.start, kw.end);
        return this.wrap(declaration, kw.start, end);
      }
    }
    const items = this.parseModuleItems(kw, 'empty-export-list');
    if (items === null) return null;
    return this.wrap(['Export', ...items], kw.start, this.previousEnd());
  }

  /** Whether the tokens after `export` start a declaration that the prefix
   * form exports: `const`, `let`, a `function` statement, or a function
   * definition in math style, with or without the `hold` prefix. A lookahead
   * only. */
  private isExportableDeclaration(): boolean {
    const t = this.current;
    if (t.text === 'const' || t.text === 'let' || t.text === 'function')
      return true;
    if (t.text === 'hold') {
      const next = this.peek(1);
      if (next.type === 'SYMBOL' && next.text === 'function') return true;
      const save = this.pos;
      this.advance();
      const result = this.isMathFunctionDef();
      this.pos = save;
      return result;
    }
    return this.isMathFunctionDef();
  }

  /** The items of an `import` or `export` list, after the keyword `kw`:
   * `name` or `name as local`, separated by commas. An `import` list can be
   * in parentheses, over several lines and with a trailing comma. Returns
   * `null` after a diagnostic, with the cursor at the end of the statement. */
  private parseModuleItems(
    kw: Token,
    emptyCode: 'empty-import-list' | 'empty-export-list'
  ): MathJsonExpression[] | null {
    const parenthesized =
      emptyCode === 'empty-import-list' && this.check('OPEN_PAREN');
    const open = parenthesized ? this.advance() : undefined;
    if (open !== undefined) this.brackets.push(open);
    const items: MathJsonExpression[] = [];
    let failed = false;
    const atEnd = () =>
      open !== undefined
        ? this.check('CLOSE_PAREN') || this.check('EOF')
        : this.endsStatement(this.current);
    if (!atEnd()) {
      for (;;) {
        const item = this.parseModuleItem(open !== undefined);
        if (item === null) {
          failed = true;
          break;
        }
        items.push(item);
        if (!this.check('COMMA')) break;
        this.advance();
        // A trailing comma before the `)`.
        if (open !== undefined && this.check('CLOSE_PAREN')) break;
      }
    }
    if (open !== undefined) {
      this.brackets.pop();
      if (!failed && this.check('CLOSE_PAREN')) this.advance();
      else if (!failed) {
        this.error(['closing-bracket-expected', ')'], open.start, open.end);
        failed = true;
      }
    }
    if (!failed && items.length === 0) {
      this.error([emptyCode], kw.start, this.previousEnd());
      failed = true;
    }
    if (failed) {
      this.recoverAtStatementBoundary();
      return null;
    }
    return items;
  }

  /** One item of an `import` or `export` list: `name` or `name as local`,
   * the second lowered to `["Tuple", name, local]`. In a list without
   * parentheses, an `as` on a new line starts the next statement. */
  private parseModuleItem(parenthesized: boolean): MathJsonExpression | null {
    const first = this.current;
    const name = this.parseModuleItemName();
    if (name === null) return null;
    const as = this.current;
    if (
      as.type !== 'SYMBOL' ||
      as.text !== 'as' ||
      (as.precededByLinebreak && !parenthesized)
    )
      return name;
    this.advance();
    const local = this.parseModuleItemName();
    if (local === null) return null;
    return this.wrap(['Tuple', name, local], first.start, this.previousEnd());
  }

  /** A name of an `import` or `export` list: a symbol, in the plain or the
   * verbatim spelling. */
  private parseModuleItemName(): MathJsonExpression | null {
    const tok = this.current;
    if (tok.type !== 'SYMBOL' && tok.type !== 'VERBATIM_SYMBOL') {
      if (tok.type === 'EOF' || tok.diagnostics === undefined)
        this.error(['symbol-expected'], tok.start, tok.end);
      else this.harvest(tok);
      return null;
    }
    this.advance();
    this.harvest(tok);
    const name = tok.type === 'VERBATIM_SYMBOL' ? (tok.value ?? '') : tok.text;
    if (tok.type === 'SYMBOL' && HARD_RESERVED_WORDS.has(name)) {
      this.error(['reserved-word', name], tok.start, tok.end);
      return null;
    }
    return this.wrap({ sym: name }, tok.start, tok.end);
  }

  //
  // ─── Declarations (`let` / `const`) ───────────────────────────────────────
  //
  // `let name`, `let name: Type`, `let name = value`, `let name: Type = value`
  // (and the same with `const`) lower to the enhanced engine `Declare`
  // primitive (Phase 4). The uniform lowering is: *type positional when
  // present; `value` (and `constant` for `const`) in a trailing attributes
  // `Dictionary`.* A missing type/value is simply omitted:
  //
  //   let x            → ["Declare", "x"]
  //   let x: real      → ["Declare", "x", {str:"real"}]
  //   let x = 5        → ["Declare", "x", ["Dictionary", ["KeyValuePair", value, 5]]]
  //   let x: real = 5  → ["Declare", "x", {str:"real"}, ["Dictionary", ["KeyValuePair", value, 5]]]
  //   const c = 6.28   → ["Declare", "c", ["Dictionary",
  //                         ["KeyValuePair", value, 6.28],
  //                         ["KeyValuePair", constant, True]]]
  //
  // `constant` is a *binding attribute* (`constant: True` → `isConstant`), not
  // a type; the engine enforces immutability. Reassigning a `const` THROWS
  // (`ce.assign`) rather than producing an error value — unlike a declared
  // type mismatch, which the `Assign` handler converts to one: a write the
  // binding can never accept is a program bug, not a value. An Epsil program
  // degrades it at the statement boundary into a `runtime-error` diagnostic
  // and keeps going. A bare annotation `name: Type = value` (no keyword) also
  // declares — see `tryParseAnnotation` — emitting the same `Declare` shape
  // (never `constant`).
  //

  private parseDeclaration(isConst: boolean): MathJsonExpression | null {
    const kw = this.advance(); // 'let' | 'const'
    // `let (x, y) = value` — a tuple destructuring declaration. The pattern
    // is irrefutable in FORM (bare symbols, `_` to skip a position, nested
    // tuple patterns — no literals or pins); a runtime shape mismatch is an
    // ordinary Error value. Requires an initializer; no type annotation.
    if (this.current.type === 'OPEN_PAREN') {
      const pattern = this.parseDeclarationPattern(new Set());
      if (pattern === null) return null;
      return this.finishDeclaration(isConst, kw.start, pattern, {
        allowType: false,
        requireValue: true,
      });
    }
    const nameTok = this.current;
    if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
      this.error(['symbol-expected'], nameTok.start, nameTok.end);
      return null;
    }
    this.advance();
    this.harvest(nameTok);
    const name =
      nameTok.type === 'VERBATIM_SYMBOL' ? (nameTok.value ?? '') : nameTok.text;
    // The literal words (`true`/`false`, `Infinity`/`oo`/`NaN`) are reserved:
    // they cannot name a binding (the `` `true` `` verbatim form still can).
    // Other reserved words are contextual and remain usable as identifiers
    // here.
    if (nameTok.type === 'SYMBOL' && LITERAL_WORDS.has(name))
      this.error(['reserved-word', name], nameTok.start, nameTok.end);
    const nameNode = this.wrap({ sym: name }, nameTok.start, nameTok.end);
    return this.finishDeclaration(isConst, kw.start, nameNode);
  }

  /** A tuple destructuring pattern in a declaration: `(a, b)`, `(a, _, c)`,
   * `(a, (b, c))`. Elements are bare symbols (`_` skips a position) or nested
   * tuple patterns; at least two elements are required (one element is a
   * parenthesized name, not a tuple). `names` collects the bound names across
   * nesting levels so a duplicate anywhere in the pattern is a diagnostic.
   * Returns a `Tuple` node, or `null` after reporting a diagnostic. */
  private parseDeclarationPattern(
    names: Set<string>
  ): MathJsonExpression | null {
    const open = this.advance(); // '('
    const elements: MathJsonExpression[] = [];
    // The number of elements written, with the nested patterns that have an
    // error, so that `((a), b)` is not reported as too short.
    let count = 0;
    let ok = true;
    if (!this.check('CLOSE_PAREN')) {
      for (;;) {
        count += 1;
        if (this.current.type === 'OPEN_PAREN') {
          const nested = this.parseDeclarationPattern(names);
          if (nested === null) ok = false;
          else elements.push(nested);
        } else if (
          this.current.type === 'SYMBOL' ||
          this.current.type === 'VERBATIM_SYMBOL'
        ) {
          const tok = this.advance();
          this.harvest(tok);
          const name =
            tok.type === 'VERBATIM_SYMBOL' ? (tok.value ?? '') : tok.text;
          if (tok.type === 'SYMBOL' && LITERAL_WORDS.has(name)) {
            this.error(['reserved-word', name], tok.start, tok.end);
            ok = false;
          }
          if (name !== '_') {
            if (names.has(name)) {
              this.error(['unexpected-symbol', name], tok.start, tok.end);
              ok = false;
            }
            names.add(name);
          }
          elements.push(this.wrap({ sym: name }, tok.start, tok.end));
        } else {
          this.error(['symbol-expected'], this.current.start, this.current.end);
          return null;
        }
        if (!this.match('COMMA')) break;
        if (this.check('CLOSE_PAREN')) break; // trailing comma
      }
    }
    let end = this.current.end;
    if (this.check('CLOSE_PAREN')) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', ')'], open.start, open.end);
      return null;
    }
    if (count < 2) {
      this.error(['pattern-too-short'], open.start, end);
      return null;
    }
    if (!ok) return null;
    return this.wrap(
      ['Tuple', ...elements] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /** Parse the optional `: Type` and `= value` tail of a declaration and build
   * the engine `Declare` node (type positional; `value`/`constant` in a
   * trailing attributes `Dictionary`). On a malformed type, returns `null`
   * after recovering at the statement boundary. The current token is the one
   * right after the declared name (`:`, `=`, or a separator). With `allowType:
   * false` a `:` annotation is a diagnostic; with `requireValue: true` a
   * missing `= value` is one (both used by destructuring declarations). */
  private finishDeclaration(
    isConst: boolean,
    start: number,
    nameNode: MathJsonExpression,
    options?: { allowType?: boolean; requireValue?: boolean }
  ): MathJsonExpression | null {
    let typeNode: MathJsonExpression | undefined;
    let annotationType: Type | undefined;
    let end = this.localEnd(nameNode) ?? this.previousEnd();

    if (this.check('OPERATOR') && this.current.text === ':') {
      if (options?.allowType === false) {
        this.error(
          ['unexpected-symbol', ':'],
          this.current.start,
          this.current.end
        );
        return null;
      }
      // A standalone annotation IS the whole type, so it may carry a trailing
      // `where` clause (`let f: (T) -> T where T: number = …`).
      const t = this.parseTypeAnnotation({
        allowWhere: true,
        declaration: true,
      });
      if (t === null) {
        // Diagnosed, cursor still at the error: skip the rest of the
        // declaration (ONCE) so the next statement still parses.
        this.recoverAtStatementBoundary();
        return null;
      }
      typeNode = t.node;
      annotationType = t.type;
      end = t.end;
    }

    let valueNode: MathJsonExpression | undefined;
    // `let a 3`: a value on the same line after the name misses its `=`.
    // The fixit inserts it, and the value is parsed.
    // A `(` after the name is not a value (`let f(x) = …` stays an
    // unexpected symbol).
    const missingEq =
      !(this.check('OPERATOR') && this.current.text === '=') &&
      this.current.type !== 'OPEN_PAREN' &&
      this.startsElementOnSameLine();
    if (missingEq) {
      const at = this.previousEnd();
      this.diagnostics.push({
        severity: 'error',
        message: ['literal-expected', '='],
        range: [
          this.baseOffset + this.current.start,
          this.baseOffset + this.current.end,
        ],
        fixits: [[this.baseOffset + at, this.baseOffset + at, ' =']],
      });
    }
    if (missingEq || (this.check('OPERATOR') && this.current.text === '=')) {
      const eq = missingEq ? this.current : this.advance(); // '='
      const reported = this.diagnostics.length;
      const init = this.parseExpression(0);
      if (init === null && this.diagnostics.length > reported) {
        // The parse of the value reported what is missing (`let f = (`).
      } else if (init === null) {
        // A value on another line is not there (`let a =` and then
        // `let b = 2`): the error is at the `=`.
        if (this.current.type === 'EOF' || this.current.precededByLinebreak)
          this.error(['expression-expected'], eq.start, eq.end);
        else
          this.error(
            ['expression-expected'],
            this.current.start,
            this.current.end
          );
      } else {
        valueNode = init;
        end = this.outerEnd(init) ?? this.previousEnd();
      }
    }
    if (options?.requireValue && valueNode === undefined) {
      // A destructuring declaration without an initializer binds nothing.
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }

    // Annotation-bound parameters (the "lambda lift"): a literal named
    // function-type annotation may bind the initializer's parameters.
    if (
      typeNode !== undefined &&
      annotationType !== undefined &&
      valueNode !== undefined
    )
      valueNode = this.reconcileFunctionAnnotation(
        typeNode,
        annotationType,
        valueNode
      );

    // Assemble `["Declare", name, type?, attributes?]`. The type is positional
    // when present; `value`/`constant` go in a trailing attributes Dictionary
    // that is omitted entirely when it would be empty.
    const parts: MathJsonExpression[] = ['Declare', nameNode];
    if (typeNode !== undefined) parts.push(typeNode);

    const entries: MathJsonExpression[] = [];
    if (valueNode !== undefined)
      entries.push(this.kvPair('value', valueNode, start, end));
    if (isConst)
      entries.push(
        this.kvPair(
          'constant',
          this.wrap({ sym: 'True' }, start, end),
          start,
          end
        )
      );
    if (entries.length > 0)
      parts.push(
        this.wrap(
          ['Dictionary', ...entries] as MathJsonExpression[],
          start,
          end
        )
      );

    return this.wrap(parts, start, end);
  }

  /**
   * Annotation-bound parameters (the "lambda lift") — see
   * `docs/LANGUAGE-MODEL.md`.
   *
   * A parameter name binds wherever it appears. When a declaration's
   * annotation is a LITERAL function type whose parameters are all named and
   * the initializer is not itself a function literal, the names bind: the
   * initializer becomes the body of a lambda whose parameters come from the
   * annotation, so `const f : (x: number) -> number = x^2 + 1` means
   * `= (x) => x^2 + 1`. The lifted `Declare` is the exact shape the
   * explicit-lambda spelling produces; the engine's declared-type
   * reconciliation does the rest.
   *
   * When the initializer IS a function literal, the two parameter lists must
   * agree positionally; a disagreement is a `parameter-name-mismatch`
   * diagnostic. Exception: under a NESTED-arrow annotation
   * (`(x: number) -> (y: number) -> number`) a lambda whose names don't
   * match the outermost level is read as the outer lift's BODY
   * (`= (y) => x + y` binds `x` around the inner lambda) — only the
   * outermost level ever lifts.
   *
   * Deliberately inert (the initializer must then be an explicit lambda):
   * alias annotations (a literal signature's source text starts with `(` —
   * binders are written where they bind, and a name that merely RESOLVES to
   * a signature does not bind); zero-parameter signatures (nothing to bind,
   * and the initializer may legitimately be a thunk-valued expression);
   * generic (`where`-quantified), effectful, optional/variadic, and partially named
   * signatures.
   */
  private reconcileFunctionAnnotation(
    typeNode: MathJsonExpression,
    type: Type,
    valueNode: MathJsonExpression
  ): MathJsonExpression {
    if (typeof type === 'string' || type.kind !== 'signature') return valueNode;
    const text = stringValue(typeNode);
    if (text === null || !text.startsWith('(')) return valueNode;
    if (type.typeParams !== undefined || type.effects !== undefined)
      return valueNode;
    if (type.optArgs !== undefined || type.variadicArg !== undefined)
      return valueNode;
    const args = type.args ?? [];
    if (args.length === 0) return valueNode;
    const names: string[] = [];
    for (const a of args) {
      if (a.name === undefined) return valueNode;
      names.push(a.name);
    }

    const ops = fnOps(valueNode);
    if (ops !== null && ops[0] === 'Function') {
      const params = ops.slice(2);
      const lambdaNames = params.map(paramNameOf);
      if (
        lambdaNames.length === names.length &&
        names.every((n, i) => lambdaNames[i] === n)
      )
        return valueNode; // the lambda IS the declared function value

      if (typeof type.result !== 'string' && type.result.kind === 'signature')
        return this.liftAnnotation(typeNode, text, names, valueNode);

      if (lambdaNames.length === names.length) {
        for (let i = 0; i < names.length; i++) {
          if (lambdaNames[i] === null || lambdaNames[i] === names[i]) continue;
          this.reportParameterNameMismatch(
            typeNode,
            type,
            lambdaNames,
            params[i],
            lambdaNames[i]!,
            names[i]
          );
          break;
        }
      }
      // An arity disagreement is the declared-type check's job, not ours.
      return valueNode;
    }

    return this.liftAnnotation(typeNode, text, names, valueNode);
  }

  /** Wrap a declaration initializer as a `Function` whose parameters are the
   * annotation's named parameters. Each synthesized parameter points at its
   * name's span inside the annotation source when it can be found there
   * (best-effort; offsets feed diagnostics only). */
  private liftAnnotation(
    typeNode: MathJsonExpression,
    text: string,
    names: string[],
    valueNode: MathJsonExpression
  ): MathJsonExpression {
    const start = this.localStart(valueNode) ?? 0;
    const end = this.localEnd(valueNode) ?? this.previousEnd();
    // The node's span starts at the `:`-adjacent whitespace while `text` is
    // trimmed; anchor name lookups at the trimmed text's actual offset.
    const typeStart = this.trimmedTypeStart(typeNode, text);
    let cursor = 0;
    const params = names.map((name) => {
      if (typeStart !== undefined) {
        const at = findParamName(text, name, cursor);
        if (at >= 0) {
          cursor = at + name.length;
          return this.wrap(
            { sym: name },
            typeStart + at,
            typeStart + at + name.length
          );
        }
      }
      return this.wrap({ sym: name }, start, end);
    });
    return this.wrap(
      ['Function', valueNode, ...params] as MathJsonExpression[],
      start,
      end
    );
  }

  /** `const f : (y: number) -> number = (x) => …` — the annotation and the
   * lambda name the same positional parameter differently. The fixit renames
   * the ANNOTATION to the lambda's names: the lambda's names are the binders
   * the body actually uses, so that direction is the semantics-preserving
   * single edit. */
  private reportParameterNameMismatch(
    typeNode: MathJsonExpression,
    type: FunctionSignature,
    lambdaNames: (string | null)[],
    at: MathJsonExpression,
    lambdaName: string,
    annotationName: string
  ): void {
    const anchor = nodeOffsets(at) ?? nodeOffsets(typeNode);
    const diagnostic: ParsingDiagnostic = {
      severity: 'error',
      message: ['parameter-name-mismatch', lambdaName, annotationName],
      range: anchor ? [anchor[0], anchor[1]] : [0, 0],
    };
    const text = stringValue(typeNode);
    const typeStart =
      text !== null ? this.trimmedTypeStart(typeNode, text) : undefined;
    if (text !== null && typeStart !== undefined) {
      const args = type.args ?? [];
      diagnostic.fixits = [
        [
          this.baseOffset + typeStart,
          this.baseOffset + typeStart + text.length,
          typeToString({
            ...type,
            args: args.map((a, i) => ({
              ...a,
              name: lambdaNames[i] ?? a.name,
            })),
          }),
        ],
      ];
    }
    this.diagnostics.push(diagnostic);
  }

  /** Local offset where a held type node's TRIMMED source text begins (the
   * node's span starts right after the `:`, including any whitespace). */
  private trimmedTypeStart(
    typeNode: MathJsonExpression,
    text: string
  ): number | undefined {
    const start = this.localStart(typeNode);
    const end = this.localEnd(typeNode);
    if (start === undefined || end === undefined) return undefined;
    const at = this.source.slice(start, end).indexOf(text);
    return at < 0 ? start : start + at;
  }

  /** Build a `["KeyValuePair", key, value]` attributes entry with a bare-symbol
   * key (matching the engine's attributes-Dictionary accessor). */
  private kvPair(
    key: string,
    value: MathJsonExpression,
    start: number,
    end: number
  ): MathJsonExpression {
    return this.wrap(
      [
        'KeyValuePair',
        this.wrap({ sym: key }, start, end),
        value,
      ] as MathJsonExpression[],
      start,
      end
    );
  }

  //
  // ─── Type declarations (`type name = …` / `type alias name = …`) ──────────
  //
  // Two forms, mirroring the engine's `DeclareType` primitive:
  //
  //   type point = tuple<x: integer, y: integer>       // NOMINAL
  //     → ["DeclareType", "point", {str: "tuple<x: integer, y: integer>"}]
  //
  //   type alias pair = tuple<number, number>          // STRUCTURAL alias
  //     → ["DeclareType", "pair", {str: "tuple<number, number>"},
  //          ["Dictionary", ["KeyValuePair", "alias", "True"]]]
  //
  // The name is a symbol and the body is the *trimmed source text* of the type
  // (like every other Epsil type position — the parsed Type is discarded).
  // The bare form declares a new, distinct type (nominal-by-default is already
  // `DeclareType`'s contract, so it needs no attributes); the `alias` word —
  // matching the `alias -> True` attribute and `ce.declareType`'s
  // `{alias: true}` — declares a structural abbreviation.
  //
  // `alias` is NOT reserved: the disambiguation is pure lookahead. `type alias
  // point = …` is an alias statement because a NAME and `=`/`<` follow
  // `alias`; `type alias = tuple<…>` (only `=` after `alias`) declares a
  // nominal type literally named `alias` — legal, discouraged, pinned in a
  // test.
  //
  // `type alias Name<T> = …` declares a GENERIC alias: the clause rides the
  // attributes bag as its source TEXT (`typeParams -> "T, U: number"`), and
  // the body parses with those names in scope as type parameters. The BARE
  // (nominal) form with a clause keeps its `type-variables-unsupported`
  // diagnostic — parameterized nominal types are out of scope.
  //

  /** Does the current `type` SYMBOL token head a `type` statement? Only the
   * shapes `type Name =` / `type Name<` and `type alias Name =` /
   * `type alias Name<` claim it; everything else leaves `type` an ordinary
   * identifier. */
  private isTypeStatement(): boolean {
    // `type alias Name =` / `type alias Name<`: probed FIRST, and it requires
    // a NAME after `alias` — so `type alias = …` falls through to the bare
    // form below, declaring a nominal type named `alias` (D8).
    if (this.isTypeAliasAt(1)) return true;

    // CONFORMANCE (`type string is Hashable`, `type list<integer> is …`): a
    // same-line, top-level `is` claims the statement too — but ONLY when the
    // span between `type` and that `is` actually denotes a type: it must
    // start with a name and parse, in full, as a type expression. Without
    // that check any expression whose head is a binding named `type` and
    // which contains a top-level `is` (`type + 1 is integer`) would be
    // hijacked. Statement position is otherwise disjoint from the
    // expression-position `is` type test (`x is integer`), which the Pratt
    // loop reads at TYPE_TEST_PRECEDENCE — and requiring at least one token
    // between `type` and `is` keeps `type is integer` (a type test on a
    // binding NAMED `type`) an expression, as before.
    const head = this.peek(1);
    if (head.type === 'SYMBOL' || head.type === 'VERBATIM_SYMBOL') {
      const conf = this.scanConformanceIs(this.pos + 1);
      if (
        conf !== null &&
        !conf.hasAssign &&
        conf.at > this.pos + 1 &&
        denotesTypeTarget(
          this.source.slice(this.current.end, this.tokens[conf.at].start)
        )
      )
        return true;
    }

    const name = this.peek(1);
    if (name.type !== 'SYMBOL') return false;
    const next = this.peek(2);
    return next.type === 'OPERATOR' && isTypeStatementHead(next.text);
  }

  /**
   * Locate the `is` of a conformance declaration: a SYMBOL `is` at bracket
   * depth 0, reached without crossing a statement boundary. Returns its token
   * INDEX and whether a top-level `=` precedes it — the combined
   * declare-and-conform form (`type Point = tuple<…> is Comparable`).
   *
   * A line break ENDS the scan only when it happens at depth 0, where it is a
   * statement boundary: a `type` head and its `is` must start on the same
   * line, so `is` written on the line AFTER a complete type body is not this
   * statement's. Inside a bracketed group a line break is mere layout, so a
   * multi-line body keeps its conformance clause:
   *
   * ```
   * type Point = object{
   *   x: number
   * } is Comparable { … }
   * ```
   *
   * Four kinds of group hold the depth open: parentheses, square brackets,
   * braces (all three arrive as their own token types) and ANGLE brackets,
   * which have no token type of their own and are counted by
   * {@link angleDepthAfter}.
   *
   * `from` is the token index just past the `type` word.
   */
  private scanConformanceIs(from: number): {
    at: number;
    hasAssign: boolean;
  } | null {
    let depth = 0;
    let angleDepth = 0;
    let hasAssign = false;
    for (let i = from; i < this.tokens.length; i++) {
      const t = this.tokens[i];
      if (t.type === 'EOF' || t.type === 'SEMICOLON') return null;
      // Tested BEFORE this token's own depth contribution, so the `}` or `>`
      // that closes a multi-line group may itself open the line.
      if (t.precededByLinebreak && depth === 0 && angleDepth === 0) return null;
      switch (t.type) {
        case 'OPEN_PAREN':
        case 'OPEN_BRACKET':
        case 'OPEN_BRACE':
          depth += 1;
          break;
        case 'CLOSE_PAREN':
        case 'CLOSE_BRACKET':
        case 'CLOSE_BRACE':
          if (depth === 0) return null;
          depth -= 1;
          break;
        case 'OPERATOR':
          angleDepth = this.angleDepthAfter(i, angleDepth);
          if (depth === 0 && angleDepth === 0 && t.text === '=')
            hasAssign = true;
          break;
        case 'SYMBOL':
          if (depth === 0 && angleDepth === 0 && t.text === 'is')
            return { at: i, hasAssign };
          break;
      }
    }
    return null;
  }

  /**
   * The angle-bracket depth after reading the OPERATOR token at `index`, given
   * the depth `angleDepth` in force before it. Shared by the two head scans
   * that have to run past a multi-line type body —
   * {@link scanConformanceIs} and {@link isMathFunctionDef} — because a
   * generic type spelled across lines (`tuple<\n  a: integer\n>`) is only held
   * open by its angles.
   *
   * Angle brackets are not tokens. The Epsil lexer maximal-munches a run of
   * `+-*\/^=<>!&|~:?%.` characters into ONE `OPERATOR` token, which has two
   * consequences. A genuine bracket run arrives fused (`list<list<integer>>`
   * ends in a single `>>` token, worth two closes), and an angle character
   * also arrives fused into tokens that are not brackets at all: `<=`, `>=`,
   * `=>`, `<-`, `<>`. So only a token that is NOTHING BUT angle characters is
   * read as a bracket run — after the function-type arrow `->` is removed, so
   * that its `>` neither closes a group nor disqualifies the rest of the
   * token (`->>` is an arrow followed by one close).
   *
   * A `<` opens a group only when its token is ATTACHED to the token before
   * it, with no whitespace between them. That is how a generic application is
   * written (`tuple<`, `list<`), whereas a comparison is spaced (`n < 3`).
   * The test matters because an opened group is never force-closed: an
   * unmatched `<` would hold the depth above zero for the rest of the file,
   * disabling the depth-0 line-break test that both callers use as their
   * statement boundary, and letting the scan pull an `is` — or an `=` — off
   * some unrelated later line. A `>` needs no attachment test, since it only
   * ever closes a group that is already open; an unmatched one is ignored, so
   * a stray comparison `>` scans exactly as it did before angles were counted.
   */
  private angleDepthAfter(index: number, angleDepth: number): number {
    const t = this.tokens[index];
    const run = t.text.replaceAll('->', '');
    if (run.length === 0 || /[^<>]/.test(run)) return angleDepth;
    const attached = index > 0 && t.start === this.tokens[index - 1].end;
    let result = angleDepth;
    for (const ch of run) {
      if (ch === '<') {
        if (attached) result += 1;
      } else if (ch === '>' && result > 0) result -= 1;
    }
    return result;
  }

  /** Is the token `n` ahead of the current one the `alias` word of a
   * `type alias Name =` / `type alias Name<` statement? */
  private isTypeAliasAt(n: number): boolean {
    const alias = this.peek(n);
    if (alias.type !== 'SYMBOL' || alias.text !== 'alias') return false;
    if (this.peek(n + 1).type !== 'SYMBOL') return false;
    const next = this.peek(n + 2);
    return next.type === 'OPERATOR' && isTypeStatementHead(next.text);
  }

  private parseTypeStatement(): MathJsonExpression | null {
    const kw = this.advance(); // 'type'

    // CONFORMANCE (`type <target> is P₁ & P₂ [{ … }]`): the target is the
    // type-expression SOURCE up to a same-line, top-level `is`, so it may be
    // any named ground type (`string`, `list<integer>`, `Point`) — the engine
    // is the authority on what a legal target is. When a top-level `=`
    // precedes the `is`, this is the COMBINED form: the declaration is parsed
    // by the ordinary path below and the conformance is queued after it.
    const conf = this.scanConformanceIs(this.pos);
    if (conf !== null && !conf.hasAssign)
      return this.parseConformanceStatement(kw, conf.at);

    // `alias` is consumed only in the `type alias Name =`/`<` shape (checked
    // relative to the CURRENT token, now that `type` is consumed).
    const isAlias = this.isTypeAliasAt(0);
    if (isAlias) this.advance(); // 'alias'
    const nameTok = this.advance(); // the type name
    this.harvest(nameTok);
    const name = nameTok.text;
    if (HARD_RESERVED_WORDS.has(name)) {
      this.error(['reserved-word', name], nameTok.start, nameTok.end);
      return null;
    }

    // A type belongs to the scope of the program, so a `type` statement is
    // legal only at the top level of a program. Inside a block or a function body it is a hard error
    // — no hoisting. The name is NOT seeded (a declaration that errors
    // declares nothing), so a later annotation naming it gets an accurate
    // `Unknown type`; recovery skips just this statement, keeping the rest of
    // the block. The engine's`DeclareType` handler enforces the same rule for
    // MathJSON programs.
    if (this.blockDepth > 0) {
      this.error(
        ['type-declaration-not-top-level', name],
        kw.start,
        nameTok.end
      );
      this.recoverAtStatementBoundary();
      return null;
    }

    // Record the name BEFORE the body is parsed: a type alias may refer to
    // itself (`type json = list<json> | integer`), and later annotations in the
    // same program must see it too.
    const wasKnown = this.knownTypeNames.has(name);
    this.knownTypeNames.add(name);
    // …but undo that seeding on every failure path below: a declaration that
    // did not parse declares nothing, and leaving the name in the set makes a
    // later annotation parse cleanly only to fail at evaluation with a
    // confusing `Unknown type`. A name that was ALREADY known (host-supplied,
    // or an earlier `type` statement) is left alone.
    const unseed = (): void => {
      if (!wasKnown) this.knownTypeNames.delete(name);
    };

    // The type-parameter clause of a GENERIC alias (`type alias Pair<T> = …`)
    // or of a parameterized NOMINAL type (`type tree<out T> = …`). Only the
    // nominal form takes a VARIANCE marker: an alias is transparent, so it has
    // no relation between two applications to declare.
    let clauseText: string | undefined;
    let clauseDecls: readonly TypeParamDecl[] = [];
    if (this.check('OPERATOR') && this.current.text.startsWith('<')) {
      const clauseStart = this.current.start;
      const diagBefore = this.diagnostics.length;
      // The marker is SCANNED for both forms so an alias that writes one gets
      // the explanatory diagnostic below rather than a bare syntax error.
      const clause = this.parseTypeParamClause(name, true);
      // `undefined` is unreachable (the `<` was just checked); `null` and an
      // EMPTY clause (`<>`, already diagnosed) declare nothing.
      if (
        clause === null ||
        clause === undefined ||
        clause.decls.length === 0
      ) {
        unseed();
        this.recoverAtStatementBoundary();
        return null;
      }
      // The clause TEXT rides the lowering (A1): the engine re-parses it with
      // the shared clause parser on the `DeclareType` route. Sliced from the
      // source between the angle brackets, so the author's spelling of a bound
      // (`T: list<integer>`) survives verbatim.
      // Trimmed for the lowering, but the shared parser reports positions
      // relative to the TRIMMED text, so the leading-whitespace it dropped has
      // to be added back when a diagnostic is placed (`Pair< number, T>`).
      const rawText = this.source.slice(clauseStart + 1, clause.end - 1);
      const text = rawText.trim();
      const textOffset = rawText.length - rawText.trimStart().length;

      // The scanner above is the SOURCE-RANGE half of the clause reader; the
      // shared parser in the type layer is the authority on what a clause
      // MEANS (reserved names, duplicates, ground bounds). Run it here so the
      // statement is rejected at parse time rather than lowering text the
      // engine will refuse — and so the two readers cannot drift. A shape the
      // scanner already diagnosed (a duplicate name, which it drops) is not
      // re-reported.
      const checked = parseTypeParameterClause(text, this.typeResolver);
      if ('error' in checked) {
        if (this.diagnostics.length === diagBefore)
          this.error(
            ['type-annotation-error', checked.error.message],
            clauseStart + 1 + textOffset + checked.error.position,
            Math.min(
              clauseStart + 2 + textOffset + checked.error.position,
              this.source.length
            )
          );
        unseed();
        this.recoverAtStatementBoundary();
        return null;
      }

      // Variance on a transparent alias is meaningless (design §2). Diagnosed
      // here rather than left to the engine so the author sees it at the
      // declaration.
      const marked = isAlias
        ? checked.params.find((p) => p.variance !== undefined)
        : undefined;
      if (marked !== undefined) {
        this.error(
          [
            'type-annotation-error',
            `The type parameter \`${marked.name}\` of the alias \`${name}\` cannot declare a variance: an alias is transparent, so its applications are expanded rather than related`,
          ],
          clauseStart,
          clause.end
        );
        unseed();
        this.recoverAtStatementBoundary();
        return null;
      }

      clauseDecls = clause.decls;
      clauseText = text;
    }

    // Set also with no parameters: the declaration hides a generic type of
    // the host with the same name.
    this.declaredTypeParams.set(name, clauseDecls);

    // The clause's names are in scope for the BODY (and only for it): `tuple<T,
    // T>` must read `T` as a type parameter, not report an unknown type. Only
    // the names this clause ADDED are removed afterwards, so a parameter
    // shadowing a user type leaves that type known.
    const seededParams = clauseDecls.filter(
      (d) => !this.knownTypeNames.has(d.name)
    );
    for (const d of clauseDecls) this.knownTypeNames.add(d.name);
    const unseedParams = (): void => {
      for (const d of seededParams) this.knownTypeNames.delete(d.name);
    };

    const eq = this.advance(); // '='
    // A `|` before the first member is layout: each variant of a sum type, or
    // each member of a union, can have a line of its own.
    const bodyStart =
      this.check('OPERATOR') && this.current.text === '|'
        ? this.advance().end
        : eq.end;

    // SUM-TYPE SUGAR (A1): a NON-alias `type` statement whose body is a
    // top-level union of constructor arms declares the variants and the sum in
    // one statement. Probed BEFORE the ordinary body parse, since call-form
    // (`plus(op1: node, op2: node)`) is not type syntax at all. A body that
    // does not trigger falls through to the existing path untouched.
    // A trailing conformance clause takes the ordinary type-body path (which
    // stops at `is` — `is` cannot begin a type token): the sum scanner reads
    // the raw source to the end of the statement and would swallow the clause.
    // Sum sugar cannot be combined with a conformance.
    if (!isAlias && conf === null) {
      const sum = this.parseSumTypeArms(bodyStart, name);
      if (sum !== undefined) {
        unseedParams();
        if (sum === null) {
          unseed();
          this.recoverAtStatementBoundary();
          return null;
        }
        return this.buildSumTypeStatement(
          kw.start,
          name,
          nameTok,
          clauseText,
          sum
        );
      }
    }

    // A `type` body IS the whole type, so it may carry a trailing clause — and
    // a NOMINAL `type` body is the ONE position where an `object{…}` layout is
    // legal (every other route refuses the form with `object-type-not-inline`).
    // A `type alias` body is not one of them: an object type is nominal, and a
    // structural alias to a layout would make two aliases of the same shape
    // interchangeable, which object types deliberately do not allow.
    const body = this.parseTypeBody(bodyStart, {
      allowWhere: true,
      allowObjectType: !isAlias,
    });
    unseedParams();
    if (body === null) {
      unseed();
      // The type subparse diagnosed but did not move: skip the rest of this
      // statement (ONCE — see `recoverAtStatementBoundary`) so the next one
      // still parses.
      this.recoverAtStatementBoundary();
      return null;
    }

    const start = kw.start;
    const end = body.end;
    const doc = docCommentText(kw);
    const parts: MathJsonExpression[] = [
      'DeclareType',
      this.wrap({ sym: name }, nameTok.start, nameTok.end),
      body.node,
    ];
    // Attributes are carried only when something departs from the defaults:
    // nominal is `DeclareType`'s default, so the bare unparameterized form
    // needs none. `alias -> True` marks the structural form; a clause rides as
    // its source TEXT, bracket-free (A1 / §3.1), for BOTH forms — the variance
    // marker of a parameterized nominal type is just more clause text.
    if (isAlias || clauseText !== undefined || doc !== undefined) {
      const entries: MathJsonExpression[] = ['Dictionary'];
      if (isAlias)
        entries.push(
          this.kvPair(
            'alias',
            this.wrap({ sym: 'True' }, start, end),
            start,
            end
          )
        );
      if (clauseText !== undefined)
        entries.push(
          this.kvPair(
            'typeParams',
            this.wrap({ str: clauseText }, start, end),
            start,
            end
          )
        );
      if (doc !== undefined)
        entries.push(
          this.kvPair(
            'description',
            this.wrap({ str: doc }, start, end),
            start,
            end
          )
        );
      parts.push(this.wrap(entries, start, end));
    }
    const declaration = this.wrap(parts, start, end);

    // The COMBINED form: the declaration is this statement's node, and the
    // conformance — whose target is the name just declared — is queued as the
    // next top-level statement. Both are top-level only, so a `Block`
    // wrapper is not an option).
    if (
      conf !== null &&
      this.current.type === 'SYMBOL' &&
      this.current.text === 'is'
    ) {
      const conformance = this.parseConformanceTail(
        start,
        this.wrap({ str: name }, nameTok.start, nameTok.end)
      );
      if (conformance === null) {
        unseed();
        return null;
      }
      this.pendingStatement = conformance;
    }
    return declaration;
  }

  //
  // ─── Protocol declarations and conformance ────────────────────────────────
  //
  // Three protocol statement forms:
  //
  //   protocol Comparable {
  //     function compare(self: Self, other: Self) -> "<" | "=" | ">"
  //     readonly key: string
  //   }
  //     → ["DeclareProtocol", "Comparable",
  //         ["Dictionary",
  //           ["KeyValuePair", "compare",
  //             ["Pair", {str: "function"},
  //                      {str: "(self: Self, other: Self) -> \"<\"|\"=\"|\">\""}]],
  //           ["KeyValuePair", "key", ["Pair", {str: "readonly"}, {str: "string"}]]]]
  //
  //   type string is Hashable & Comparable
  //     → ["DeclareConformance", {str: "string"}, ["List", "Hashable", "Comparable"]]
  //
  //   type string is Comparable { function compare(a, b) { … } }
  //     → ["DeclareConformance", {str: "string"}, ["List", "Comparable"],
  //         ["Dictionary", ["KeyValuePair", "compare", <function literal>]]]
  //
  // Like a `type` body, every member SIGNATURE is captured as trimmed source
  // TEXT and re-parsed by the engine — which is what keeps `Self` (a textual
  // substitution token, never a declarable type) engine-side.
  //
  // `readonly`/`readwrite`/`get`/`set`/`Self` are CONTEXTUAL: they mean
  // something only inside these braces and are not reserved words. Only
  // `protocol` itself is claimed.
  //

  /** `protocol NAME [extends P₁, P₂, …] { member* }` — top-level only, like
   * `type`. */
  private parseProtocolStatement(): MathJsonExpression | null {
    const kw = this.advance(); // 'protocol'

    const nameTok = this.current;
    if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
      this.error(['protocol-name-expected'], nameTok.start, nameTok.end);
      this.recoverAtStatementBoundary();
      return null;
    }
    this.advance();
    this.harvest(nameTok);
    const name =
      nameTok.type === 'VERBATIM_SYMBOL' ? (nameTok.value ?? '') : nameTok.text;
    if (nameTok.type === 'SYMBOL' && HARD_RESERVED_WORDS.has(name)) {
      this.error(['reserved-word', name], nameTok.start, nameTok.end);
      this.recoverAtStatementBoundary();
      return null;
    }
    // A protocol declared by THIS program is a protocol name for the rest of it,
    // so a later annotation naming it gets `protocol-in-type-position` rather
    // than `Unknown type`. NOT a type name (P8) — see `protocolNames`.
    //
    // Seeded here, for the member block, and UNSEEDED on every failure return
    // below: a declaration the parser discards must not flavor the diagnostics
    // of the rest of the program. A name that was already known — the engine's
    // registry, or an earlier statement re-declaring the protocol — stays.
    const knownProtocol = this.protocolNames.has(name);
    const discardProtocol = (): null => {
      if (!knownProtocol) this.protocolNames.delete(name);
      return null;
    };
    this.protocolNames.add(name);

    // The optional `extends P₁, P₂, …` tail: the protocols this one extends.
    // `extends` is a SOFT keyword, recognized only here (like `is` and
    // `where`), so a symbol named `extends` stays legal everywhere else. The
    // parents are separated by commas, not by `&`: `&` joins the protocols of
    // a conformance, and this list reads like a parameter list. A parent is
    // NOT seeded in `protocolNames`: a parent must be declared before the
    // protocol that extends it, so a parent the parser does not know is left
    // to the engine's `protocol-unknown`.
    const parents: MathJsonExpression[] = ['List'];
    let parentsStart = 0;
    let parentsEnd = 0;
    if (this.check('SYMBOL') && this.current.text === 'extends') {
      parentsStart = this.advance().end;
      for (;;) {
        const tok = this.current;
        if (tok.type !== 'SYMBOL' && tok.type !== 'VERBATIM_SYMBOL') {
          this.error(['protocol-name-expected'], tok.start, tok.end);
          this.recoverAtStatementBoundary();
          return discardProtocol();
        }
        const parent =
          tok.type === 'VERBATIM_SYMBOL' ? (tok.value ?? '') : tok.text;
        if (
          tok.type === 'SYMBOL' &&
          (HARD_RESERVED_WORDS.has(parent) ||
            CONTEXTUAL_STATEMENT_WORDS.has(parent))
        ) {
          // The same reading as a conformance tail: a statement head in this
          // position is a missing protocol name.
          if (CONTEXTUAL_STATEMENT_WORDS.has(parent))
            this.error(['protocol-name-expected'], tok.start, tok.end);
          else this.error(['reserved-word', parent], tok.start, tok.end);
          this.recoverAtStatementBoundary();
          return discardProtocol();
        }
        this.advance();
        this.harvest(tok);
        parents.push(this.wrap({ sym: parent }, tok.start, tok.end));
        parentsEnd = tok.end;
        if (!this.match('COMMA')) break;
      }
    }

    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      this.recoverAtStatementBoundary();
      return discardProtocol();
    }

    const open = this.advance(); // '{'
    this.brackets.push(open);
    const entries: MathJsonExpression[] = ['Dictionary'];
    const memberDocs: MathJsonExpression[] = ['Dictionary'];
    // `Self` names the conforming type inside a protocol declaration. Seeded
    // for the member signatures only — it never reaches the engine's type
    // registry (P12), and a user type of the same name is left known.
    const unseedSelf = this.seedSelfTypeName();
    try {
      for (;;) {
        while (this.match('SEMICOLON')) {
          /* empty member */
        }
        if (this.check('CLOSE_BRACE') || this.check('EOF')) break;
        const startPos = this.pos;
        // The `///` comment before a member documents it.
        const memberDoc = docCommentText(this.current);
        const memberStart = this.current.start;
        const member = this.parseProtocolMember(name);
        if (member === null) {
          this.recoverInBracket();
          break;
        }
        entries.push(member);
        const memberName = symbol(operand(member, 1));
        if (memberDoc !== undefined && memberName !== null)
          memberDocs.push(
            this.kvPair(
              memberName,
              this.wrap({ str: memberDoc }, memberStart, this.current.start),
              memberStart,
              this.current.start
            )
          );
        if (this.pos === startPos) this.advance();
      }
    } finally {
      unseedSelf();
    }
    this.brackets.pop();

    let end: number;
    if (this.check('CLOSE_BRACE')) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', '}'], open.start, open.end);
      end = this.current.start;
      if (this.atStrayCloser()) this.advance();
    }

    // A protocol belongs to the scope of the program, exactly like a type: a
    // declaration inside a block or a function body is a hard error, with no hoisting. Checked
    // AFTER the member block is consumed — "the statement is parsed and
    // discarded", so the cursor lands past the closing brace and the rest of
    // the enclosing block still parses. The engine's `DeclareProtocol`
    // handler enforces the same rule for MathJSON programs.
    if (this.blockDepth > 0) {
      this.error(
        ['protocol-declaration-not-top-level', name],
        kw.start,
        nameTok.end
      );
      this.recoverAtStatementBoundary();
      return discardProtocol();
    }

    const parts: MathJsonExpression[] = [
      'DeclareProtocol',
      this.wrap({ sym: name }, nameTok.start, nameTok.end),
    ];
    // A SEMANTIC protocol (`protocol Copyable {}`) declares no members, so it
    // carries no dictionary at all, unless it has parents: the parent list is
    // the third operand, so the members operand is then required, an empty
    // `["Dictionary"]` for a protocol with no members of its own. The `///`
    // comments of the protocol and of its members are the fourth operand,
    // `["Dictionary", description: …, members: ["Dictionary", member: …]]`,
    // and require the two before it.
    const doc = docCommentText(kw);
    const attributes: MathJsonExpression[] = ['Dictionary'];
    if (doc !== undefined)
      attributes.push(
        this.kvPair(
          'description',
          this.wrap({ str: doc }, kw.start, end),
          kw.start,
          end
        )
      );
    if (memberDocs.length > 1)
      attributes.push(
        this.kvPair(
          'members',
          this.wrap(memberDocs, open.start, end),
          open.start,
          end
        )
      );
    const documented = attributes.length > 1;
    if (entries.length > 1 || parents.length > 1 || documented)
      parts.push(this.wrap(entries, open.start, end));
    if (parents.length > 1 || documented)
      parts.push(
        parents.length > 1
          ? this.wrap(parents, parentsStart, parentsEnd)
          : this.wrap(parents, nameTok.end, nameTok.end)
      );
    if (documented) parts.push(this.wrap(attributes, kw.start, end));
    return this.wrap(parts, kw.start, end);
  }

  /** One member of a `protocol` body: `function f(…) -> T`, or
   * `readonly`/`readwrite` NAME `:` T. */
  private parseProtocolMember(protocolName: string): MathJsonExpression | null {
    const kw = this.current;
    if (kw.type !== 'SYMBOL') {
      this.error(
        ['protocol-member-signature-expected', protocolName],
        kw.start,
        kw.end
      );
      return null;
    }

    if (kw.text === 'function') {
      this.advance();
      const nameTok = this.current;
      if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
        this.error(['symbol-expected'], nameTok.start, nameTok.end);
        return null;
      }
      this.advance();
      this.harvest(nameTok);
      const member =
        nameTok.type === 'VERBATIM_SYMBOL'
          ? (nameTok.value ?? '')
          : nameTok.text;
      if (!this.check('OPEN_PAREN')) {
        this.error(
          ['opening-bracket-expected', '('],
          this.current.start,
          this.current.end
        );
        return null;
      }
      // The whole `(params) -> result` IS a signature type, so the type
      // subparser reads it in one go from the raw source (the `parseTypeBody`
      // pattern) and the cursor is re-synced afterwards.
      const signature = this.parseProtocolSignature();
      if (signature === null) return null;
      return this.kvPair(
        member,
        this.wrap(
          [
            'Pair',
            this.wrap({ str: 'function' }, kw.start, kw.end),
            signature.node,
          ] as MathJsonExpression[],
          kw.start,
          signature.end
        ),
        kw.start,
        signature.end
      );
    }

    if (kw.text === 'readonly' || kw.text === 'readwrite') {
      const kind = kw.text;
      this.advance();
      const nameTok = this.current;
      if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
        this.error(['symbol-expected'], nameTok.start, nameTok.end);
        return null;
      }
      this.advance();
      this.harvest(nameTok);
      const member =
        nameTok.type === 'VERBATIM_SYMBOL'
          ? (nameTok.value ?? '')
          : nameTok.text;
      if (!this.check('OPERATOR') || this.current.text !== ':') {
        this.error(
          ['protocol-member-signature-expected', protocolName],
          this.current.start,
          this.current.end
        );
        return null;
      }
      const colon = this.advance(); // ':'
      const type = this.parseTypeBody(colon.end);
      if (type === null) return null;
      return this.kvPair(
        member,
        this.wrap(
          [
            'Pair',
            this.wrap({ str: kind }, kw.start, kw.end),
            type.node,
          ] as MathJsonExpression[],
          kw.start,
          type.end
        ),
        kw.start,
        type.end
      );
    }

    // A bare `value: string` member: the author meant a property but left out
    // the keyword that says whether it can be written.
    if (this.peek(1).type === 'OPERATOR' && this.peek(1).text === ':') {
      this.error(
        ['protocol-member-keyword-missing', kw.text],
        kw.start,
        this.peek(1).end
      );
      return null;
    }

    this.error(
      ['protocol-member-signature-expected', protocolName],
      kw.start,
      kw.end
    );
    return null;
  }

  /** `type <target> is …` — the standalone conformance statement. `isIndex`
   * is the token index of the `is`, located by {@link scanConformanceIs}. */
  private parseConformanceStatement(
    kw: Token,
    isIndex: number
  ): MathJsonExpression | null {
    const isTok = this.tokens[isIndex];
    const target = this.source.slice(kw.end, isTok.start).trim();
    if (target.length === 0) {
      this.error(
        ['type-annotation-error', 'Expected a type'],
        kw.end,
        isTok.start
      );
      this.recoverAtStatementBoundary();
      return null;
    }

    // Top-level only, exactly like a `type` declaration: a conformance is a
    // fact about a TYPE, and a type belongs to the scope of the program.
    if (this.blockDepth > 0) {
      this.error(
        ['type-declaration-not-top-level', target],
        kw.start,
        isTok.end
      );
      this.recoverAtStatementBoundary();
      return null;
    }

    // The head of a CONDITIONAL conformance names its variables; the trailing
    // `where` clause is the single binding site, so it — and nothing else — may
    // bound them. A bound written in the head has no other reading, so it is
    // steered rather than left to the type subparser's `Expected >, got :`.
    // Gated on the target NOT parsing as a type: `tuple<a: integer>` is a
    // legitimate (if unconformable) type whose `name:` is a tuple element, not
    // a bound, and it keeps the engine's own target diagnostic.
    const bound = denotesTypeTarget(target)
      ? null
      : boundInConformanceHead(target);
    if (bound !== null) {
      this.error(
        [
          'type-annotation-error',
          `The head of a conformance cannot bound its variables: write \`is … where ${bound}: <bound>\` instead of \`${bound}: <bound>\` in the head`,
        ],
        kw.end,
        isTok.start
      );
      this.recoverAtStatementBoundary();
      return null;
    }

    this.advanceToOffset(isTok.start);
    return this.parseConformanceTail(
      kw.start,
      this.wrap({ str: target }, kw.end, isTok.start)
    );
  }

  /** The `is P₁ & P₂ [where …] [{ … }]` tail shared by the standalone and the
   * combined conformance forms. The cursor is at the `is` word.
   *
   * The trailing `where` clause makes the conformance conditional: the head
   * names the target's variables and the clause is their single binding site.
   * Unlike a definition head — whose clause
   * trails the annotations it quantifies, forcing the lexical pre-scan of
   * {@link scanWhereClause} — a conformance clause PRECEDES everything that
   * mentions its variables (the implementation block's member signatures), so
   * the names are seeded when it is consumed and no pre-scan is needed. The
   * clause rides the lowering as verbatim source text, which the engine
   * re-parses. */
  private parseConformanceTail(
    start: number,
    targetNode: MathJsonExpression
  ): MathJsonExpression | null {
    const isTok = this.advance(); // 'is'
    let end = isTok.end;

    // `P₁ & P₂ & …` — a list of protocol NAMES joined by `&`, not a type
    // intersection (protocol names are not types).
    const names: MathJsonExpression[] = ['List'];
    for (;;) {
      const tok = this.current;
      // A conformance tail does not cross a line: `type Foo = tuple<integer>
      // is` followed by `let x = 1` on the NEXT line must diagnose the missing
      // protocol name, not read `let` as one. (Recovery stops on the spot —
      // `recoverAtStatementBoundary` consumes nothing at a line start — so the
      // following statement still parses.)
      if (
        (tok.type !== 'SYMBOL' && tok.type !== 'VERBATIM_SYMBOL') ||
        tok.precededByLinebreak
      ) {
        this.error(['protocol-name-expected'], tok.start, tok.end);
        this.recoverAtStatementBoundary();
        return null;
      }
      this.advance();
      this.harvest(tok);
      const name =
        tok.type === 'VERBATIM_SYMBOL' ? (tok.value ?? '') : tok.text;
      if (
        tok.type === 'SYMBOL' &&
        (HARD_RESERVED_WORDS.has(name) || CONTEXTUAL_STATEMENT_WORDS.has(name))
      ) {
        // `let`/`type`/`alias` are contextual, not reserved (`let type = 5`
        // parses), but a statement head is never what a conformance tail
        // meant — a missing name reads as one otherwise.
        if (CONTEXTUAL_STATEMENT_WORDS.has(name))
          this.error(['protocol-name-expected'], tok.start, tok.end);
        else this.error(['reserved-word', name], tok.start, tok.end);
        this.recoverAtStatementBoundary();
        return null;
      }
      names.push(this.wrap({ sym: name }, tok.start, tok.end));
      end = tok.end;
      if (this.check('OPERATOR') && this.current.text === '&') {
        this.advance();
        continue;
      }
      break;
    }

    const parts: MathJsonExpression[] = [
      'DeclareConformance',
      targetNode,
      this.wrap(names, isTok.end, end),
    ];

    // The trailing `where` clause, on the SAME line as the protocol list.
    let clause: ConformanceClause | undefined;
    let unseedClause: () => void = () => {};
    if (
      this.current.type === 'SYMBOL' &&
      this.current.text === 'where' &&
      !this.current.precededByLinebreak
    ) {
      const clauseStart = this.current.start;
      // The clause's own names are in scope for its BOUNDS (the
      // order-independence rule W2 — a non-ground bound is then rejected by the
      // type grammar with a message that names the variable) and, below, for the
      // implementation block's member signatures.
      const clauseNames = this.scanWhereClauseNames(
        clauseStart + 'where'.length
      );
      const seeded = clauseNames.filter((n) => !this.knownTypeNames.has(n));
      const outerTypeParamNames = this.typeParamNames;
      for (const n of clauseNames) this.knownTypeNames.add(n);
      this.typeParamNames = new Set(clauseNames);
      unseedClause = (): void => {
        for (const n of seeded) this.knownTypeNames.delete(n);
        this.typeParamNames = outerTypeParamNames;
      };
      const consumed = this.consumeWhereClause(clauseStart);
      if (consumed === null) {
        unseedClause();
        this.recoverAtStatementBoundary();
        return null;
      }
      clause = {
        text: consumed.text,
        start: clauseStart,
        end: consumed.end,
        names: new Set(clauseNames),
      };
      end = consumed.end;
      parts.push(this.wrap({ str: clause.text }, clause.start, clause.end));
    } else {
      // No clause, and a head that names a generic type, bare (`Bag`, also
      // in the combined form) or applied to names (`Bag<T>`): the engine
      // reads the names as the declared parameters of `Bag`, and every
      // `Bag<…>` conforms. The members may then name the parameters
      // (`self: Bag<T>`), with the signatures they have under a clause with
      // no requirement. When the head names the declared parameters (of a
      // `type` statement of this program, or else of the host), they shadow
      // a type of the same name, as in the engine, and the clause keeps
      // their bounds (`where T: number` for `type box<T: number>`).
      // Otherwise only names that are not a type are read as parameters, so
      // that `box<Foo>`, with an imported `Foo`, stays a head with no
      // variable. The clause is not lowered: the engine builds it from the
      // declaration, and refuses a head whose names are not the declared
      // ones, with a message that names the `where` spelling.
      const head = /^\s*([^\s<>]+)\s*(?:<([^<>]*)>)?\s*$/.exec(
        stringValue(targetNode) ?? ''
      );
      const typeName = head?.[1];
      const decls =
        typeName === undefined
          ? undefined
          : this.declaredTypeParams.has(typeName)
            ? this.declaredTypeParams.get(typeName)
            : this.hostTypeParams?.(typeName);
      const declared = decls !== undefined && decls.length > 0 ? decls : [];
      const headNames =
        head?.[2] !== undefined
          ? head[2].split(',').map((s) => s.trim())
          : declared.map((d) => d.name);
      const sameNames =
        declared.length > 0 &&
        declared.map((d) => d.name).join(',') === headNames.join(',');
      const seeds =
        headNames.length > 0 &&
        headNames.every((n) => PLAIN_IDENTIFIER.test(n)) &&
        (sameNames ||
          (!this.importsAll && headNames.every((n) => !this.namesAType(n))));
      if (seeds) {
        const added = headNames.filter((n) => !this.knownTypeNames.has(n));
        const outerTypeParamNames = this.typeParamNames;
        for (const n of headNames) this.knownTypeNames.add(n);
        this.typeParamNames = new Set(headNames);
        unseedClause = (): void => {
          for (const n of added) this.knownTypeNames.delete(n);
          this.typeParamNames = outerTypeParamNames;
        };
        const params = sameNames
          ? declared.map((d) =>
              d.bound !== null ? `${d.name}: ${d.bound}` : d.name
            )
          : headNames;
        clause = {
          text: `where ${params.join(', ')}`,
          start: this.localStart(targetNode) ?? start,
          end: this.localEnd(targetNode) ?? end,
          names: new Set(headNames),
        };
      }
    }

    try {
      // The optional implementation block, on the SAME line (a `{` on the next
      // line is an ordinary statement, not this statement's block).
      if (this.check('OPEN_BRACE') && !this.current.precededByLinebreak) {
        const impl = this.parseImplementationBlock(clause);
        if (impl === null) return null;
        parts.push(impl.node);
        end = impl.end;
      }
    } finally {
      unseedClause();
    }

    return this.wrap(parts, start, end);
  }

  /**
   * The implementation block of a conformance:
   * `{ (function|get|set) NAME(params) [effects] [-> T] { body } … }`.
   *
   * Members are parsed syntactically only; the engine checks them against the
   * protocol's requirements. Property handlers use the internal keys
   * `__get__<name>` and `__set__<name>`.
   */
  private parseImplementationBlock(clause?: ConformanceClause): {
    node: MathJsonExpression;
    end: number;
  } | null {
    const open = this.advance(); // '{'
    this.brackets.push(open);
    const entries: MathJsonExpression[] = ['Dictionary'];
    // In an implementation, `Self` and the conforming type's own name are
    // synonyms, so the annotations may spell either.
    const unseedSelf = this.seedSelfTypeName();
    try {
      for (;;) {
        while (this.match('SEMICOLON')) {
          /* empty member */
        }
        if (this.check('CLOSE_BRACE') || this.check('EOF')) break;
        const startPos = this.pos;
        const member = this.parseImplementationMember(clause);
        if (member === null) {
          this.recoverInBracket();
          break;
        }
        entries.push(member);
        if (this.pos === startPos) this.advance();
      }
    } finally {
      unseedSelf();
    }
    this.brackets.pop();

    let end: number;
    if (this.check('CLOSE_BRACE')) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', '}'], open.start, open.end);
      end = this.current.start;
      if (this.atStrayCloser()) this.advance();
    }

    return { node: this.wrap(entries, open.start, end), end };
  }

  /** One `function`/`get`/`set` member of an implementation block, lowered to
   * a `KeyValuePair` of the (possibly mangled) member name and a function
   * literal.
   *
   * Under a CONDITIONAL conformance the member's annotations may mention the
   * head's variables (`self: list<T>`). Those parameters take the ERASED
   * lowering of §3.1 — a bare symbol, with the FULL signature (clause included)
   * riding as the body's ascription — exactly as a `function f(x: T) … where T`
   * definition does: the parameter annotation alone would name a variable no
   * clause declares once the literal is boxed. A member that mentions no clause
   * variable keeps the ordinary ascription, so an unquantified one is never
   * given a clause it would leave unused. */
  private parseImplementationMember(
    clause?: ConformanceClause
  ): MathJsonExpression | null {
    const kw = this.current;
    if (
      kw.type !== 'SYMBOL' ||
      (kw.text !== 'function' && kw.text !== 'get' && kw.text !== 'set')
    ) {
      this.error(['protocol-member-signature-expected', ''], kw.start, kw.end);
      return null;
    }
    this.advance();

    const nameTok = this.current;
    if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
      this.error(['symbol-expected'], nameTok.start, nameTok.end);
      return null;
    }
    this.advance();
    this.harvest(nameTok);
    const member =
      nameTok.type === 'VERBATIM_SYMBOL' ? (nameTok.value ?? '') : nameTok.text;
    // The `__get__` / `__set__` prefixes are RESERVED by the property-handler
    // mangling below: a `function` member spelled that way would be
    // indistinguishable from a `get`/`set` member (and would print back as
    // one). `get __get__x` is fine — it mangles to `__get____get__x`.
    if (
      kw.text === 'function' &&
      (member.startsWith('__get__') || member.startsWith('__set__'))
    ) {
      this.error(['reserved-word', member], nameTok.start, nameTok.end);
      return null;
    }
    const key = kw.text === 'function' ? member : `__${kw.text}__${member}`;

    if (!this.check('OPEN_PAREN')) {
      this.error(
        ['opening-bracket-expected', '('],
        this.current.start,
        this.current.end
      );
      return null;
    }
    // Which parameters mention a clause variable (parallel to `params`).
    const quantified: boolean[] = [];
    const params = this.parseParameterList(
      clause !== undefined ? quantified : undefined
    );
    // A protocol member is a REQUIREMENT, not an operator: neither a `bind`
    // or `hold` marker nor an algebraic attribute has any meaning on it. They
    // are diagnosed and dropped (the markers are consumed here so they cannot
    // leak into an enclosing definition's attributes).
    const memberMarkers = this.takeParamMarkers();
    for (const kind of ['bind', 'hold'] as const) {
      const marked = memberMarkers[kind];
      if (marked.length > 0)
        this.error(
          ['unexpected-definition-attribute', kind],
          marked[0].tok.start,
          marked[0].tok.end
        );
    }
    const rawSpec = this.parseEffectSpecifier();
    if (rawSpec !== null && rawSpec.algebraic.length > 0)
      this.error(
        ['unexpected-definition-attribute', rawSpec.algebraic[0]],
        rawSpec.start,
        rawSpec.end
      );
    const spec = this.effectHalf(rawSpec);
    let returnType: MathJsonExpression | null = null;
    if (this.check('OPERATOR') && this.current.text === '->') {
      this.advance();
      // A member's body block is required right after the return type, which
      // is what disambiguates a bare `record`/`object` return type from a
      // field list (see {@link parseHeldType}).
      returnType = this.parseHeldType({ blockFollows: true });
    }
    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    // An implementation body is a `break`/`continue` BOUNDARY, like any
    // function body.
    const body = this.inLoopContext(0, () => this.parseBlock());
    const end = this.localEnd(body) ?? this.previousEnd();

    const quantifies = clause !== undefined && quantified.some((q) => q);
    const ascription = this.definitionAscription(
      params,
      spec,
      returnType,
      [],
      quantifies ? [clause!.start, clause!.end] : undefined,
      quantifies ? clause!.text : undefined
    );
    const loweredParams =
      quantifies && ascription !== null
        ? params.map((p, i) =>
            quantified[i] === true ? eraseParameterAnnotation(p) : p
          )
        : params;
    const ascribedBody =
      ascription !== null
        ? this.wrap(
            ['Typed', body, ascription] as MathJsonExpression[],
            this.localStart(body) ?? kw.start,
            end
          )
        : body;

    return this.kvPair(
      key,
      this.wrap(
        functionLiteralNode(ascribedBody, loweredParams),
        nameTok.start,
        end
      ),
      kw.start,
      end
    );
  }

  /**
   * The `(params) ‹effects› -> result` signature of a protocol `function`
   * member, including first-parameter `Self` inference.
   *
   * `function compare(self, other: Self)` is accepted, but the type grammar
   * rejects a
   * parameter list that mixes named and unnamed parameters, so the sugar is a
   * parser-side source rewrite rather than a grammar change: `: Self` is
   * injected after an unannotated first parameter, and the captured signature
   * text is normalized to `(self: Self, other: Self) -> …`, which is
   * what the registry stores and what the serializer prints back.
   *
   * A first parameter annotated with anything else is left exactly as written:
   * the engine's `protocol-self-required` check is the authority on it.
   */
  private parseProtocolSignature(): {
    node: MathJsonExpression;
    end: number;
  } | null {
    const start = this.current.start; // At the `(` of the parameter list.
    const inject = this.unannotatedFirstParameterEnd(start);
    if (inject !== null) {
      const tail = this.source.slice(start);
      const at = inject - start;
      const annotation = ': Self';
      const rewritten = `${tail.slice(0, at)}${annotation}${tail.slice(at)}`;
      try {
        const { end } = parseTypePrefix(rewritten, this.typeResolver);
        // The injection sits BEFORE the end of the signature, so the offset in
        // the real source is the rewritten end less the injected text.
        const sourceEnd = start + end - annotation.length;
        this.advanceToOffset(sourceEnd);
        return {
          node: this.wrap(
            { str: rewritten.slice(0, end).trim() },
            start,
            sourceEnd
          ),
          end: sourceEnd,
        };
      } catch {
        // Not a signature even with the annotation: fall through, so the
        // diagnostic lands on the source the author actually wrote.
      }
    }
    return this.parseTypeBody(start);
  }

  /**
   * The source offset just past the first parameter of the list starting at
   * `start`, when that parameter is a bare NAME with no `: type` annotation —
   * the injection point for {@link parseProtocolSignature}. `null` when the
   * list is empty, the first parameter is annotated, or the text is not a
   * parameter list at all.
   */
  private unannotatedFirstParameterEnd(start: number): number | null {
    const src = this.source;
    if (src[start] !== '(') return null;
    let i = start + 1;
    while (i < src.length && /\s/.test(src[i]!)) i += 1;
    if (!/[\p{L}_]/u.test(src[i] ?? '')) return null;
    const nameStart = i;
    while (i < src.length && /[\p{L}\p{N}_]/u.test(src[i]!)) i += 1;
    const nameEnd = i;
    while (i < src.length && /\s/.test(src[i]!)) i += 1;
    // A `:` means the author annotated it; anything other than a parameter
    // separator or the closing paren means this is not a plain name.
    const next = src[i];
    if (next !== ',' && next !== ')') return null;
    return nameStart === nameEnd ? null : nameEnd;
  }

  /** Seed `Self` as a known type name for the duration of a protocol or
   * implementation block; the returned thunk restores the set. `Self` is a
   * textual substitution token: it is never declared, never reaches the
   * engine's type registry, and a user type of the same name survives. */
  private seedSelfTypeName(): () => void {
    if (this.knownTypeNames.has('Self')) return () => {};
    this.knownTypeNames.add('Self');
    return () => this.knownTypeNames.delete('Self');
  }

  //
  // ─── Sum-type declaration sugar ──────────────────────────────────────────
  //
  // One statement declares the nominal variants and the transparent union that
  // names them:
  //
  //   type node = lit(num: number) | plus(op1: node, op2: node)
  //     → ["DeclareSumType", "node",
  //          ["Tuple", {str:"lit"},  {str:"tuple<num: number>"}],
  //          ["Tuple", {str:"plus"}, {str:"tuple<op1: node, op2: node>"}]]
  //
  //   type tree<T> = leaf | node(value: T, children: list<tree<T>>)
  //     → ["DeclareSumType", "tree",
  //          ["Dictionary", ["KeyValuePair", typeParams, {str:"T"}]],
  //          ["Tuple", {str:"leaf"}, {str:"nothing"}],
  //          ["Tuple", {str:"node"}, {str:"tuple<value: T, children: list<tree<T>>>"}]]
  //
  // One node per statement is a parser invariant: `parseProgram` wraps a
  // multi-statement program in a `Block` that `executeEpsil` unwraps, and a
  // nested `Block` here would push a scope, making every inner declaration
  // fail the top-level rule (`type-declaration-not-top-level`). So the N+1
  // desugaring happens engine-side (`declareSumType`), not here; the attributes
  // dictionary rides at operand 1 (ahead of the variadic variant list) and is
  // told apart from a variant by its head.
  //
  // The variant payload is lowered to type text here: no payload → `"nothing"`
  // (a nullary constructor), one positional payload →
  // that type verbatim (`jbool(boolean)` → `"boolean"`), anything else →
  // `tuple<…>` over the payload list verbatim, so a named element stays named.
  //

  /**
   * The sum-sugar reader for a `type NAME = …` body starting at `from`.
   *
   * Returns `undefined` when the body is not the sugar — the caller then takes
   * the ordinary `parseTypeBody` path, so every `type` statement that works
   * today keeps its meaning. Returns `null` after diagnosing a body that IS
   * the sugar but is malformed, and the parsed variants otherwise.
   *
   * **Read from the RAW SOURCE**, like {@link parseTypeParamClause} and
   * {@link scanWhereClause}, for two reasons: the Epsil lexer maximal-munches
   * a run of angle characters (`list<tree<T>>`), and call-form is not type
   * syntax, so neither the token stream nor the type subparser can see this
   * shape. The cursor is re-synced ONCE at the end with `advanceToOffset`.
   */
  private parseSumTypeArms(
    from: number,
    sumName: string
  ):
    | { variants: { name: string; payload: string }[]; end: number }
    | null
    | undefined {
    const scanned = this.scanSumTypeArms(from);
    if (scanned === null) return undefined;
    const { arms, end } = scanned;

    // A1 — the trigger. Either an arm is CALL-FORM (never valid type syntax,
    // so the reading is unambiguous), or every arm is a bare identifier, there
    // are at least two of them (a union), and none currently names a type
    // (that spelling is an `Unknown type` error today, so the reading is
    // purely additive). A body mixing known and unknown bare names — or a
    // union over KNOWN types, which stays the opaque nominal-with-union-body —
    // is left alone. A single bare arm is not a union at all, so
    // `type X = typo` keeps its `Unknown type` error rather than quietly
    // declaring a variant.
    //
    // A name this sum ALREADY declared as a variant does not count as "names a
    // type": re-running the statement must read as the sugar a second time.
    const anyCall = arms.some((a) => a.payload !== null);
    const isOwnVariant = (n: string): boolean =>
      this.sumVariants[n] === sumName;
    if (
      !anyCall &&
      !(
        arms.length >= 2 &&
        arms.every((a) => !this.namesAType(a.name) || isOwnVariant(a.name))
      )
    )
      return undefined;

    // From here the statement IS the sugar: every exit reports.
    const variants: { name: string; payload: string }[] = [];
    for (const arm of arms) {
      if (arm.payload === null) {
        variants.push({ name: arm.name, payload: 'nothing' });
        continue;
      }
      const payload = this.parseSumVariantPayload(
        arm.payload[0],
        arm.payload[1]
      );
      if (payload === null) {
        this.advanceToOffset(end);
        return null;
      }
      variants.push({ name: arm.name, payload });
    }
    this.advanceToOffset(end);
    return { variants, end };
  }

  /** Does `name` already name a type? Both halves matter: the type grammar's
   * own primitives (`integer`, `list`, `nothing`) never reach the resolver, and
   * declared names do. Asking the type parser is what makes the two one
   * question. */
  private namesAType(name: string): boolean {
    // A name that `import all` may bring is not known to name a type: it is
    // deferred to the engine in an annotation only, and `type C = Red | Blue`
    // stays a sum type.
    this.askingNamesAType = true;
    try {
      return parseTypePrefix(name, this.typeResolver).end === name.length;
    } catch {
      return false;
    } finally {
      this.askingNamesAType = false;
    }
  }

  /**
   * Lexical scan of a `type NAME = …` body as a `|`-separated list of arms,
   * each `identifier` or `identifier( … )`. Returns `null` for anything else —
   * which is the fall-through to the ordinary type body.
   *
   * The union may span lines (`| plus(…)` on its own line is the natural
   * spelling), so a line break cannot END it. What ends it is a `|` that does
   * not follow, at a point that is a statement boundary: end of source, a `;`,
   * or a line break. An arm followed on the SAME line by anything else
   * (`type X = a | list<b>` — `list` then `<`) is not a clean union and is
   * rejected here, leaving the body to the type subparser.
   */
  private scanSumTypeArms(from: number): {
    arms: { name: string; payload: [number, number] | null }[];
    end: number;
  } | null {
    const src = this.source;
    let pos = from;
    const arms: { name: string; payload: [number, number] | null }[] = [];
    let end = from;

    /** Whitespace and comments; reports whether a line break was crossed. */
    const skipTrivia = (): boolean => {
      let sawBreak = false;
      for (;;) {
        if (pos < src.length && /\s/.test(src[pos])) {
          if (/[\n\r\u2028\u2029]/.test(src[pos])) sawBreak = true;
          pos += 1;
          continue;
        }
        const past = skipComment(src, pos);
        if (past === pos) return sawBreak;
        if (/[\n\r\u2028\u2029]/.test(src.slice(pos, past))) sawBreak = true;
        pos = past;
      }
    };

    for (;;) {
      skipTrivia();
      const m = TYPE_IDENTIFIER.exec(src.slice(pos));
      if (m === null) return null;
      pos += m[0].length;
      let payload: [number, number] | null = null;
      // ADJACENT `(`, like every other call clause in the grammar — and
      // load-bearing here: skipping trivia to look for one would swallow the
      // line break that ends the union (`| yellow` followed by a `function`
      // statement on the next line).
      if (src[pos] === '(') {
        const close = this.scanBalancedParen(pos);
        if (close === null) return null;
        payload = [pos + 1, close];
        pos = close + 1;
      }
      arms.push({ name: m[0], payload });
      end = pos;

      const sawBreak = skipTrivia();
      // `|>` (pipe) and `||` are other operators, not a union bar.
      if (src[pos] === '|' && src[pos + 1] !== '|' && src[pos + 1] !== '>') {
        pos += 1;
        continue;
      }
      if (pos >= src.length || src[pos] === ';' || sawBreak) break;
      return null;
    }
    return { arms, end };
  }

  /** The offset of the `)` matching the `(` at `pos`, or `null` when it is
   * unbalanced. Brackets nest; strings and comments are skipped whole. Angle
   * brackets are NOT tracked — a `<`/`>` never hides a paren. */
  private scanBalancedParen(pos: number): number | null {
    const src = this.source;
    let depth = 0;
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '"' || ch === "'" || ch === '`') {
        pos = skipStringLiteral(src, pos);
        continue;
      }
      if (ch === '/') {
        const past = skipComment(src, pos);
        if (past !== pos) {
          pos = past;
          continue;
        }
      }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth === 0) return ch === ')' ? pos : null;
        if (depth < 0) return null;
      }
      pos += 1;
    }
    return null;
  }

  /**
   * The payload of one call-form arm — the source between its parentheses —
   * lowered to the A2 type TEXT. Each element is `name: type` or a bare type;
   * an element's extent comes from the type subparser (with the sum's name and
   * its type parameters already seeded, so `node` / `tree<T>` parse bare),
   * which is also what validates it. Returns `null` after diagnosing.
   */
  private parseSumVariantPayload(from: number, to: number): string | null {
    const src = this.source;
    let pos = from;
    const skipSpace = (): void => {
      for (;;) {
        if (pos < to && /\s/.test(src[pos])) {
          pos += 1;
          continue;
        }
        const past = skipComment(src, pos);
        if (past === pos || past > to) return;
        pos = past;
      }
    };

    const elements: string[] = [];
    let named = false;
    skipSpace();
    if (pos >= to) return 'nothing'; // `red()` — a nullary constructor

    for (;;) {
      skipSpace();
      const elementStart = pos;
      // `name: type` — contextual, so a positional element whose type happens
      // to be an identifier (`pair(integer, string)`) is not mistaken for one.
      const label = labelEnd(src.slice(pos, to));
      if (label !== undefined) {
        named = true;
        pos += label;
      }
      skipSpace();
      try {
        // Extent AND validation. `allowWhere` stays false: a payload element
        // is a ground type, and a clause's `,`-list would swallow the next
        // element.
        const { end } = parseTypePrefix(src.slice(pos, to), this.typeResolver);
        pos += end;
      } catch (e) {
        const err = e as { position?: number; rawMessage?: string };
        const rel = typeof err.position === 'number' ? err.position : 0;
        const message =
          err.rawMessage ?? (e instanceof Error ? e.message : String(e));
        this.error(
          ['type-annotation-error', message],
          pos + rel,
          Math.min(pos + rel + 1, src.length)
        );
        return null;
      }
      elements.push(src.slice(elementStart, pos).trim());

      skipSpace();
      if (pos >= to) break;
      if (src[pos] === ',') {
        pos += 1;
        skipSpace();
        // A trailing comma closes the list.
        if (pos >= to) break;
        continue;
      }
      this.error(
        [
          'type-annotation-error',
          `Expected \`,\` or \`)\` in the payload of a sum-type variant`,
        ],
        pos,
        Math.min(pos + 1, src.length)
      );
      return null;
    }

    if (elements.length === 0) return 'nothing';
    // A2: one POSITIONAL element is the type itself (`jbool(boolean)` →
    // `boolean`); anything else — named, or two or more — is a tuple.
    if (elements.length === 1 && !named) return elements[0];
    return `tuple<${elements.join(', ')}>`;
  }

  /** Assemble the `DeclareSumType` node. The clause TEXT rides the attributes
   * dictionary exactly as it does for `DeclareType`. */
  private buildSumTypeStatement(
    start: number,
    name: string,
    nameTok: Token,
    clauseText: string | undefined,
    sum: { variants: { name: string; payload: string }[]; end: number }
  ): MathJsonExpression {
    const end = sum.end;
    // The variants are ordinary global type names once declared, so a later
    // annotation in this same program may name one (`function f(l: lit) …`).
    // Recording them as THIS sum's variants is also what keeps a second
    // declaration of the same sum reading as the sugar (see `sumVariants`).
    for (const v of sum.variants) {
      this.knownTypeNames.add(v.name);
      this.sumVariants[v.name] = name;
    }
    const parts: MathJsonExpression[] = [
      'DeclareSumType',
      this.wrap({ sym: name }, nameTok.start, nameTok.end),
    ];
    if (clauseText !== undefined)
      parts.push(
        this.wrap(
          [
            'Dictionary',
            this.kvPair(
              'typeParams',
              this.wrap({ str: clauseText }, start, end),
              start,
              end
            ),
          ],
          start,
          end
        )
      );
    for (const v of sum.variants)
      parts.push(
        this.wrap(
          [
            'Tuple',
            this.wrap({ str: v.name }, start, end),
            this.wrap({ str: v.payload }, start, end),
          ],
          start,
          end
        )
      );
    return this.wrap(parts, start, end);
  }

  //
  // ─── Control flow: if / while / for ───────────────────────────────────────
  //

  /** `if cond { … }` with optional `else { … }` / `else if …` chain →
   * `["If", cond, thenBlock, elseBlock?]`. Branches are `["Block", …]`; an
   * `else if` chains into a nested `If`. */
  private parseIf(): MathJsonExpression | null {
    const kw = this.advance(); // 'if'
    // `if let pattern = subject { … }` — the refutable-binding form. Reached
    // for an `else if let …` too, since the `else if` chain below re-enters
    // `parseIf`.
    if (this.check('SYMBOL') && this.current.text === 'let')
      return this.parseIfLet(kw);
    const cond = this.parseExpression(0);
    if (cond === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    if (!this.check('OPEN_BRACE')) {
      // `if cond else …` — no `{` and a dangling `else`: this is a
      // conditional-expression TAIL (`value if cond else other`) whose `if`
      // landed at the start of a line. An `if` that starts a line always
      // begins a new if-statement (a linebreak is a statement separator), so
      // the value it was meant to follow was cut off. Diagnose the actual
      // mistake instead of the misleading "opening bracket expected".
      if (this.check('SYMBOL') && this.current.text === 'else') {
        this.error(['conditional-if-line-start'], kw.start, kw.end);
        return null;
      }
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    const thenBlock = this.parseBlock();
    let end = this.localEnd(thenBlock) ?? this.previousEnd();
    const parts: MathJsonExpression[] = ['If', cond, thenBlock];

    // `elif`, the `else if` of Python: the fixit spells it, and it is read
    // as `else if`.
    if (this.check('SYMBOL') && this.current.text === 'elif') {
      const elif = this.current;
      this.reportOtherLanguage('elif', elif.start, elif.end, [
        [this.baseOffset + elif.start, this.baseOffset + elif.end, 'else if'],
      ]);
      const nested = this.parseIf(); // consumes `elif` as its `if`
      if (nested !== null) {
        parts.push(nested);
        end = this.localEnd(nested) ?? end;
      }
      return this.wrap(parts, kw.start, end);
    }
    // A dangling `else` binds to this `if`, even across a linebreak.
    if (this.check('SYMBOL') && this.current.text === 'else') {
      this.advance(); // 'else'
      const next = this.current;
      if (next.type === 'SYMBOL' && next.text === 'if') {
        const nested = this.parseIf();
        if (nested !== null) {
          parts.push(nested);
          end = this.localEnd(nested) ?? end;
        }
      } else if (this.check('OPEN_BRACE')) {
        const elseBlock = this.parseBlock();
        parts.push(elseBlock);
        end = this.localEnd(elseBlock) ?? end;
      } else {
        this.error(
          ['opening-bracket-expected', '{'],
          this.current.start,
          this.current.end
        );
      }
    }

    return this.wrap(parts, kw.start, end);
  }

  /**
   * The head `if let` and `while let` share, read after the keyword:
   * `let pattern = subject`, up to the `{` of the block (whose presence is
   * checked here, not consumed). Returns the pattern, the implicit
   * `MatchesType` guards its typed bindings collected, the subject, and the
   * pattern's source span — or `null` once an error is reported. `kw` is the
   * `if` or `while` token; it selects the diagnostic for a missing `=`.
   */
  private parseLetPatternHead(kw: Token): {
    pattern: MathJsonExpression;
    implicitGuards: MathJsonExpression[];
    subject: MathJsonExpression;
    patternStart: number;
    patternEnd: number;
  } | null {
    this.advance(); // 'let'
    // The pattern guard collector is one shared field, and a pin inside the
    // pattern parses an ordinary expression that may itself be a `match`, an
    // `if let` or a `while let`, each of which installs its own collector.
    // Save the enclosing collector and restore it once this pattern's guards
    // are captured, so a nested construct cannot orphan the guards collected
    // so far (`parseMatchCase` does the same).
    const outerGuards = this.patternGuards;
    this.patternGuards = [];
    const patternStart = this.current.start;
    // The pattern ends at the bare `=` (see `assignStops`); the subject after
    // it is ordinary expression position, where `=` compares.
    this.assignStops.push(this.brackets.length);
    let pattern: MathJsonExpression | null;
    let implicitGuards: MathJsonExpression[] = [];
    try {
      pattern = this.parseCasePattern();
      implicitGuards = this.patternGuards;
    } finally {
      this.assignStops.pop();
      this.patternGuards = outerGuards;
    }
    if (pattern === null) {
      this.diagnoseMissingPattern();
      return null;
    }
    this.checkRangePatterns(pattern);
    const patternEnd = this.outerEnd(pattern) ?? this.previousEnd();

    const eq = this.current;
    if (eq.type !== 'OPERATOR' || eq.text !== '=') {
      this.error(
        [
          kw.text === 'while'
            ? 'while-let-equal-expected'
            : 'if-let-equal-expected',
        ],
        eq.start,
        eq.end
      );
      return null;
    }
    this.advance(); // '='

    const subject = this.parseExpression(0);
    if (subject === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    return { pattern, implicitGuards, subject, patternStart, patternEnd };
  }

  /**
   * `if let pattern = subject { … } [else { … } | else if …]` — a refutable
   * binding: the subject is matched against ONE `match` pattern, and the
   * `then` block runs with the pattern's bindings in scope when it matches.
   * It is surface sugar over `Match` (no head of its own):
   *
   *   if let p = s { a } else { b }   →   ["Match", s,
   *                                         ["MatchCase", p, ["Block", a]],
   *                                         ["MatchCase", "_", ["Block", b]]]
   *
   * The head is read by `parseLetPatternHead`, shared with `while let`. The
   * pattern grammar is exactly the `match` case grammar
   * (`parseCasePattern`: bindings, literals, destructuring, pins, typed
   * bindings, or-alternatives, range patterns), so `if let v: !error = f(x)
   * { … }` binds `v` only when the call did not fail, and `if let [x, ...rest]
   * = xs { … }` destructures a non-empty list. A typed binding's implicit
   * `MatchesType` guard lands in the case's guard slot, as in `match`. There
   * is no explicit `if` guard: nest an `if` in the block instead.
   *
   * The fallback arm is what the `else` provides — a `Block`, or the nested
   * `If`/`Match` of an `else if` chain. Without an `else` the arm's body is
   * the symbol `Missing`, so a refuted `if let` evaluates to the same
   * position-preserving absent datum a false `if` without an `else` does
   * (`library/control-structures.ts`, the `If` definition). The wildcard arm
   * also keeps the `Match` total: it can never produce a `match-no-case`
   * error. Since `parseIf` re-enters here for `else if let`, both mixed
   * chains (`if c { } else if let p = s { }` and the reverse) nest naturally.
   *
   * A pattern that cannot be refuted (`if let x = s`, a bare binding or `_`
   * with no type guard) makes the `else` dead: that is what a plain `let`
   * is for, so it is reported as a warning.
   */
  private parseIfLet(kw: Token): MathJsonExpression | null {
    const head = this.parseLetPatternHead(kw);
    if (head === null) return null;
    const { pattern, implicitGuards, subject, patternStart, patternEnd } = head;
    const thenBlock = this.parseBlock();
    let end = this.localEnd(thenBlock) ?? this.previousEnd();

    const guard = this.combineGuards(
      implicitGuards,
      null,
      patternStart,
      patternEnd
    );
    if (guard === null && isIrrefutablePattern(pattern))
      this.error(
        ['if-let-irrefutable', bindingName(pattern)],
        patternStart,
        patternEnd,
        'warning'
      );

    const matchOps: MathJsonExpression[] = ['MatchCase', pattern];
    if (guard !== null) matchOps.push(guard);
    matchOps.push(thenBlock);
    const matchArm = this.wrap(matchOps, patternStart, end);

    // The fallback arm: the `else` branch, or `Missing` when there is none.
    // A dangling `else` binds to this `if let`, even across a linebreak.
    let fallback: MathJsonExpression = 'Missing';
    let fallbackStart = patternStart;
    if (this.check('SYMBOL') && this.current.text === 'else') {
      const elseTok = this.advance(); // 'else'
      fallbackStart = elseTok.start;
      const next = this.current;
      if (next.type === 'SYMBOL' && next.text === 'if') {
        const nested = this.parseIf();
        if (nested !== null) {
          fallback = nested;
          end = this.localEnd(nested) ?? end;
        }
      } else if (this.check('OPEN_BRACE')) {
        const elseBlock = this.parseBlock();
        fallback = elseBlock;
        end = this.localEnd(elseBlock) ?? end;
      } else {
        this.error(
          ['opening-bracket-expected', '{'],
          this.current.start,
          this.current.end
        );
      }
    }
    // The wildcard has no source of its own, so — like the `Break` the
    // `while` lowering synthesizes — it carries no offsets.
    const fallbackArm = this.wrap(
      ['MatchCase', '_', fallback] as MathJsonExpression[],
      fallbackStart,
      end
    );

    return this.wrap(
      ['Match', subject, matchArm, fallbackArm] as MathJsonExpression[],
      kw.start,
      end
    );
  }

  /**
   * `break` / `continue` — statement-position loop control, lowering to the
   * engine's `["Break"]` / `["Continue"]`.
   *
   * The FUNCTION form is what the engine dispatches on: a bare `Break` SYMBOL
   * canonicalizes to an error (`canonicalStatement` in
   * `compute-engine/statement-position.ts`), precisely so this shape cannot be
   * confused with a variable reference.
   *
   * Only the value-less forms are surface syntax. `Break(v)` exists in the
   * engine and types the loop accordingly, but `break value` is a ruling
   * bundled with general `return` — see the language-extensions note.
   */
  private parseLoopControl(): MathJsonExpression | null {
    const kw = this.advance(); // 'break' | 'continue'
    const head = kw.text === 'break' ? 'Break' : 'Continue';
    if (this.loopDepth === 0)
      this.error(['control-outside-loop', kw.text], kw.start, kw.end);
    return this.wrap([head] as MathJsonExpression[], kw.start, kw.end);
  }

  /** Run `parse` with the `break`/`continue` context set to `depth`: one
   * deeper for a loop body, zero for a function/lambda body (the boundary
   * `break` may not cross). */
  private inLoopContext<T>(depth: number, parse: () => T): T {
    const saved = this.loopDepth;
    this.loopDepth = depth;
    try {
      return parse();
    } finally {
      this.loopDepth = saved;
    }
  }

  /** `while cond { … }` lowers to the engine's imperative `Loop`:
   * `Loop(Block(If(Not(cond), Break), body))` — an infinite loop that breaks
   * when the condition fails, then runs the body. No custom head, so it
   * canonicalizes/evaluates/compiles as engine primitives. `body` is
   * `["Block", …]`. */
  private parseWhile(): MathJsonExpression | null {
    const kw = this.advance(); // 'while'
    // `while let pattern = subject { … }` — the refutable-binding loop.
    if (this.check('SYMBOL') && this.current.text === 'let')
      return this.parseWhileLet(kw);
    const cond = this.parseExpression(0);
    if (cond === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    const body = this.inLoopContext(this.loopDepth + 1, () =>
      this.parseBlock()
    );
    const end = this.localEnd(body) ?? this.previousEnd();
    const loopBody = [
      'Block',
      ['If', ['Not', cond], ['Break']],
      body,
    ] as MathJsonExpression[];
    return this.wrap(['Loop', loopBody] as MathJsonExpression[], kw.start, end);
  }

  /**
   * `while let pattern = subject { … }` — the loop form of the refutable
   * binding: each turn matches the subject against ONE `match` pattern and
   * runs the body with the pattern's bindings in scope while it matches; the
   * first refutation ends the loop. Like `while`, it lowers to the engine's
   * imperative `Loop` with no head of its own:
   *
   *   while let p = s { a }   →   ["Loop", ["Match", s,
   *                                 ["MatchCase", p, ["Block", a]],
   *                                 ["MatchCase", "_", ["Break"]]]]
   *
   * The head is the `if let` head (`parseLetPatternHead`): the same pattern
   * grammar, the same implicit `MatchesType` guard for a typed binding, and
   * the subject read at the enclosing depth, before the body's loop
   * context opens (so a `break` in a pin inside the pattern belongs to an
   * OUTER loop, as a `while` condition's does). The wildcard arm's body is a
   * `Break`, which a `Match` arm returns like any value and the enclosing
   * `Loop` then acts on — as a `match` arm inside a `for` body can `break` —
   * so the loop needs no exit test of its own. A `break` or `continue` in the
   * body targets this loop.
   *
   * A pattern that cannot be refuted (a bare binding or `_` with no type
   * guard) makes the loop end only on a `break` in its body: that is
   * `while true { let x = s … }`, so it is reported as a warning.
   */
  private parseWhileLet(kw: Token): MathJsonExpression | null {
    const head = this.parseLetPatternHead(kw);
    if (head === null) return null;
    const { pattern, implicitGuards, subject, patternStart, patternEnd } = head;
    const body = this.inLoopContext(this.loopDepth + 1, () =>
      this.parseBlock()
    );
    const end = this.localEnd(body) ?? this.previousEnd();

    const guard = this.combineGuards(
      implicitGuards,
      null,
      patternStart,
      patternEnd
    );
    if (guard === null && isIrrefutablePattern(pattern))
      this.error(
        ['while-let-irrefutable', bindingName(pattern)],
        patternStart,
        patternEnd,
        'warning'
      );

    const matchOps: MathJsonExpression[] = ['MatchCase', pattern];
    if (guard !== null) matchOps.push(guard);
    matchOps.push(body);
    const matchArm = this.wrap(matchOps, patternStart, end);
    // The wildcard and its `Break` have no source of their own, so — like the
    // `Break` the `while` lowering synthesizes — they carry no offsets.
    const breakArm = this.wrap(
      ['MatchCase', '_', ['Break']] as MathJsonExpression[],
      patternStart,
      end
    );
    const match = this.wrap(
      ['Match', subject, matchArm, breakArm] as MathJsonExpression[],
      kw.start,
      end
    );
    return this.wrap(['Loop', match] as MathJsonExpression[], kw.start, end);
  }

  /** `for x in xs { … }` → `["Loop", body, ["Element", "x", "xs"]]` (engine
   * `Loop`; the iterator clause is `Element`). The loop variable and the `in`
   * keyword are consumed contextually here, so the `Element` *infix* operator
   * (also spelled `in`) never enters the collection's expression grammar.
   *
   * The loop variable may be a TUPLE DESTRUCTURING PATTERN — `for (p, q) in
   * pairs { … }` — using the same pattern grammar as `let (p, q) = v`
   * (`parseDeclarationPattern`), and lowering to the same raw `Tuple` in the
   * binding position of the `Element` clause. Each iteration binds the
   * pattern's leaves to the element's components; an element that is not a
   * tuple of the pattern's arity is the same shape-mismatch error value the
   * destructuring `let` produces.
   *
   * With `parallelTok`, the `parallel` keyword before the `for`, the loop is
   * `["ParallelLoop", body, ["Element", "x", "xs"]]`: the passes can run in
   * any order, and the static checks of `parallelLoopDiagnostics()`
   * (`parallel-checks.ts`) restrict what the body can do. */
  private parseFor(parallelTok?: Token): MathJsonExpression | null {
    const kw = parallelTok ?? this.current;
    this.advance(); // 'for'
    // `for (let i = 0; i < 3; i++) { … }`, the loop of C: reported, and the
    // body is parsed so that its own errors show.
    if (this.check('OPEN_PAREN') && this.parenHoldsSemicolon()) {
      const open = this.current;
      this.skipParenthesized();
      this.reportOtherLanguage('c-for', open.start, this.previousEnd());
      if (this.check('OPEN_BRACE'))
        return this.inLoopContext(this.loopDepth + 1, () => this.parseBlock());
      return this.wrap({ sym: 'Nothing' }, kw.start, this.previousEnd());
    }
    const binding = this.parseIterationBinding();
    if (binding === null) return null;
    const { node: varNode, start: varStart } = binding;

    const coll = this.parseExpression(0);
    if (coll === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    const body = this.inLoopContext(this.loopDepth + 1, () =>
      this.parseBlock()
    );
    const end = this.localEnd(body) ?? this.previousEnd();

    const elementNode = this.wrap(
      ['Element', varNode, coll] as MathJsonExpression[],
      varStart,
      this.outerEnd(coll) ?? this.previousEnd()
    );
    return this.wrap(
      [
        parallelTok === undefined ? 'Loop' : 'ParallelLoop',
        body,
        elementNode,
      ] as MathJsonExpression[],
      kw.start,
      end
    );
  }

  /**
   * The `binding in` head of an iteration clause: the loop variable of a
   * `for` statement, or one clause of a comprehension. The binding is a bare
   * (or verbatim) name, or a tuple destructuring pattern in parentheses, with
   * the same grammar as `let (p, q) = v`; the `in` that follows is consumed
   * here as a contextual keyword, so the `Element` infix operator (also
   * spelled `in`) never enters the collection's expression grammar. The
   * caller parses the collection.
   *
   * Returns the binding node and its start offset, or `null` after a
   * diagnostic.
   */
  private parseIterationBinding(): {
    node: MathJsonExpression;
    start: number;
  } | null {
    const varTok = this.current;
    let varNode: MathJsonExpression;
    if (varTok.type === 'OPEN_PAREN') {
      const pattern = this.parseDeclarationPattern(new Set());
      if (pattern === null) return null;
      varNode = pattern;
    } else {
      if (varTok.type !== 'SYMBOL' && varTok.type !== 'VERBATIM_SYMBOL') {
        this.error(['symbol-expected'], varTok.start, varTok.end);
        return null;
      }
      this.advance();
      this.harvest(varTok);
      const varName =
        varTok.type === 'VERBATIM_SYMBOL' ? (varTok.value ?? '') : varTok.text;
      // The loop variable is a binding: a literal word cannot name it
      // (`for oo in …`); the verbatim form still can.
      if (varTok.type === 'SYMBOL' && LITERAL_WORDS.has(varName))
        this.error(['reserved-word', varName], varTok.start, varTok.end);
      varNode = this.wrap({ sym: varName }, varTok.start, varTok.end);
    }

    // The contextual `in` keyword (a SYMBOL token, consumed directly — not as
    // the `Element` infix operator).
    // `for i 1..3`: a collection on the same line misses its `in`. The
    // fixit inserts it, and the collection is parsed.
    // A binding spelled `in` (`[x for in xs]`) is a missing binding, not a
    // missing `in`.
    if (
      !(this.check('SYMBOL') && this.current.text === 'in') &&
      !(varTok.type === 'SYMBOL' && varTok.text === 'in') &&
      this.startsElementOnSameLine()
    ) {
      const at = this.previousEnd();
      this.diagnostics.push({
        severity: 'error',
        message: ['literal-expected', 'in'],
        range: [
          this.baseOffset + this.current.start,
          this.baseOffset + this.current.end,
        ],
        fixits: [[this.baseOffset + at, this.baseOffset + at, ' in']],
      });
      return { node: varNode, start: varTok.start };
    }
    if (!(this.check('SYMBOL') && this.current.text === 'in')) {
      this.error(
        this.check('EOF')
          ? ['literal-expected', 'in']
          : ['unexpected-symbol', this.current.text],
        this.current.start,
        this.current.end
      );
      return null;
    }
    this.advance(); // 'in'
    return { node: varNode, start: varTok.start };
  }

  /**
   * The clauses of a comprehension, after the body of a list or brace
   * literal has been parsed and the current token is the `for` keyword:
   *
   *   `for` binding `in` collection [`if` guard] (`,` binding `in` collection [`if` guard])*
   *
   * Each clause lowers to an `Element` indexing set, `["Element", binding,
   * collection]`, or `["Element", binding, collection, guard]` when the clause
   * has a guard, the same three-operand form `Sum` and `Product` take. The
   * result is `["Comprehension", body, clause, …]`; the caller wraps it for
   * a dictionary. Later clauses see the names bound by earlier
   * ones, so a clause's collection may depend on an earlier binding
   * (`[(x, y) for x in 1..3, y in 1..x]`).
   *
   * The collection and the guard are parsed above the conditional
   * expression (`a if c else b`), so the `if` that starts a guard is never
   * read as a conditional tail of the collection. A conditional, a pipeline,
   * a `??` or a `->` in either position must be parenthesized.
   *
   * On a malformed clause a diagnostic is emitted and `null` is returned; the
   * caller then resynchronizes at the closing bracket.
   *
   * When the current token is the contextual keyword `parallel` (followed by
   * the `for`), the result is `["ParallelComprehension", body, clause, …]`:
   * the passes of the first clause can run in any order. Only the first
   * clause can be parallel, so a `parallel` at the start of a later clause
   * (`, parallel for y in ys` or `, parallel y in ys`) is the diagnostic
   * `parallel-clause-not-first`; the clause is then read without it.
   */
  private parseComprehensionClauses(
    body: MathJsonExpression
  ): MathJsonExpression | null {
    const parallel = this.current.text === 'parallel';
    const forTok = this.current;
    if (parallel) this.advance(); // 'parallel'
    this.advance(); // 'for'
    const clauses: MathJsonExpression[] = [];
    for (;;) {
      if (
        clauses.length > 0 &&
        this.check('SYMBOL') &&
        this.current.text === 'parallel' &&
        this.peek(1).type === 'SYMBOL' &&
        (this.peek(1).text === 'for' || this.peek(2).text === 'in')
      ) {
        const kw = this.advance(); // 'parallel'
        let end = kw.end;
        const after: Token = this.current;
        if (after.type === 'SYMBOL' && after.text === 'for')
          end = this.advance().end;
        this.error(['parallel-clause-not-first'], kw.start, end);
      }
      const binding = this.parseIterationBinding();
      if (binding === null) return null;
      const coll = this.parseExpression(CONDITIONAL_PRECEDENCE + 1);
      if (coll === null) {
        this.error(
          ['expression-expected'],
          this.current.start,
          this.current.end
        );
        return null;
      }
      let end = this.outerEnd(coll) ?? this.previousEnd();
      const clause: MathJsonExpression[] = ['Element', binding.node, coll];
      if (this.check('SYMBOL') && this.current.text === 'if') {
        this.advance(); // 'if'
        const guard = this.parseExpression(CONDITIONAL_PRECEDENCE + 1);
        if (guard === null) {
          this.error(
            ['expression-expected'],
            this.current.start,
            this.current.end
          );
          return null;
        }
        clause.push(guard);
        end = this.outerEnd(guard) ?? this.previousEnd();
      }
      clauses.push(this.wrap(clause, binding.start, end));
      if (!this.match('COMMA')) break;
    }
    return this.wrap(
      [
        parallel ? 'ParallelComprehension' : 'Comprehension',
        body,
        ...clauses,
      ] as MathJsonExpression[],
      this.outerStart(body) ?? forTok.start,
      this.previousEnd()
    );
  }

  //
  // ─── Match (structural pattern matching) ──────────────────────────────────
  //
  // `match subject { case… }` — a keyword-led, statement-block-style `{ }`
  // (same brace rule as `if`/`while`, NOT the collection grammar). Lowers to
  // the engine `Match` head:
  //
  //   ["Match", subject,
  //     ["MatchCase", pattern, body],
  //     ["MatchCase", pattern, guard, body]]
  //
  // Cases are separated like block statements (a linebreak or `;`). Each case
  // is `pattern [if guard] => body`. See the `parsePattern`/`patternize`
  // helpers below and `docs/LANGUAGE-MODEL.md`–3.
  //

  private parseMatch(): MathJsonExpression | null {
    const kw = this.advance(); // 'match'
    const subject = this.parseExpression(0);
    if (subject === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }

    const open = this.advance(); // '{'
    this.brackets.push(open);

    // A case, plus the metadata needed for the irrefutable-non-final check.
    type CaseInfo = {
      node: MathJsonExpression;
      irrefutable: boolean; // pattern binds/matches anything, and no guard
      name: string; // the binding name (for the fix-it message)
      start: number;
      end: number;
    };
    const cases: CaseInfo[] = [];

    for (;;) {
      if (this.check('CLOSE_BRACE') || this.check('EOF')) break;
      const startPos = this.pos;
      const info = this.parseMatchCase();
      if (info === null) {
        this.recoverInBracket();
        break;
      }
      cases.push(info);
      // Separator: `;`, a linebreak, or the closing brace/EOF (as in a block).
      if (this.check('SEMICOLON')) {
        this.advance();
      } else if (
        this.check('CLOSE_BRACE') ||
        this.check('EOF') ||
        this.current.precededByLinebreak
      ) {
        // A valid case boundary.
      } else if (this.check('COMMA')) {
        // A comma between cases is a common reflex (Rust match arms, object
        // literals). Diagnose it precisely — with a fix-it to `;` — and then
        // treat it as a separator so the remaining cases still parse.
        this.diagnostics.push({
          severity: 'error',
          message: ['match-case-separator'],
          range: [this.current.start, this.current.end],
          fixits: [[this.current.start, this.current.end, ';']],
        });
        this.advance();
      } else {
        this.error(
          ['unexpected-symbol', this.current.text],
          this.current.start,
          this.current.end
        );
        this.recoverInBracket();
        break;
      }
      if (this.pos === startPos) this.advance();
    }

    this.brackets.pop();

    let end: number;
    if (this.check('CLOSE_BRACE')) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', '}'], open.start, open.end);
      end = this.current.start;
      if (this.atStrayCloser()) this.advance();
    }

    // Irrefutable-case diagnostic: a non-final case whose pattern is a bare
    // binding or `_` (with no guard) makes every later case dead code.
    for (let i = 0; i < cases.length - 1; i++) {
      if (cases[i].irrefutable)
        this.error(
          ['match-irrefutable-case', cases[i].name],
          cases[i].start,
          cases[i].end
        );
    }

    return this.wrap(
      ['Match', subject, ...cases.map((c) => c.node)] as MathJsonExpression[],
      kw.start,
      end
    );
  }

  /** Parse a single `pattern [if guard] => body` case. Returns the
   * `["MatchCase", …]` node plus the irrefutability metadata used by the
   * non-final-irrefutable-case diagnostic, or `null` on an unrecoverable case. */
  private parseMatchCase(): {
    node: MathJsonExpression;
    irrefutable: boolean;
    name: string;
    start: number;
    end: number;
  } | null {
    const start = this.current.start;
    // The pattern guard collector is one shared field: a pin inside this case's
    // pattern parses an ordinary expression that may itself be a `match` or
    // an `if let`, each of which installs its own collector. Save the
    // enclosing collector (an outer case's, when this `match` is itself
    // nested in a pattern) and restore it once the head is parsed, so the
    // guards collected so far are never orphaned.
    const outerGuards = this.patternGuards;
    this.patternGuards = [];
    // Everything up to the case arrow — the pattern and the optional `if`
    // guard — is parsed with `=>` reserved for this case (see `mapstoStops`).
    // Popped before the BODY is parsed, where `=>` is an ordinary lambda
    // arrow again.
    this.mapstoStops.push(this.brackets.length);
    let head: {
      pattern: MathJsonExpression;
      implicitGuards: MathJsonExpression[];
      explicitGuard: MathJsonExpression | null;
    } | null;
    try {
      head = this.parseMatchCaseHead();
    } finally {
      this.mapstoStops.pop();
      this.patternGuards = outerGuards;
    }
    if (head === null) return null;
    const { pattern, implicitGuards, explicitGuard } = head;

    // The arrow `=>`, in any of its spellings.
    if (!this.atCaseArrow()) {
      this.error(
        ['match-case-arrow-expected'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    // The retired `|->` folds onto `=>` everywhere, so it reaches here too;
    // report it in this position as well rather than accepting it in silence.
    this.checkLegacyMapstoArrow();
    this.advance(); // '=>'

    this.matchBodyStops.push(this.brackets.length);
    let body: MathJsonExpression | null;
    try {
      body = this.parseExpression(0);
    } finally {
      this.matchBodyStops.pop();
    }
    if (body === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    const end = this.outerEnd(body) ?? this.previousEnd();

    // Conjoin the implicit pattern guards with the explicit guard (implicit
    // first), building a single guard operand.
    const guard = this.combineGuards(implicitGuards, explicitGuard, start, end);

    const ops: MathJsonExpression[] = ['MatchCase', pattern];
    if (guard !== null) ops.push(guard);
    ops.push(body);

    const irrefutable = guard === null && isIrrefutablePattern(pattern);
    return {
      node: this.wrap(ops, start, end),
      irrefutable,
      name: bindingName(pattern),
      start,
      end,
    };
  }

  /** The part of a `match` case BEFORE its `=>` arrow: the pattern, the
   * implicit pattern guards collected while patternizing it, and the optional
   * explicit `if` guard. Returns `null` on an unrecoverable case. Called with
   * the case's `mapstoStops` entry pushed, so no `=>` here is read as a lambda
   * arrow. */
  private parseMatchCaseHead(): {
    pattern: MathJsonExpression;
    implicitGuards: MathJsonExpression[];
    explicitGuard: MathJsonExpression | null;
  } | null {
    // `otherwise => body` — the keyword spelling of the wildcard pattern
    // `_`. Contextual, not reserved: it is recognized only when the bare
    // word IS the whole pattern (the next token is the case arrow or the
    // guard-introducing `if`), so `otherwise` remains an ordinary
    // identifier everywhere else — including inside structured patterns,
    // where the `_` spelling is the one that reads correctly. The node
    // produced is the same `_`, so the irrefutable-non-final-case
    // diagnostic and the engine's `Match` see no new pattern kind.
    let pattern: MathJsonExpression | null;
    if (
      this.check('SYMBOL') &&
      this.current.text === 'otherwise' &&
      (this.operatorText(this.peek()) === '=>' ||
        (this.peek().type === 'SYMBOL' && this.peek().text === 'if'))
    ) {
      const tok = this.advance(); // 'otherwise'
      pattern = this.wrap('_', tok.start, tok.end);
    } else {
      pattern = this.parseCasePattern();
      if (pattern !== null) this.checkRangePatterns(pattern);
    }
    if (pattern === null) {
      this.diagnoseMissingPattern();
      return null;
    }
    const implicitGuards = this.patternGuards;

    // Optional guard: `if <expr>`. A case-leading `if` never starts a pattern,
    // so an `if` here unambiguously introduces the guard.
    let explicitGuard: MathJsonExpression | null = null;
    if (this.check('SYMBOL') && this.current.text === 'if') {
      this.advance(); // 'if'
      explicitGuard = this.parseExpression(0);
      if (explicitGuard === null) {
        this.error(
          ['expression-expected'],
          this.current.start,
          this.current.end
        );
        return null;
      }
    }

    return { pattern, implicitGuards, explicitGuard };
  }

  /** Whether a `=>` at the current position belongs to an enclosing `match`
   * case rather than being a mapsto (lambda) arrow — true while a case's
   * pattern or guard is being parsed at the very bracket depth the case
   * started at. See `mapstoStops`. */
  private atMapstoStop(): boolean {
    return (
      this.mapstoStops.length > 0 &&
      this.mapstoStops[this.mapstoStops.length - 1] === this.brackets.length
    );
  }

  /** Whether a bare `=` at the current position ends an `if let` pattern
   * rather than continuing it — true while the pattern is being parsed at the
   * very bracket depth the `if let` started at. See `assignStops`. */
  private atAssignStop(): boolean {
    return (
      this.assignStops.length > 0 &&
      this.assignStops[this.assignStops.length - 1] === this.brackets.length
    );
  }

  /** Conjoin the implicit pattern guards with an optional explicit guard into a
   * single guard node (implicit first, per the design), or `null` when there
   * are none. */
  private combineGuards(
    implicitGuards: MathJsonExpression[],
    explicit: MathJsonExpression | null,
    start: number,
    end: number
  ): MathJsonExpression | null {
    const parts = [...implicitGuards];
    if (explicit !== null) parts.push(explicit);
    if (parts.length === 0) return null;
    if (parts.length === 1) return parts[0];
    return this.wrap(['And', ...parts] as MathJsonExpression[], start, end);
  }

  /**
   * Report a pattern position that produced no pattern. When the token there
   * is an `ERROR` token (an unknown glyph such as `⊕`), its own lexical
   * diagnostic is reported; otherwise the position gets `expression-expected`.
   * The lexical diagnostic must be reported HERE: the token's `diagnostics`
   * are harvested only when the token is consumed as part of a construct, and
   * the case that fails here is discarded whole, so a case written with an
   * unknown glyph used to vanish without any diagnostic.
   */
  private diagnoseMissingPattern(): void {
    const tok = this.current;
    if (tok.diagnostics && tok.diagnostics.length > 0) this.harvest(tok);
    else this.error(['expression-expected'], tok.start, tok.end);
  }

  /** Parse a case pattern, including top-level or-alternatives
   * (`p₁ | p₂ | …`). Bare `|` is unclaimed by the expression grammar, so it is
   * consumed here. Alternatives lower to `["Alternatives", …]`; each must be
   * binding-free. */
  private parseCasePattern(): MathJsonExpression | null {
    const first = this.parsePattern();
    if (first === null) return null;

    const alts: MathJsonExpression[] = [first];
    while (this.isAlternativeSeparator()) {
      this.consumeAlternativeSeparator();
      const alt = this.parsePattern();
      if (alt === null) {
        this.error(
          ['expression-expected'],
          this.current.start,
          this.current.end
        );
        break;
      }
      alts.push(alt);
    }

    if (alts.length === 1) return first;

    // Every alternative must be binding-free (v1 restriction).
    for (const alt of alts) {
      if (patternHasBinding(alt)) {
        const o = nodeOffsets(alt);
        this.error(
          ['match-alternative-binding'],
          o ? o[0] - this.baseOffset : this.current.start,
          o ? o[1] - this.baseOffset : this.current.end
        );
      }
    }

    const start = this.outerStart(first) ?? this.current.start;
    const end = this.outerEnd(alts[alts.length - 1]) ?? this.previousEnd();
    return this.wrap(
      ['Alternatives', ...alts] as MathJsonExpression[],
      start,
      end
    );
  }

  /** Whether the current token is a bare `|` (an or-alternative separator),
   * including a maximal-munched pipe such as the `|-` of `1 |-2` (only the
   * leading `|` is the separator). The real pipe operators (`||`, `|>`,
   * `||>`) are NOT separators — they parse as infix operators, and neither is
   * the retired mapsto spelling `|->`, which still parses as the arrow so it
   * can be diagnosed. */
  private isAlternativeSeparator(): boolean {
    const t = this.current;
    if (t.type !== 'OPERATOR' || t.text[0] !== '|') return false;
    // A token that is itself a defined infix operator (`||`, `|>`, `|->`) is
    // consumed by the expression grammar, not the case parser. `operatorText`
    // is what folds the legacy `|->` onto the `=>` row, so the token's
    // spelling is read through it rather than compared raw.
    return infixOperatorForSymbol(this.operatorText(t) ?? t.text) === undefined;
  }

  /** Consume the leading `|` of an or-alternative. When maximal munch glued the
   * `|` to following operator characters (`|-` in `1 |-2`), rewrite the current
   * token in place to drop the leading `|`, leaving the remainder (`-2`) to be
   * parsed as the next alternative. */
  private consumeAlternativeSeparator(): void {
    const t = this.current;
    if (t.text === '|') {
      this.advance();
      return;
    }
    // Split the munched token: keep everything after the leading `|`.
    this.tokens[this.pos] = {
      ...t,
      text: t.text.slice(1),
      start: t.start + 1,
      precededByWhitespace: false,
      precededByLinebreak: false,
    };
  }

  /**
   * Validate every `Range` node in a case pattern (v1 range patterns — see the
   * `match` design §8). In pattern position `lo..hi` is an inclusive numeric
   * membership test, so its bounds must be **numeric literals** (negated
   * literals and `Infinity`/`-Infinity` included). A bare identifier bound
   * would otherwise patternize into a binding, which is nonsensical here; a
   * computed or pinned bound has no compile-time value. A stepped range has no
   * membership meaning at all in v1, and `lo > hi` is an always-dead case.
   *
   * `Pin` operands are ordinary value expressions (`== Range(1, 10)` pins the
   * range *value*), so they are not visited.
   */
  private checkRangePatterns(pattern: MathJsonExpression): void {
    const ops = fnOps(pattern);
    if (ops === null) return;
    if (ops[0] === 'Pin') return;

    if (ops[0] === 'Range') {
      const bounds = ops.slice(1);
      const at = (node: MathJsonExpression): [number, number] => {
        const o = nodeOffsets(node) ?? nodeOffsets(pattern);
        return o
          ? [o[0] - this.baseOffset, o[1] - this.baseOffset]
          : [this.current.start, this.current.end];
      };
      if (
        bounds.length !== 2 ||
        bounds.some((b) => operatorOf(b) === 'Range')
      ) {
        this.error(['range-pattern-step'], ...at(pattern));
        return;
      }
      const lo = rangeBoundValue(bounds[0]);
      const hi = rangeBoundValue(bounds[1]);
      if (lo === undefined)
        this.error(['range-pattern-bounds'], ...at(bounds[0]));
      if (hi === undefined)
        this.error(['range-pattern-bounds'], ...at(bounds[1]));
      if (lo !== undefined && hi !== undefined && lo > hi)
        this.error(['range-pattern-empty', lo, hi], ...at(pattern));
      return;
    }

    for (const op of ops.slice(1)) this.checkRangePatterns(op);
  }

  //
  // ─── Patternize (parse an expression, patternizing leaves) ────────────────
  //
  // A pattern is parsed by a dedicated recursive descent that mirrors the
  // ordinary expression grammar but transforms leaves as it goes (the
  // `patternize` rules of the design §2): `_` → anonymous wildcard, a bare
  // identifier → binding `_name`, literals → themselves, `...name` → sequence
  // wildcard `___name`, and operator/call/collection expressions keep their
  // operator with patternized operands. A dedicated parser (rather than
  // "parse then transform") distinguishes pins, rest patterns and
  // constraints from the same tokens in ordinary expressions.
  //

  /** A single pattern (no top-level `|` alternatives — the caller handles
   * those). */
  private parsePattern(): MathJsonExpression | null {
    return this.parsePatternInfix(0);
  }

  // Each anonymous constraint needs its own capture. Skip names written
  // anywhere in the program so a guard or body cannot read one by accident.
  private nextPatternId = 0;
  private writtenCaptures?: Set<string>;
  private anonymousCapture(): string {
    if (!this.writtenCaptures) {
      this.writtenCaptures = new Set(this.source.match(/matchSubject_[0-9]+/g));
      for (const token of this.tokens) {
        const name =
          token.type === 'VERBATIM_SYMBOL' ? token.value : token.text;
        if (typeof name === 'string' && name.startsWith('matchSubject_'))
          this.writtenCaptures.add(name);
      }
    }
    let name: string;
    do {
      name = 'matchSubject_' + ++this.nextPatternId;
    } while (this.writtenCaptures.has(name));
    return name;
  }

  /** A pin (`= pi`, `= limit`, `= f(2)`) evaluates an ordinary expression
   * at match time in the enclosing scope. A pin
   * of a literal lowers to the literal verbatim (it matches structurally); a
   * pin of any other expression — including a bare symbol, whose value is only
   * known at match time — lowers to `["Pin", expr]`. */
  private parsePin(): MathJsonExpression | null {
    const eqTok = this.advance(); // '=' or '=='
    const operand = this.parseExpression(TYPE_TEST_PRECEDENCE + 1);
    if (operand === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    const end = this.outerEnd(operand) ?? this.previousEnd();
    // A literal pin matches structurally; drop the `Pin` head.
    if (isLiteralNode(operand)) return operand;
    return this.wrap(
      ['Pin', operand] as MathJsonExpression[],
      eqTok.start,
      end
    );
  }

  /** Operator-precedence pattern parsing: a primary pattern followed by infix
   * operator patterns (`a + b` → `["Add", _a, _b]`) and postfix (`n!`). */
  private parsePatternInfix(minPrecedence: number): MathJsonExpression | null {
    let left = this.parsePatternPostfix();
    if (left === null) return null;

    for (;;) {
      const post = this.peekPostfix();
      if (post !== null && post.precedence >= minPrecedence) {
        const start = this.outerStart(left) ?? this.current.start;
        const opTok = this.advance();
        left = this.wrap(
          [post.name, left] as MathJsonExpression[],
          start,
          opTok.end
        );
        continue;
      }

      const op = this.peekInfix();
      if (op === null) break;
      if (op.def.precedence < minPrecedence) break;
      // The `=>` that follows a case pattern is the CASE arrow — it ends the
      // pattern instead of building a lambda out of it. See `mapstoStops`.
      if (op.def.name === 'MapsTo' && this.atMapstoStop()) break;
      // The `=` that follows an `if let` pattern separates it from the
      // subject — it ends the pattern. See `assignStops`.
      if (op.def.name === 'AssignOrEqual' && this.atAssignStop()) break;

      if (op.asymmetric) this.emitAsymmetric(this.current, op.def.symbol);
      for (let i = 0; i < op.tokenCount; i++) this.advance();

      const rightMin =
        op.def.assoc === 'right' ? op.def.precedence : op.def.precedence + 1;
      const right = this.parsePatternInfix(rightMin);
      if (right === null) {
        this.error(
          ['expression-expected'],
          this.current.start,
          this.current.end
        );
        break;
      }
      left = this.combineInfix(op.def, left, right, 'pattern');
    }

    return left;
  }

  /** A primary pattern followed by call clauses (`f(p…)`). A prefix sign
   * (`-2`, `+n`) and `!` are folded first. */
  private parsePatternPostfix(): MathJsonExpression | null {
    const token = this.current;

    if (token.type === 'OPERATOR') {
      if (token.text === '=' || token.text === '==') return this.parsePin();
      if (isValueColon(token)) {
        // The type parser reads the original source. Start it immediately
        // after the colon even when the lexer joined the `!` of `:!error`.
        this.tokens[this.pos] = { ...token, text: ':', end: token.start + 1 };
        return this.finishBindingPattern(null, token.start, token.start + 1);
      }
    }
    // Keep a lone `in` available as a binding and `in(...)` as a call.
    if (
      token.type === 'SYMBOL' &&
      token.text === 'in' &&
      this.peek().precededByWhitespace &&
      this.peek().text !== 'if' &&
      (this.startsElement(this.peek()) ||
        this.peek().type === 'OPEN_BRACE' ||
        this.prefixSigils(this.peek()) !== null)
    )
      return this.finishBindingPattern(null, token.start, token.end);

    // A radical sign (`√4`, `∛p`) — a prefix operator over a pattern operand,
    // lowered exactly as in expression position (`Sqrt(4)`, `Root(_p, 3)`).
    const rootDegree = this.rootSignDegree(token);
    if (rootDegree !== null) {
      const signTok = this.advance();
      const operand = this.parsePatternPostfix();
      if (operand === null) {
        this.error(['expression-expected'], signTok.start, signTok.end);
        return null;
      }
      const end = this.outerEnd(operand) ?? this.previousEnd();
      return rootDegree === 2
        ? this.wrap(['Sqrt', operand], signTok.start, end)
        : this.wrap(['Root', operand, rootDegree], signTok.start, end);
    }

    // Prefix sign/negation run (`-2` folds into the literal; `!p` → Not).
    const sigils = this.prefixSigils(token);
    if (sigils !== null) {
      const operandToken = this.peek();
      if (operandToken.precededByWhitespace) {
        this.error(['unexpected-symbol', token.text], token.start, token.end);
        this.advance();
        return null;
      }
      const start = token.start;
      this.advance();
      const operand = this.parsePatternPostfix();
      if (operand === null) {
        this.error(['expression-expected'], token.start, token.end);
        return null;
      }
      return this.applyPrefix(sigils, operand, start);
    }

    switch (token.type) {
      case 'NUMBER':
        return this.parseNumber();
      case 'STRING':
        return this.parseString();
      case 'SYMBOL':
      case 'VERBATIM_SYMBOL': {
        this.advance();
        this.harvest(token);
        const name =
          token.type === 'VERBATIM_SYMBOL' ? (token.value ?? '') : token.text;
        // A call clause `(…)` abutting the name: the name is an operator head
        // kept verbatim (design rule 9), with patternized operands.
        if (this.check('OPEN_PAREN') && !this.current.precededByWhitespace)
          return this.parsePatternCall(name, token.start);
        return this.finishBindingPattern(name, token.start, token.end);
      }
      case 'OPERATOR':
        // `...name` / `...` sequence wildcard (valid inside a list/tuple; the
        // collection builders enforce the single-rest rule). A bare `...` node
        // is produced and lowered to `___name`/`___`.
        if (token.text === '...') return this.parseRestPattern();
        return null;
      case 'OPEN_BRACKET':
        return this.parseListPattern();
      case 'OPEN_PAREN':
        return this.parseTuplePattern();
      case 'OPEN_BRACE':
        return this.parseBracePattern();
      default:
        return null;
    }
  }

  /** Lower a bare identifier to its pattern leaf: `_` → anonymous wildcard,
   * boolean/numeric literals → themselves, any other identifier → a binding
   * `_name` (all plain identifiers bind, including constants like `Pi`/`e`/`i`
   * — design rule 2). A null name denotes an anonymous constraint. */
  private finishBindingPattern(
    writtenName: string | null,
    start: number,
    end: number
  ): MathJsonExpression {
    const name = writtenName ?? this.anonymousCapture();
    if (name === '_') return this.wrap({ sym: '_' }, start, end);
    // Boolean and numeric-constant literals match structurally. `oo` is the
    // input alias for `Infinity` — without it here, `oo` in pattern position
    // fell through to the binding rule and matched ANYTHING.
    if (name === 'true') return this.wrap({ sym: 'True' }, start, end);
    if (name === 'false') return this.wrap({ sym: 'False' }, start, end);
    // `Indeterminate` is an input spelling of `NaN`.
    if (name === 'NaN' || name === 'Indeterminate')
      return this.wrap({ num: 'NaN' }, start, end);
    if (name === 'Infinity' || name === 'oo')
      return this.wrap({ num: '+Infinity' }, start, end);

    const binding = this.wrap({ sym: '_' + name }, start, end);

    // Parse the domain as a value, including range and arithmetic operators.
    // Stop before a guard, a case arrow or the separator in `if let`.
    if (this.check('SYMBOL') && this.current.text === 'in') {
      this.advance();
      const domain = this.parseExpression(TYPE_TEST_PRECEDENCE + 1);
      if (domain === null) {
        this.error(
          ['expression-expected'],
          this.current.start,
          this.current.end
        );
        this.patternGuards.push('False');
        return writtenName === null
          ? this.wrap({ sym: '_' }, start, end)
          : binding;
      } else {
        const endOfDomain = this.outerEnd(domain) ?? this.previousEnd();
        this.patternGuards.push(
          this.wrap(
            ['Element', this.wrap({ sym: name }, start, end), domain],
            start,
            endOfDomain
          )
        );
        return binding;
      }
    }

    // Optional `: Type` → an implicit `MatchesType(name, TypeFrom("T"))`
    // guard, conjoined with any explicit guard by the caller — the same
    // lowering as the `is` tail, so the two surfaces agree by construction,
    // and full type expressions (`!error`, `number | string`,
    // `list<integer>`) are supported. Protocol names stay OUT of pattern
    // position (ruling R5): the annotation subparser diagnoses them as
    // protocol-in-type-position, which is correct here — spell the test with
    // `is` in the arm's body or guard instead. Comma-delimited, so
    // `allowWhere` stays false (the default): a clause's own `,`-list would
    // swallow the next pattern.
    if (this.check('OPERATOR') && this.current.text === ':') {
      const annotation = this.parseTypeAnnotation();
      if (annotation === null) {
        // Diagnosed; the cursor is still at the malformed type. A pattern
        // lives in a comma-separated list (or directly before a `=>`), so
        // resync to that element boundary and let the rest of the patterns —
        // and the arm's body — parse. The binding is kept, unguarded.
        this.recoverInBracket(true);
        if (writtenName === null) {
          // Do not report an unreachable case naming a synthetic capture.
          this.patternGuards.push('False');
          return this.wrap({ sym: '_' }, start, end);
        }
      } else {
        const typeText = stringValue(annotation.node) ?? '';
        this.patternGuards.push(
          this.wrap(
            [
              'MatchesType',
              this.wrap({ sym: name }, start, end),
              this.wrap(
                [
                  'TypeFrom',
                  this.wrap({ str: typeText }, start, annotation.end),
                ],
                start,
                annotation.end
              ),
            ] as MathJsonExpression[],
            start,
            annotation.end
          )
        );
      }
    }

    return binding;
  }

  /** A call pattern `head( p, … )` → `[head, …patternized]`. */
  private parsePatternCall(head: string, start: number): MathJsonExpression {
    const { values, end } = this.parsePatternElements('CLOSE_PAREN', ')');
    return this.wrap([head, ...values] as MathJsonExpression[], start, end);
  }

  /** `...name` / `...` → a sequence-wildcard leaf `___name` / `___`. */
  private parseRestPattern(): MathJsonExpression {
    const dots = this.advance(); // '...'
    if (
      (this.check('SYMBOL') || this.check('VERBATIM_SYMBOL')) &&
      !this.current.precededByLinebreak
    ) {
      const nameTok = this.advance();
      this.harvest(nameTok);
      const name =
        nameTok.type === 'VERBATIM_SYMBOL'
          ? (nameTok.value ?? '')
          : nameTok.text;
      return this.wrap({ sym: '___' + name }, dots.start, nameTok.end);
    }
    return this.wrap({ sym: '___' }, dots.start, dots.end);
  }

  /** `[p, …]` → `["List", …patternized]`, at most one `...rest`. */
  private parseListPattern(): MathJsonExpression {
    const { values, open, end } = this.parsePatternElements(
      'CLOSE_BRACKET',
      ']'
    );
    this.checkSingleRest(values, open.start, end);
    return this.wrap(
      ['List', ...values] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /** `(p, …)` → `["Tuple", …]` for 2+ elements; a single element is grouping
   * (returned bare). At most one `...rest`. */
  private parseTuplePattern(): MathJsonExpression | null {
    const { values, open, end } = this.parsePatternElements('CLOSE_PAREN', ')');
    this.checkSingleRest(values, open.start, end);
    if (values.length === 0) {
      this.error(['expression-expected'], open.start, end);
      return null;
    }
    if (values.length === 1) {
      this.markParenthesized(values[0], open.start, end);
      return values[0];
    }
    return this.wrap(
      ['Tuple', ...values] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /** A brace pattern is a dictionary pattern: `{k: p, …}` → `Dictionary`
   * (keys literal, values patternized); `{}` → the empty
   * `Dictionary`. A set pattern is the call pattern `set(p, …)`: `{p, …}`
   * is a `brace-set-literal` error with that fixit, recovered as the `Set`
   * of patterns. */
  private parseBracePattern(): MathJsonExpression {
    // `{}` → empty Dictionary.
    if (this.peek().type === 'CLOSE_BRACE') {
      const open = this.advance();
      const close = this.advance();
      return this.wrap(['Dictionary'], open.start, close.end);
    }
    if (
      this.operatorText(this.peek()) === '->' &&
      this.peek(2).type === 'CLOSE_BRACE'
    ) {
      const open = this.advance();
      this.consumeDictionarySeparator(true);
      const close = this.advance();
      return this.wrap(['Dictionary'], open.start, close.end);
    }

    const { values, open, end } = this.parsePatternElements('CLOSE_BRACE', '}');
    if (values.length > 0 && operator(values[0]) === 'KeyValuePair')
      return this.buildDictionary(values, open.start, end, true);
    this.reportBraceSet(open.start, end, 'set(', ')');
    return this.wrap(
      ['Set', ...values] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /** Parse a comma-separated list of pattern elements delimited by the current
   * opening bracket and `closeType`. Each element is a full pattern (so pins
   * and nested alternatives-free patterns nest). A `k: p` element is a
   * dictionary entry: the key stays literal, the value is patternized. */
  private parsePatternElements(
    closeType: TokenType,
    closeText: string
  ): { values: MathJsonExpression[]; open: Token; end: number } {
    const open = this.advance(); // the opening bracket
    this.brackets.push(open);

    const values: MathJsonExpression[] = [];
    if (!this.check(closeType)) {
      for (;;) {
        const element = this.parsePatternEntry(closeType === 'CLOSE_BRACE');
        if (element === null) {
          this.reportUnexpected(this.current);
          this.recoverInBracket();
          break;
        }
        values.push(element);
        if (!this.match('COMMA')) break;
        if (this.check(closeType)) break; // trailing comma
      }
    }

    this.brackets.pop();

    let end: number;
    if (this.check(closeType)) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', closeText], open.start, open.end);
      end = this.current.start;
      if (this.atStrayCloser()) this.advance();
    }

    return { values, open, end };
  }

  /** A dictionary pattern has a literal key and a pattern as its value. */
  private parsePatternEntry(dictionary: boolean): MathJsonExpression | null {
    // Claim the key before a binding can consume the colon as a type
    // annotation. In `{x: n: integer}` only the second colon introduces a type.
    if (
      dictionary &&
      (isValueColon(this.peek()) || this.operatorText(this.peek()) === '->') &&
      (this.check('SYMBOL') ||
        this.check('VERBATIM_SYMBOL') ||
        this.check('STRING') ||
        this.check('NUMBER'))
    ) {
      const start = this.current.start;
      const key = this.parsePrimary();
      if (key === null) return null;
      this.consumeDictionarySeparator();
      const value = this.parsePattern();
      if (value === null) return null;
      return this.wrap(
        ['KeyValuePair', key, value],
        start,
        this.outerEnd(value) ?? this.previousEnd()
      );
    }
    const pat = this.parsePattern();
    if (pat === null) return null;
    if (operator(pat) === 'KeyValuePair') {
      const rawKey = operand(pat, 1);
      const value = operand(pat, 2) ?? 'Nothing';
      const key = rawKey === null ? { str: '' } : unpatternizeKey(rawKey);
      const o = nodeOffsets(pat);
      return this.wrap(
        ['KeyValuePair', key, value] as MathJsonExpression[],
        o ? o[0] - this.baseOffset : this.current.start,
        o ? o[1] - this.baseOffset : this.previousEnd()
      );
    }
    return pat;
  }

  /** Emit a `match-multiple-rest` diagnostic if a list/tuple pattern has more
   * than one `...rest` element (v1 allows at most one). */
  private checkSingleRest(
    values: MathJsonExpression[],
    start: number,
    end: number
  ): void {
    let rests = 0;
    for (const v of values) {
      const s = symbolNameOf(v);
      if (s !== null && s.startsWith('___')) rests += 1;
    }
    if (rests > 1) this.error(['match-multiple-rest'], start, end);
  }

  //
  // ─── Function definitions ─────────────────────────────────────────────────
  //

  /** Block form `function f(x) { … }` →
   * `["DefineFunction", "f", ["Function", ["Block", …], …params]]`. Definition
   * statements ACCUMULATE clauses (function-polymorphism design, D6): a
   * second `function f` with a different parameter domain appends a clause,
   * the same domain replaces it in place; only a plain assignment
   * (`f = …`, `Assign`) replaces the whole binding. Typed params
   * (`function f(x: real) { … }`) are carried inline as `["Typed", sym, type]`
   * parameters, and a return type (`… -> real { … }`) is ascribed onto the body
   * as `["Typed", body, type]` (the engine normalizes it into the Block). Both
   * annotations are then enforced by the engine's typed-function-literal
   * machinery; no `Declare` side-channel is needed.
   *
   * An **effect specifier** may sit between the parameter list and `->`
   * (`function roll(n) random -> integer { … }`); the ascription then carries
   * the FULL signature instead of the bare return type — see
   * {@link definitionAscription}.
   *
   * A **type-parameter clause** may sit between the name and the parameter
   * list (`function map<T, U>(…)` — the M2 sugared generic form,
   * `docs/TYPE-SYSTEM.md`). It turns
   * the ascription into a `where`-quantified full signature and ERASES the
   * annotations of the parameters it quantifies (they lower to bare symbols;
   * the signature is the single source of truth for their types). See
   * {@link parseTypeParamClause}.
   *
   * A **`hold` prefix** (`hold function f(e) { … }`, `holdTok` is its token)
   * marks a definition whose arguments are bound to its parameters AS
   * WRITTEN — unevaluated — and evaluate where the body reads them; a
   * structural operator such as `Head(e)` sees the argument expression
   * itself. It lowers to the definition's attributes dictionary,
   * `["DefineFunction", "f", ‹literal›, {hold: True}]`, which the engine turns
   * into a `lazy` operator definition. A hold definition is single-clause, so
   * a literal parameter (`hold f(0) = …`, which would select the clause by an
   * argument's VALUE) is diagnosed (`hold-literal-parameter`) and the prefix
   * dropped. */
  private parseFunctionDefinition(holdTok?: Token): MathJsonExpression | null {
    const kw = this.advance(); // 'function'
    const nameTok = this.current;
    if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
      this.error(['symbol-expected'], nameTok.start, nameTok.end);
      return null;
    }
    this.advance();
    this.harvest(nameTok);
    const name =
      nameTok.type === 'VERBATIM_SYMBOL' ? (nameTok.value ?? '') : nameTok.text;
    // A literal word cannot name a function (`function oo(x) { … }` would
    // shadow the Infinity literal); the verbatim form still can.
    if (nameTok.type === 'SYMBOL' && LITERAL_WORDS.has(name))
      this.error(['reserved-word', name], nameTok.start, nameTok.end);
    const nameNode = this.wrap({ sym: name }, nameTok.start, nameTok.end);

    // Optional type-parameter clause `<T, U: bound>` (M2).
    const clause = this.parseTypeParamClause(name);
    if (clause === null) return null; // Malformed; already diagnosed.
    const typeParams = clause?.decls ?? [];

    if (!this.check('OPEN_PAREN')) {
      this.error(
        ['opening-bracket-expected', '('],
        this.current.start,
        this.current.end
      );
      return null;
    }

    // Phase 0 of the trailing-`where` binding strategy: the clause sits at the
    // END of the head, but its names must already be in scope when the FIRST
    // parameter annotation is parsed, so locate it lexically first.
    const whereScan = this.scanWhereClause(this.current.start);

    // G7 — the clause's names are in scope for the HEAD only (parameter list,
    // effect specifier, return type). The body parses unseeded, so a
    // body-local `let y: T` is an ordinary unknown-type error. The set is
    // mutated in place (`typeResolver` closes over it), and only the names
    // this clause ADDED are removed on restore: a clause name that shadows a
    // user type of the same name leaves that type known afterwards. Both
    // binder spellings seed the same way — writing BOTH is an error (reported
    // once the clause's extent is known), but seeding both names keeps the
    // recovery from cascading into unknown-type reports.
    const seedNames = [
      ...new Set([
        ...typeParams.map((d) => d.name),
        ...(whereScan?.names ?? []),
      ]),
    ];
    const seeded = seedNames.filter((n) => !this.knownTypeNames.has(n));
    const outerTypeParamNames = this.typeParamNames;
    if (seedNames.length > 0) {
      for (const n of seedNames) this.knownTypeNames.add(n);
      this.typeParamNames = new Set(seedNames);
    }

    // Which parameters mention a quantified name (parallel to `params`).
    const quantified: boolean[] = [];
    const params = this.parseParameterList(
      seedNames.length > 0 ? quantified : undefined
    );
    // Taken NOW, before the body is parsed: a nested definition inside the
    // body parses its own parameter list, which resets the shared field.
    const markers = this.takeParamMarkers();

    // Optional effect specifier `random`, `scope`, `pure`, … (bare words
    // between the parameter list and `->`).
    const rawSpec = this.parseEffectSpecifier();
    const spec = this.effectHalf(rawSpec);
    const algebraic = rawSpec?.algebraic ?? [];

    // Optional return type `-> Type` (ascribed onto the body below).
    let returnType: MathJsonExpression | null = null;
    if (this.check('OPERATOR') && this.current.text === '->') {
      this.advance(); // '->'
      // A `function` declaration's body block is required after the return
      // type (with at most a `where` clause in between), which is what
      // disambiguates a bare `record`/`object` return type from a field list
      // (see {@link parseHeldType}).
      returnType = this.parseHeldType({ blockFollows: true });
    }

    // Phase 3 — the clause itself, always LAST (after the effects slot and
    // the return type), in every spelling.
    let where: WhereClause | undefined;
    // A clause that was WRITTEN but did not parse. Tracked explicitly because
    // the gates below cannot otherwise tell it apart from "no clause at all":
    // the annotations of the head were parsed with its names seeded, so they
    // reference variables that no clause declares.
    let clauseFailed = false;
    if (
      whereScan !== null &&
      this.current.type === 'SYMBOL' &&
      this.current.text === 'where'
    ) {
      const consumed = this.consumeWhereClause(whereScan.start);
      if (consumed !== null)
        where = { ...whereScan, text: consumed.text, end: consumed.end };
      else clauseFailed = true;
    }

    if (seedNames.length > 0) {
      for (const n of seeded) this.knownTypeNames.delete(n);
      this.typeParamNames = outerTypeParamNames;
    }

    // One binding site per declaration: `<T>` and `where T` are synonyms, so
    // writing both is an error rather than a bounded `<T: number>`. The `<T>`
    // clause wins; the `where` clause is dropped.
    if (where !== undefined && typeParams.length > 0) {
      this.error(
        ['duplicate-type-parameter-clause', name],
        where.start,
        where.end
      );
      where = undefined;
    }

    // G2 rule 1 (§2.6) — a clause plus a LITERAL parameter is a generic
    // multi-clause definition, out of scope for this milestone. Checked
    // BEFORE signature assembly so the rejection names the real problem
    // rather than reporting an unused type variable. The clause is then
    // dropped (the definition parses on as an ordinary one) — the error
    // diagnostic is the rejection.
    let clauseDecls: readonly TypeParamDecl[] = typeParams;
    const clauseSpan: [number, number] | undefined =
      clause !== undefined
        ? [clause.start, clause.end]
        : where !== undefined
          ? [where.start, where.end]
          : undefined;
    if (
      (typeParams.length > 0 || where !== undefined) &&
      params.some(isLiteralParamNode)
    ) {
      this.error(
        ['generic-clause-unsupported', name],
        clauseSpan![0],
        clauseSpan![1]
      );
      clauseDecls = [];
      where = undefined;
    }

    const hasClause = clauseDecls.length > 0 || where !== undefined;
    // A clause that failed SYNTACTICALLY gets no ascription at all: the plain
    // return type would name a variable no clause declares (the contract in
    // {@link definitionAscription}).
    const ascription = clauseFailed
      ? null
      : this.definitionAscription(
          params,
          spec,
          returnType,
          clauseDecls,
          clauseSpan,
          where?.text
        );

    // Erased lowering (§3.1): a parameter whose annotation mentions a
    // quantified name lowers to a BARE symbol — the full-signature ascription
    // carries its type, and the engine's E2 pre-pass would erase it anyway.
    // Keyed on the POST-rejection clause state: when G2 dropped the clause
    // there is no ascription to carry those types, so erasing here would
    // silently turn `function f<T>(x: T, 0) { … }` into an ordinary
    // `f(x, 0)` clause. The annotation stays, and reads as whatever `T` names
    // outside the clause — a user type when one exists, an unresolved (hence
    // `unknown`) name otherwise.
    //
    // A clause REJECTED downstream — syntactically (`clauseFailed`) or
    // semantically (the assembled signature was refused, so the ascription is
    // null) — is the same situation: there is no quantified ascription to
    // carry those types, so the annotations stay. Keeping them, rather than
    // erasing to bare symbols, is the recovery the G2 rejection above already
    // uses: a definition that did not parse must not end up MORE permissive
    // than its source.
    const loweredParams =
      hasClause && !clauseFailed && ascription !== null
        ? params.map((p, i) =>
            quantified[i] === true ? eraseParameterAnnotation(p) : p
          )
        : params;

    if (!this.check('OPEN_BRACE')) {
      this.error(
        ['opening-bracket-expected', '{'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    // A function body is a `break`/`continue` BOUNDARY, not just a new block.
    const enclosingBodyDepth = this.functionBodyDepth;
    this.functionBodyDepth = this.blockDepth + 1;
    let body: MathJsonExpression;
    try {
      body = this.inLoopContext(0, () => this.parseBlock());
    } finally {
      this.functionBodyDepth = enclosingBodyDepth;
    }
    const end = this.localEnd(body) ?? this.previousEnd();
    // Recorded only now, when the statement gives a definition: a statement
    // that does not parse (`function Sin x { 5 }`) defines nothing, so a later
    // `Sin(x) := 5` is still the library function (`functionNameScopes`).
    this.functionNameScopes.at(-1)?.add(name);

    const ascribedBody =
      ascription !== null
        ? this.wrap(
            ['Typed', body, ascription] as MathJsonExpression[],
            this.localStart(body) ?? nameTok.start,
            end
          )
        : body;

    const fnNode = this.wrap(
      functionLiteralNode(ascribedBody, loweredParams),
      nameTok.start,
      end
    );
    return this.wrap(
      [
        'DefineFunction',
        nameNode,
        fnNode,
        ...this.definitionAttributes(holdTok, name, params, kw.start, end, {
          algebraic,
          specSpan: rawSpec !== null ? [rawSpec.start, rawSpec.end] : undefined,
          docTok: holdTok ?? kw,
          markers,
        }),
      ] as MathJsonExpression[],
      holdTok?.start ?? kw.start,
      end
    );
  }

  /**
   * The optional ATTRIBUTES operand of a `DefineFunction` node, lowered as a
   * `Dictionary` (the same carrier `DeclareType` uses for `alias`):
   *
   * - `hold: True` — the `hold` prefix;
   * - `hold: ["e", …]` — without the prefix, the `hold`-marked parameters
   *   (a list of strings); with the prefix, a marker is redundant;
   * - `bind: ["i", …]` — the `bind`-marked parameters (a list of strings);
   * - `commutative`/`associative`/`idempotent`/`involution: True` — the
   *   algebraic words of the specifier slot;
   * - `description: "…"` — the doc comment (`///` lines or a `/** … *\/`
   *   block) written immediately before the definition, markers stripped.
   *
   * Returns an empty list when the definition has none, so the node keeps its
   * two-operand shape.
   *
   * Consistency is diagnosed here and the offending piece dropped, so the
   * definition parses on: a hold definition, or a definition with a `hold`
   * parameter, with a literal parameter (`hold-literal-parameter` — the
   * literal would select the clause by an argument's VALUE, and a hold
   * function is single-clause); `bind` without `hold`
   * (`bind-requires-hold`); an algebraic word on a `hold` definition
   * (`unexpected-definition-attribute` — a hold function's calls are neither
   * reordered nor flattened). The engine re-checks all of these on the
   * MathJSON route.
   */
  private definitionAttributes(
    holdTok: Token | undefined,
    name: string,
    params: readonly MathJsonExpression[],
    start: number,
    end: number,
    extra: {
      algebraic?: readonly string[];
      specSpan?: [number, number];
      docTok?: Token;
      /** The `bind`- and `hold`-marked parameters, taken by the caller right
       * after ITS parameter list was parsed (`takeParamMarkers`). */
      markers?: ParamMarkers;
    } = {}
  ): MathJsonExpression[] {
    const entries: MathJsonExpression[] = [];
    const flag = (key: string, s: number, e: number) =>
      entries.push(this.kvPair(key, this.wrap({ sym: 'True' }, s, e), s, e));
    // `key: ["a", …]`, the names of the marked parameters `marked`.
    const nameList = (
      key: string,
      marked: readonly { name: string; tok: Token }[]
    ) => {
      const first = marked[0].tok;
      const last = marked[marked.length - 1].tok;
      entries.push(
        this.kvPair(
          key,
          this.wrap(
            [
              'List',
              ...marked.map((b) =>
                this.wrap({ str: b.name }, b.tok.start, b.tok.end)
              ),
            ] as MathJsonExpression[],
            first.start,
            last.end
          ),
          first.start,
          last.end
        )
      );
    };

    const heldParams = holdTok === undefined ? (extra.markers?.hold ?? []) : [];
    const holdMark = holdTok ?? heldParams[0]?.tok;
    let hold = holdMark !== undefined;
    if (hold && params.some(isLiteralParamNode)) {
      this.error(
        ['hold-literal-parameter', name],
        holdMark!.start,
        holdMark!.end
      );
      hold = false;
    }
    if (hold && holdTok !== undefined) flag('hold', holdTok.start, holdTok.end);
    else if (hold) nameList('hold', heldParams);

    const bind = extra.markers?.bind ?? [];
    if (bind.length > 0) {
      if (!hold) {
        const t = bind[0].tok;
        this.error(['bind-requires-hold', name], t.start, t.end);
      } else nameList('bind', bind);
    }

    const algebraic = extra.algebraic ?? [];
    if (algebraic.length > 0) {
      const [s0, e0] = extra.specSpan ?? [start, end];
      if (hold)
        this.error(['unexpected-definition-attribute', algebraic[0]], s0, e0);
      else for (const word of algebraic) flag(word, s0, e0);
    }

    const doc = docCommentText(extra.docTok);
    if (doc !== undefined)
      entries.push(
        this.kvPair(
          'description',
          this.wrap({ str: doc }, start, end),
          start,
          end
        )
      );

    if (entries.length === 0) return [];
    return [
      this.wrap(['Dictionary', ...entries] as MathJsonExpression[], start, end),
    ];
  }

  /**
   * The optional **type-parameter clause** of a `function` definition —
   * `<T>`, `<T: number, U>` — sitting between the name and the parameter list
   * (`docs/TYPE-SYSTEM.md`).
   *
   * Returns `undefined` when there is no clause (the cursor is untouched),
   * `null` on a malformed one (already diagnosed), otherwise the declarations
   * and the clause's source span.
   *
   * **Parsed from the RAW SOURCE, not from tokens.** `<` and `>` are operator
   * characters, and the Epsil lexer maximal-munches a run of them into ONE
   * token: `<T: list<integer>>(` lexes the two closing angles as a single
   * `>>`, and a signature bound puts a `>` inside `->`. So the clause is
   * scanned character by character, its bounds are handed to the type
   * subparser (`parseTypePrefix`, the `parseTypeBody` pattern), and the token
   * cursor is re-synced ONCE at the end with `advanceToOffset` — which lands
   * correctly even when the closing angle is buried in a munched token.
   *
   * ALL the clause's names are collected first, THEN the bounds are parsed
   * with every one of them in scope — the seed-all-names-then-parse-all-bounds
   * rule shared with the type layer's clause reader
   * ({@link parseTypeParameterClause}) and the trailing `where` clause. A
   * bound that mentions a clause variable therefore PARSES, and is rejected by
   * the assembled signature's ground-bound check with a message naming the
   * variable, rather than as an opaque `Unknown type`. A bound naming
   * something the clause does NOT declare (`<T: list<U>>`) is still an
   * ordinary ``Unknown type `U` `` error.
   */
  private parseTypeParamClause(
    fnName: string,
    allowVariance = false
  ): TypeParamClause | null | undefined {
    if (!this.check('OPERATOR') || !this.current.text.startsWith('<'))
      return undefined;

    const src = this.source;
    const start = this.current.start;
    let pos = start + 1;
    const skipSpace = (): void => {
      while (pos < src.length && /\s/.test(src[pos])) pos += 1;
    };

    skipSpace();
    if (src[pos] === '>') {
      // `function f<>(…)`: the slot is there but declares nothing.
      this.error(['empty-type-parameter-clause', fnName], start, pos + 1);
      pos += 1;
      this.advanceToOffset(pos);
      return { decls: [], start, end: pos };
    }

    // Pass 1 — the NAMES only, so every one of them is in scope before ANY
    // bound is parsed. Only the names this clause ADDS are removed on the way
    // out: a clause name shadowing a user type leaves that type known.
    const seededNames = this.scanTypeParamNames(pos, allowVariance).filter(
      (n) => !this.knownTypeNames.has(n)
    );
    for (const n of seededNames) this.knownTypeNames.add(n);
    const unseed = (): void => {
      for (const n of seededNames) this.knownTypeNames.delete(n);
    };

    const decls: TypeParamDecl[] = [];
    const seen = new Set<string>();
    for (;;) {
      skipSpace();
      // The optional VARIANCE marker of a parameterized nominal type
      // (`type tree<out T> = …`). Contextual: read as a marker only when a
      // name follows, so a parameter named `in` still parses. A `function`
      // clause never takes one — variance relates two applications of a TYPE,
      // and a function's parameters are solved per call.
      if (allowVariance) {
        const vm = VARIANCE_MARKER.exec(src.slice(pos));
        if (vm !== null) pos += vm[0].length;
      }
      const m = TYPE_IDENTIFIER.exec(src.slice(pos));
      if (m === null) {
        this.error(['symbol-expected'], pos, Math.min(pos + 1, src.length));
        this.advanceToOffset(pos);
        unseed();
        return null;
      }
      const varName = m[0];
      const nameStart = pos;
      pos += varName.length;

      skipSpace();
      let bound: string | null = null;
      if (src[pos] === ':') {
        pos += 1;
        try {
          // A bound is a GROUND type: `allowWhere` stays false (the default),
          // so a nested clause is a syntax error rather than a silent parse.
          // (Groundness itself is checked on the assembled signature — the
          // clause's own names are in scope here, see the pass-1 seeding.)
          const { end } = parseTypePrefix(src.slice(pos), this.typeResolver);
          bound = src.slice(pos, pos + end).trim();
          pos += end;
        } catch (e) {
          const err = e as { position?: number; rawMessage?: string };
          const rel = typeof err.position === 'number' ? err.position : 0;
          const message =
            err.rawMessage ?? (e instanceof Error ? e.message : String(e));
          this.error(
            ['type-annotation-error', message],
            pos + rel,
            Math.min(pos + rel + 1, src.length)
          );
          this.advanceToOffset(pos);
          unseed();
          return null;
        }
      }

      // Mirrors the type grammar's own duplicate check, reported here so the
      // clause — not the assembled signature — carries the diagnostic. The
      // duplicate is dropped so the assembly does not report it twice.
      if (seen.has(varName))
        this.error(
          ['duplicate-type-parameter', varName],
          nameStart,
          nameStart + varName.length
        );
      else {
        seen.add(varName);
        decls.push({ name: varName, bound });
      }

      skipSpace();
      if (src[pos] === ',') {
        pos += 1;
        continue;
      }
      if (src[pos] === '>') {
        pos += 1;
        break;
      }
      this.error(
        ['closing-bracket-expected', '>'],
        pos,
        Math.min(pos + 1, src.length)
      );
      this.advanceToOffset(pos);
      unseed();
      return null;
    }

    this.advanceToOffset(pos);
    unseed();
    return { decls, start, end: pos };
  }

  /** The parameter NAMES of a `<…>` clause whose first entry starts at `pos`
   * (just past the `<`), collected WITHOUT parsing any bound — a bound's
   * extent comes from {@link scanTypeParamBound}. A malformed entry simply
   * ends the scan: the parse that follows is what diagnoses it. */
  private scanTypeParamNames(pos: number, allowVariance: boolean): string[] {
    const src = this.source;
    const names: string[] = [];
    const skipSpace = (): void => {
      while (pos < src.length && /\s/.test(src[pos])) pos += 1;
    };
    for (;;) {
      skipSpace();
      if (allowVariance) {
        const vm = VARIANCE_MARKER.exec(src.slice(pos));
        if (vm !== null) pos += vm[0].length;
      }
      const m = TYPE_IDENTIFIER.exec(src.slice(pos));
      if (m === null) return names;
      names.push(m[0]);
      pos += m[0].length;

      skipSpace();
      if (src[pos] === ':') pos = this.scanTypeParamBound(pos + 1);
      skipSpace();
      if (src[pos] !== ',') return names;
      pos += 1;
    }
  }

  /** The end offset of a `<…>` clause bound starting at `pos`: the next `,` or
   * closing bracket at depth 0. Brackets nest, `->` is skipped atomically so
   * its `>` does not close one, and strings and comments are skipped whole —
   * the same scan as {@link scanWhereClauseNames}. */
  private scanTypeParamBound(pos: number): number {
    const src = this.source;
    let depth = 0;
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '"' || ch === "'" || ch === '`') {
        pos = skipStringLiteral(src, pos);
        continue;
      }
      if (ch === '/') {
        const past = skipComment(src, pos);
        if (past !== pos) {
          pos = past;
          continue;
        }
      }
      if (ch === '-' && src[pos + 1] === '>') {
        pos += 2;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '<') {
        depth += 1;
        pos += 1;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '>') {
        if (depth === 0) return pos;
        depth -= 1;
        pos += 1;
        continue;
      }
      if (depth === 0 && (ch === ',' || ch === '{' || ch === ';')) return pos;
      pos += 1;
    }
    return pos;
  }

  /**
   * **Phase 0** of the trailing-`where` binding strategy
   * (`docs/TYPE-SYSTEM.md`): locate a
   * definition head's clause and collect the variable NAMES it declares,
   * purely lexically — nothing is resolved, so no resolver side effect can
   * fire for a name the clause later reclassifies as a variable.
   *
   * The clause TRAILS the head but its names must be in scope from the first
   * parameter annotation, so it has to be found before anything is parsed.
   * `from` is the offset of the parameter list's `(`; the scan runs to the
   * head terminator — a depth-0 `{` (block form), `=` (math form) or `;` —
   * and stops early if the bracket depth goes negative.
   *
   * **Scanned from the RAW SOURCE, not from tokens**, for the same reason
   * {@link parseTypeParamClause} is: the Epsil lexer maximal-munches a run of
   * angle characters, so `list<list<integer>>` arrives with its two closing
   * angles fused. `->` is skipped atomically so its `>` does not close a
   * bracket, and string literals are skipped whole.
   *
   * Returns `null` when the head carries no clause.
   */
  private scanWhereClause(
    from: number
  ): { start: number; names: string[] } | null {
    const src = this.source;
    let depth = 0;
    let pos = from;
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '"' || ch === "'" || ch === '`') {
        pos = skipStringLiteral(src, pos);
        continue;
      }
      if (ch === '/') {
        const past = skipComment(src, pos);
        if (past !== pos) {
          pos = past;
          continue;
        }
      }
      if (ch === '-' && src[pos + 1] === '>') {
        pos += 2;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '<') {
        depth += 1;
        pos += 1;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '>') {
        depth -= 1;
        pos += 1;
        if (depth < 0) return null;
        continue;
      }
      // A depth-0 `{` normally IS the head terminator — the body block. But a
      // `record{…}` / `object{…}` return type is written with braces too, and
      // it sits before the clause (`-> record{a: T} where T { … }`), so a
      // braced group whose depth-matched `}` is followed by `where` is part of
      // the head and is skipped whole. Without this the scan would stop at the
      // field list and the clause's names would never be seeded, so the
      // annotations mentioning them would fail with ``Unknown type `T` ``.
      if (depth === 0 && ch === '{') {
        const past = this.skipBracesBeforeWhereClause(pos);
        if (past !== null) {
          pos = past;
          continue;
        }
      }
      if (depth === 0 && (ch === '{' || ch === '=' || ch === ';')) return null;
      const m =
        /[A-Za-z_]/.test(ch) && !/[A-Za-z0-9_]/.test(src[pos - 1] ?? '')
          ? TYPE_IDENTIFIER.exec(src.slice(pos))
          : null;
      if (m !== null) {
        if (depth === 0 && m[0] === 'where')
          return {
            start: pos,
            names: this.scanWhereClauseNames(pos + m[0].length),
          };
        pos += m[0].length;
        continue;
      }
      pos += 1;
    }
    return null;
  }

  /**
   * The `{` at `pos` opens a braced group that belongs to the definition HEAD
   * rather than starting its body: the offset just past the group's
   * depth-matched `}` when a `where` word follows it, `null` otherwise (the
   * caller then treats the `{` as the head terminator it normally is).
   *
   * The only head construct written with braces is a `record{…}` / `object{…}`
   * type in return-type position; a body block is never followed by `where`,
   * so "a `where` follows the matching brace" identifies the case exactly.
   * Strings and comments are skipped whole, as in {@link scanWhereClause}.
   */
  private skipBracesBeforeWhereClause(pos: number): number | null {
    const src = this.source;
    let depth = 0;
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '"' || ch === "'" || ch === '`') {
        pos = skipStringLiteral(src, pos);
        continue;
      }
      if (ch === '/') {
        const past = skipComment(src, pos);
        if (past !== pos) {
          pos = past;
          continue;
        }
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          pos += 1;
          break;
        }
      }
      pos += 1;
    }
    if (depth !== 0) return null; // no matching `}`

    // Skip the whitespace (and comments) between the group and what follows.
    for (;;) {
      if (pos < src.length && /\s/.test(src[pos])) {
        pos += 1;
        continue;
      }
      const past = skipComment(src, pos);
      if (past === pos) break;
      pos = past;
    }
    return /^where\b/.test(src.slice(pos)) ? pos : null;
  }

  /** The variable NAMES of the clause whose body starts at `pos` (just past
   * the `where` word): the first identifier of each depth-0 comma-separated
   * entry. An entry's bound may contain bracketed commas of its own, so the
   * split tracks bracket depth — the same scan as {@link scanWhereClause}. */
  private scanWhereClauseNames(pos: number): string[] {
    const src = this.source;
    const names: string[] = [];
    let depth = 0;
    let atEntryStart = true;
    while (pos < src.length) {
      const ch = src[pos];
      if (ch === '"' || ch === "'" || ch === '`') {
        pos = skipStringLiteral(src, pos);
        continue;
      }
      if (ch === '/') {
        const past = skipComment(src, pos);
        if (past !== pos) {
          pos = past;
          continue;
        }
      }
      if (ch === '-' && src[pos + 1] === '>') {
        pos += 2;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '<') {
        depth += 1;
        pos += 1;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '>') {
        depth -= 1;
        pos += 1;
        if (depth < 0) break;
        continue;
      }
      if (depth === 0) {
        if (ch === '{' || ch === '=' || ch === ';') break;
        if (ch === ',') {
          atEntryStart = true;
          pos += 1;
          continue;
        }
      }
      const m =
        /[A-Za-z_]/.test(ch) && !/[A-Za-z0-9_]/.test(src[pos - 1] ?? '')
          ? TYPE_IDENTIFIER.exec(src.slice(pos))
          : null;
      if (m !== null) {
        if (depth === 0 && atEntryStart) {
          names.push(m[0]);
          atEntryStart = false;
        }
        pos += m[0].length;
        continue;
      }
      pos += 1;
    }
    return names;
  }

  /**
   * **Phase 3**: consume the definition head's trailing clause, whose `where`
   * word starts at `start` (found by {@link scanWhereClause}). The clause's
   * VERBATIM source text rides into the assembled signature, so the author's
   * spelling of a bound survives and the type grammar's own declaration-time
   * validation — duplicates, reserved names, unused or result-only variables,
   * non-ground bounds, and the reserved `is` slot — comes back for free.
   *
   * `where <name> (":" <bound>)? ("is" <Proto> ("&" <Proto>)*)? ("," …)*`.
   * Scanned from the raw source (see {@link parseTypeParamClause}); a bound's
   * extent comes from the type subparser, with the clause's own names already
   * seeded. Returns `null` after diagnosing a malformed clause.
   */
  private consumeWhereClause(
    start: number
  ): { text: string; end: number } | null {
    const src = this.source;
    let pos = start + 'where'.length;
    const skipSpace = (): void => {
      while (pos < src.length && /\s/.test(src[pos])) pos += 1;
    };
    const fail = (): null => {
      this.error(['symbol-expected'], pos, Math.min(pos + 1, src.length));
      this.advanceToOffset(pos);
      return null;
    };

    for (;;) {
      skipSpace();
      const m = TYPE_IDENTIFIER.exec(src.slice(pos));
      if (m === null) return fail();
      pos += m[0].length;

      skipSpace();
      // A `:` starts a bound, but the `:` of `:=` does not: in
      // `f(x: T) -> T where T := x` the `:=` ends the definition head, as
      // `=` does in `where T = x`.
      if (src[pos] === ':' && src[pos + 1] !== '=') {
        pos += 1;
        try {
          // Extent only — the bound's MEANING is validated on the assembled
          // signature. `allowWhere` stays false (the default): a bound is a
          // ground type, and the clause's `,`-list must not be swallowed.
          const { end } = parseTypePrefix(src.slice(pos), this.typeResolver);
          pos += end;
        } catch (e) {
          const err = e as { position?: number; rawMessage?: string };
          const rel = typeof err.position === 'number' ? err.position : 0;
          const message =
            err.rawMessage ?? (e instanceof Error ? e.message : String(e));
          this.error(
            ['type-annotation-error', message],
            pos + rel,
            Math.min(pos + rel + 1, src.length)
          );
          this.advanceToOffset(pos);
          return null;
        }
      }

      // The protocol-conformance slot. Parsed so the clause's extent is
      // right; the conformance itself is checked by the engine at each call
      // site (protocols design P19), never here.
      skipSpace();
      if (/^is\b/.test(src.slice(pos))) {
        pos += 2;
        for (;;) {
          skipSpace();
          const proto = TYPE_IDENTIFIER.exec(src.slice(pos));
          if (proto === null) return fail();
          pos += proto[0].length;
          skipSpace();
          if (src[pos] !== '&') break;
          pos += 1;
        }
      }

      skipSpace();
      if (src[pos] !== ',') break;
      pos += 1;
    }

    const text = src.slice(start, pos).trimEnd();
    const end = start + text.length;
    this.advanceToOffset(end);
    return { text, end };
  }

  /** Whether the statement at the cursor is a math-style function definition
   * `f( … ) = …` or `f( … ) -> Type = …`: a bare symbol, an abutting `(`, its
   * matching `)`, then either `=` or an `-> Type =` return ascription (`:=`
   * is accepted everywhere `=` is, with the same meaning). An
   * effect specifier may precede the arrow (`f(x) random -> integer = …`) but
   * only WITH it: `f(x) random = 5` stays an expression. A lookahead only — it
   * consumes nothing.
   *
   * The head `At` is not a definition: `At(xs, k) := 5` is an assignment to a
   * list element, as `xs[k] := 5` is, and rebinds the list
   * (`elementAssignment()`). As a definition it would replace the library
   * function `At`, so that a later `[7, 8][2]` gives `5`. */
  private isMathFunctionDef(): boolean {
    if (this.current.type !== 'SYMBOL') return false;
    // The parenthesis in `not(x) = y` groups an operand of the comparison.
    if (this.current.text === 'At' || this.current.text === 'not') return false;
    const paren = this.peek(1);
    if (paren.type !== 'OPEN_PAREN' || paren.precededByWhitespace) return false;

    // Scan to the matching close paren (from the token after the symbol).
    let depth = 0;
    let i = this.pos + 1;
    for (; i < this.tokens.length; i++) {
      const t = this.tokens[i].type;
      if (t === 'OPEN_PAREN') depth += 1;
      else if (t === 'CLOSE_PAREN') {
        depth -= 1;
        if (depth === 0) break;
      } else if (t === 'EOF') return false;
    }
    // Skip an optional effect specifier: a run of bare effect words.
    let k = i + 1;
    while (
      this.tokens[k] !== undefined &&
      this.tokens[k].type === 'SYMBOL' &&
      SPECIFIER_WORDS.has(this.tokens[k].text)
    )
      k += 1;
    const after = this.tokens[k];
    if (after === undefined) return false;
    // The bare `=` form is claimed only WITHOUT a specifier: `f(x) random = 5`
    // is an expression (an invisible multiply), not a definition. `:=` is
    // claimed in every position where `=` is, so that the two spellings define
    // the same function, literal-pattern clauses (`f(0) := 1`) included.
    if (k === i + 1 && isDefinitionEquals(after)) return true;
    // Optional return type `-> Type =`: past `->`, scan for the `=` or `:=`
    // that ends the (type) prefix. Type spellings never contain a top-level
    // `=` or `:=`, so the first one at bracket depth 0 closes the definition
    // head.
    //
    // A line break ENDS the scan only when it happens at depth 0, where it is
    // a statement boundary: the head and its `=` must start on the same line,
    // so an `=` written on the line AFTER a complete head is not this
    // statement's. Inside a bracketed group a line break is mere layout, so a
    // return type whose field or element list spans lines still finds its `=`:
    //
    // ```
    // f(x) -> record{
    //   a: integer
    // } = {a: x}
    // ```
    //
    // Four kinds of group hold the depth open: parentheses, square brackets,
    // braces (all three arrive as their own token types) and ANGLE brackets,
    // which have no token type of their own and are counted by
    // `angleDepthAfter` — whose rules are what keep a spaced comparison
    // (`p(n) -> n < 3`) from opening a group that never closes and dragging
    // the scan onto later lines.
    if (after.type === 'OPERATOR' && after.text === '->') {
      let depth = 0;
      let angleDepth = 0;
      for (let j = k + 1; j < this.tokens.length; j++) {
        const t = this.tokens[j];
        if (t.type === 'EOF' || t.type === 'SEMICOLON') return false;
        // Tested BEFORE this token's own depth contribution, so the `}` or `>`
        // that closes a multi-line group may itself open the line.
        if (t.precededByLinebreak && depth === 0 && angleDepth === 0)
          return false;
        switch (t.type) {
          case 'OPEN_PAREN':
          case 'OPEN_BRACKET':
          case 'OPEN_BRACE':
            depth += 1;
            break;
          case 'CLOSE_PAREN':
          case 'CLOSE_BRACKET':
          case 'CLOSE_BRACE':
            if (depth === 0) return false;
            depth -= 1;
            break;
          case 'OPERATOR':
            angleDepth = this.angleDepthAfter(j, angleDepth);
            if (depth === 0 && angleDepth === 0 && isDefinitionEquals(t))
              return true;
            break;
        }
      }
    }
    return false;
  }

  /** Math-style `f(x) = expr` (or `f(x) := expr`) →
   * `["DefineFunction", "f", ["Function", expr, …params]]` (definition
   * statements accumulate clauses — see {@link parseFunctionDefinition}).
   * Typed params
   * (`f(x: integer) = …`) are carried inline as `["Typed", sym, type]`
   * parameters, and a return type (`f(x: integer) -> real = …`) is ascribed
   * onto the body as `["Typed", body, type]` (the engine normalizes it). Both
   * annotations are enforced by the engine's typed-function-literal machinery;
   * no `Declare` side-channel is needed.
   *
   * An **effect specifier** may sit between the parameter list and `->`
   * (`f(x) random -> integer = …`); the ascription then carries the FULL
   * signature instead of the bare return type — see
   * {@link definitionAscription}. */
  private parseMathFunctionDef(holdTok?: Token): MathJsonExpression | null {
    const nameTok = this.advance(); // SYMBOL
    this.harvest(nameTok);
    // A literal word cannot name a function (`Infinity(x) = …`); the
    // verbatim form still can.
    if (LITERAL_WORDS.has(nameTok.text))
      this.error(['reserved-word', nameTok.text], nameTok.start, nameTok.end);
    const nameNode = this.wrap(
      { sym: nameTok.text },
      nameTok.start,
      nameTok.end
    );

    // Phase 0 of the trailing-`where` binding strategy — see
    // {@link scanWhereClause}. This route has no `<T>` binder site (the
    // lookahead requires the `(` to abut the name), so the clause is the only
    // way to quantify a math-form definition.
    const whereScan = this.check('OPEN_PAREN')
      ? this.scanWhereClause(this.current.start)
      : null;
    const seedNames = whereScan?.names ?? [];
    const seeded = seedNames.filter((n) => !this.knownTypeNames.has(n));
    const outerTypeParamNames = this.typeParamNames;
    if (seedNames.length > 0) {
      for (const n of seedNames) this.knownTypeNames.add(n);
      this.typeParamNames = new Set(seedNames);
    }

    // Which parameters mention a quantified name (parallel to `params`).
    const quantified: boolean[] = [];
    const params = this.parseParameterList(
      seedNames.length > 0 ? quantified : undefined
    );
    // Taken NOW, before the right-hand side is parsed (it may hold a nested
    // definition, which resets the shared field).
    const markers = this.takeParamMarkers();

    // Optional effect specifier — supported here only WITH the arrow (the
    // lookahead does not claim `f(x) random = 5`).
    const rawSpec = this.parseEffectSpecifier();
    const spec = this.effectHalf(rawSpec);
    const algebraic = rawSpec?.algebraic ?? [];

    // Optional return type `-> Type` (ascribed onto the body below).
    let returnType: MathJsonExpression | null = null;
    if (this.check('OPERATOR') && this.current.text === '->') {
      this.advance(); // '->'
      returnType = this.parseHeldType();
    }

    // Phase 3 — the clause, always last. The bare `f(x) where T = …` spelling
    // is NOT claimed by the lookahead (as with a bare effect specifier), so
    // this only fires on the `-> Type where …` form.
    let where: WhereClause | undefined;
    // A clause that was written but did not parse — see
    // {@link parseFunctionDefinition}.
    let clauseFailed = false;
    if (
      whereScan !== null &&
      this.current.type === 'SYMBOL' &&
      this.current.text === 'where'
    ) {
      const consumed = this.consumeWhereClause(whereScan.start);
      if (consumed !== null)
        where = { ...whereScan, text: consumed.text, end: consumed.end };
      else clauseFailed = true;
    }

    if (seedNames.length > 0) {
      for (const n of seeded) this.knownTypeNames.delete(n);
      this.typeParamNames = outerTypeParamNames;
    }

    // A clause plus a LITERAL parameter is a generic multi-clause definition
    // (G2 rule 1) — out of scope; the clause is dropped after the rejection.
    if (where !== undefined && params.some(isLiteralParamNode)) {
      this.error(
        ['generic-clause-unsupported', nameTok.text],
        where.start,
        where.end
      );
      where = undefined;
    }

    const ascription = clauseFailed
      ? null
      : this.definitionAscription(
          params,
          spec,
          returnType,
          [],
          where !== undefined ? [where.start, where.end] : undefined,
          where?.text
        );

    // Erased lowering (§3.1), and the clause-rejection recovery that gates it
    // — see {@link parseFunctionDefinition}.
    const loweredParams =
      where !== undefined && !clauseFailed && ascription !== null
        ? params.map((p, i) =>
            quantified[i] === true ? eraseParameterAnnotation(p) : p
          )
        : params;

    if (!isDefinitionEquals(this.current)) {
      this.error(
        ['unexpected-symbol', this.current.text],
        this.current.start,
        this.current.end
      );
      return null;
    }
    this.advance(); // '=' or ':='
    // The right-hand side is a function body: a `break`/`continue` BOUNDARY.
    const rhs = this.inLoopContext(0, () => this.parseExpression(0));
    if (rhs === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }
    const end = this.outerEnd(rhs) ?? this.previousEnd();

    // A definition whose name is a function of a library, `Sin(x) := 5`, reads
    // as a new definition of that function, and a program cannot change the
    // library. It is the error `assignment-to-library-function`, as for the
    // LaTeX `\sin(x) \coloneq 5`, and the statement is `Nothing`, which
    // defines no function. The statement
    // `function Sin(x) { … }` defines a function of that name on purpose, and
    // a math-style definition after it is accepted (`functionNameScopes`): in
    // its block it adds to that function, and in a nested block it defines a
    // local function that hides it.
    if (
      this.isLibraryFunction?.(nameTok.text) === true &&
      !this.functionNameScopes.some((names) => names.has(nameTok.text))
    ) {
      const start = holdTok?.start ?? nameTok.start;
      this.error(['assignment-to-library-function', nameTok.text], start, end);
      return this.wrap({ sym: 'Nothing' }, start, end);
    }

    const ascribedBody =
      ascription !== null
        ? this.wrap(
            ['Typed', rhs, ascription] as MathJsonExpression[],
            this.outerStart(rhs) ?? nameTok.start,
            end
          )
        : rhs;

    const fnNode = this.wrap(
      functionLiteralNode(ascribedBody, loweredParams),
      nameTok.start,
      end
    );
    return this.wrap(
      [
        'DefineFunction',
        nameNode,
        fnNode,
        ...this.definitionAttributes(
          holdTok,
          nameTok.text,
          params,
          nameTok.start,
          end,
          {
            algebraic,
            specSpan:
              rawSpec !== null ? [rawSpec.start, rawSpec.end] : undefined,
            docTok: holdTok ?? nameTok,
            markers,
          }
        ),
      ] as MathJsonExpression[],
      holdTok?.start ?? nameTok.start,
      end
    );
  }

  /**
   * Collect a definition's **effect specifier**: the run of bare effect words
   * between the parameter list and `->` (`function roll(n) random -> integer`).
   * Returns `null` — consuming nothing — when the cursor is not on such a word,
   * which is exactly today's behavior for every existing definition.
   *
   * A word that is not in {@link EFFECT_SPECIFIER_WORDS} stops the run and is
   * left for the caller's `->` / `{` / `=` expectation to diagnose
   * (`function f(x) bogus { x }` keeps its `opening-bracket-expected` report).
   */
  private parseEffectSpecifier(): EffectSpecifier | null {
    if (
      this.current.type !== 'SYMBOL' ||
      !SPECIFIER_WORDS.has(this.current.text)
    )
      return null;

    const start = this.current.start;
    const words: string[] = [];
    const algebraic: string[] = [];
    let end = start;
    while (
      this.current.type === 'SYMBOL' &&
      SPECIFIER_WORDS.has(this.current.text)
    ) {
      const word = this.current.text;
      if (ALGEBRAIC_SPECIFIER_WORDS.has(word)) {
        if (algebraic.includes(word))
          this.error(
            ['duplicate-definition-attribute', word],
            this.current.start,
            this.current.end
          );
        else algebraic.push(word);
      } else words.push(word);
      end = this.current.end;
      this.advance();
    }
    return { words, algebraic, start, end };
  }

  /** The EFFECT half of a parsed specifier — what `definitionAscription`
   * consumes — or `null` when the slot held only algebraic words (or nothing),
   * so the ascription logic sees "no effect specifier" exactly as before. */
  private effectHalf(spec: EffectSpecifier | null): EffectSpecifier | null {
    return spec !== null && spec.words.length > 0 ? spec : null;
  }

  /**
   * The type node ascribed onto a definition's body.
   *
   * With no effect specifier this is the parsed return type — byte for byte
   * today's `["Typed", body, {str: returnType}]` ascription (or `null` for no
   * ascription at all).
   *
   * With a specifier the ascription carries the **full signature** (the
   * normative encoding of `docs/EFFECTS-MODEL.md`, "Epsil surface"):
   * parameter types from the parameter list, effects from the specifier slot,
   * and the return type — `unknown` when no `->` was given, the wide-result
   * convention that leaves the return inferred while still declaring the
   * effects (`function tick() scope { … }`).
   *
   * The full signature is ALSO assembled — with no effect run — whenever a
   * **type-parameter clause** is present (§3.2): a quantified signature has no
   * other spelling, and the trailing `where` clause the assembly appends is
   * what makes `T` a variable rather than an unknown type name. Either binder
   * spelling reaches this: the `<T>` clause as `typeParams` (rendered), the
   * trailing clause as `whereText` (the author's VERBATIM source).
   *
   * The signature is validated by the engine's type parser; a rejected
   * specifier (e.g. `pure random`, mutually exclusive in the type grammar) is
   * diagnosed on the specifier words and the definition falls back to the
   * no-specifier ascription. A rejected CLAUSE (an unused or result-only
   * variable, a duplicate, a non-ground bound, an `is` protocol slot — all of
   * them free from the type grammar's own declaration-time validation) falls
   * back to NO ascription: the plain return type would name a variable that is
   * no longer in scope.
   */
  private definitionAscription(
    params: MathJsonExpression[],
    spec: EffectSpecifier | null,
    returnType: MathJsonExpression | null,
    typeParams: readonly TypeParamDecl[] = [],
    clauseSpan?: [number, number],
    whereText?: string
  ): MathJsonExpression | null {
    const hasClause = typeParams.length > 0 || whereText !== undefined;
    if (spec === null && !hasClause) return returnType;

    const span: [number, number] =
      spec !== null ? [spec.start, spec.end] : (clauseSpan ?? [0, 0]);
    const retText =
      (returnType !== null ? stringValue(returnType) : null) ?? 'unknown';
    const sig = this.specifierSignature(
      params,
      spec,
      retText,
      typeParams,
      span,
      whereText
    );
    // Diagnosed; keep the plain ascription (but never a clause-dependent one).
    if (sig === null) return hasClause ? null : returnType;
    // The span covers every piece the signature was assembled from. Taken as
    // an extent rather than "clause start → return-type end": a TRAILING
    // `where` clause sits after the return type, so the naive pair inverts.
    const retEnd =
      (returnType !== null ? this.localEnd(returnType) : undefined) ?? span[1];
    const start = Math.min(clauseSpan?.[0] ?? span[0], span[0]);
    const end = Math.max(clauseSpan?.[1] ?? span[1], retEnd);
    return this.wrap({ str: sig }, start, end);
  }

  /**
   * Assemble and validate the full marker signature for an effect specifier,
   * or `null` after emitting a `type-annotation-error` spanning the specifier
   * words.
   *
   * Parameter names are cosmetic — the marker signature's argument list is a
   * mirror; the literal's parameter operands stay the parameters of record —
   * so a name that is not a plain identifier (or a named spelling the type
   * grammar rejects) falls back to an all-positional argument list rather than
   * failing the definition.
   *
   * The diagnostic spans `span` — the specifier tokens, or the type-parameter
   * clause when there is no specifier — rather than offset-shifting the type
   * parser's position (as `parseTypeAnnotation` does): the signature is
   * assembled, not a slice of the source, so its offsets do not map back.
   *
   * A clause is appended as a trailing `where` SUFFIX — always last, after the
   * effects slot and the return type, in every declaration spelling (the
   * clause-placement ruling of
   * `docs/TYPE-SYSTEM.md`). Either binder
   * supplies it: a `<T>` clause is RENDERED from `typeParams` (bounds verbatim
   * from the source), a trailing clause rides as `whereText`, the author's
   * verbatim `where …` slice. The result is SELF-CONTAINED — the clause
   * introduces its own names — so the validation below needs no seeding, and
   * the type grammar's declaration-time checks (unused variable, result-only
   * variable, non-ground bound, duplicate, the reserved `is` slot) come back
   * as parse-time diagnostics for free.
   */
  private specifierSignature(
    params: MathJsonExpression[],
    spec: EffectSpecifier | null,
    retText: string,
    typeParams: readonly TypeParamDecl[],
    span: [number, number],
    whereText?: string
  ): string | null {
    // A REST parameter has no positional slot in the marker: it stands for the
    // whole trailing run, so it leaves the argument list and comes back as the
    // variadic tail below. Spelling it as one ordinary `unknown` slot made the
    // marker claim a fixed arity — `function h<T>(x: T, ...rest) -> T { … }`
    // typed `h` as `(T, unknown) -> T where T`, so a one-argument call
    // reported a missing argument and a three-argument call an unexpected one.
    const hasRest = params.some((p) => operator(p) === 'Spread');
    // A parameter with a default value is listed with its type only
    // (`k: number`, not `k: number = 2`): the type language admits a default
    // only in a top-level signature, and an ascription is not one. The
    // literal's own `["Optional", param, default]` operand carries the
    // default, and its signature takes it from there.
    const parts = params
      .filter((p) => operator(p) !== 'Spread')
      .map((p) => {
        if (operator(p) === 'Optional') p = operand(p, 1) ?? p;
        if (operator(p) === 'Typed') {
          const t = operand(p, 2);
          return {
            name: symbol(operand(p, 1)),
            type:
              (t !== null ? (stringValue(t) ?? symbol(t)) : null) ?? 'unknown',
          };
        }
        return { name: symbol(p), type: 'unknown' };
      });

    const effects = spec !== null ? ` ${spec.words.join(' ')}` : '';
    const suffix =
      whereText !== undefined
        ? ` ${whereText}`
        : typeParams.length > 0
          ? ` where ${typeParams
              .map((d) => (d.bound !== null ? `${d.name}: ${d.bound}` : d.name))
              .join(', ')}`
          : '';
    // `any*` — the widest element type and an admissible empty tail, matching
    // what the rest parameter binds and what the literal's own arrow states
    // (`restParameterSignatureTail`, `boxed-expression/function-literal.ts`).
    const build = (named: boolean): string => {
      const args = parts.map((p) =>
        named && p.name !== null ? `${p.name}: ${p.type}` : p.type
      );
      if (hasRest) args.push('any*');
      return `(${args.join(', ')})${effects} -> ${retText}${suffix}`;
    };

    // A generated literal-parameter name must not leak into the marker
    // signature: fall back to the all-positional spelling.
    const nameable = parts.every(
      (p) =>
        p.name !== null &&
        PLAIN_IDENTIFIER.test(p.name) &&
        !isLiteralParamName(p.name)
    );
    const candidates = nameable ? [build(true), build(false)] : [build(false)];

    let message = '';
    for (const candidate of candidates) {
      try {
        parseType(candidate, this.typeResolver);
        return candidate;
      } catch (e) {
        const err = e as { rawMessage?: string };
        // Report the FIRST failure: it is the named spelling, the one that
        // mirrors what the author wrote.
        if (message === '')
          message =
            err.rawMessage ?? (e instanceof Error ? e.message : String(e));
      }
    }
    this.error(['type-annotation-error', message], span[0], span[1]);
    return null;
  }

  /** Parse a `( param, … )` parameter list. Each param is a symbol with an
   * optional `: Type` annotation. An annotated param is emitted as a typed
   * function-literal parameter `["Typed", sym, {str: type}]` (the engine's
   * native form); a bare param is the plain symbol node. The `Function` literal
   * built from these carries its parameter types inline, so no separate
   * signature side-channel is needed.
   *
   * A **literal parameter** (multi-clause definitions: `function f(0) = 1`) —
   * a number, string, or boolean literal in parameter position — lowers to an
   * anonymous value-typed parameter `["Typed", <generated>, {str: "<value>"}]`
   * where `<generated>` is a reserved-prefix name the body cannot reference
   * (see {@link parseLiteralParam}).
   *
   * When `quantified` is supplied (a `function f<T>(…)` head), one entry is
   * appended per parameter recording whether its annotation MENTIONS one of
   * the clause's type variables — the erased-lowering test of §3.1. The answer
   * comes from the type resolver itself (see {@link typeParamHits}), so
   * `list<T>` and `(T) -> real` count while a ground `tuple<Tx, real>` does
   * not. */
  private parseParameterList(quantified?: boolean[]): MathJsonExpression[] {
    const open = this.advance(); // '('
    this.brackets.push(open);
    this.pendingParamMarkers = { bind: [], hold: [] };

    const params: MathJsonExpression[] = [];
    const defaults: PendingParameterDefault[] = [];
    if (!this.check('CLOSE_PAREN')) {
      for (;;) {
        const tok = this.current;
        // `...rest` — a REST parameter. It binds one name to a tuple of every
        // argument from its own position onwards, so it is only meaningful as
        // the LAST parameter: anything written after it could never receive an
        // argument. Lowered to the engine's `["Spread", sym]` parameter
        // operand, the same node the mapsto form produces for
        // `(a, ...rest) => …`, so a named definition and a lambda agree.
        if (tok.type === 'OPERATOR' && tok.text === '...') {
          const dots = this.advance();
          const restTok = this.current;
          if (restTok.type !== 'SYMBOL' && restTok.type !== 'VERBATIM_SYMBOL') {
            this.error(['symbol-expected'], dots.start, restTok.end);
            this.recoverInBracket();
            break;
          }
          this.advance();
          this.harvest(restTok);
          const rname =
            restTok.type === 'VERBATIM_SYMBOL'
              ? (restTok.value ?? '')
              : restTok.text;
          if (isLiteralParamName(rname))
            this.error(['reserved-word', rname], restTok.start, restTok.end);
          const restNode = this.wrap(
            [
              'Spread',
              this.wrap({ sym: rname }, restTok.start, restTok.end),
            ] as MathJsonExpression[],
            dots.start,
            restTok.end
          );
          // A rest parameter states no type: its name is bound to a tuple the
          // CALL shapes, and the engine rejects an annotated one outright.
          if (this.check('OPERATOR') && this.current.text === ':') {
            this.error(['symbol-expected'], dots.start, restTok.end);
            this.recoverInBracket(true);
          }
          // Nothing after it, or only a trailing comma before the `)`: the
          // rest parameter is last, which is the only position it may take.
          if (!this.match('COMMA') || this.check('CLOSE_PAREN')) {
            params.push(restNode);
            quantified?.push(false);
            break;
          }
          // A parameter follows, so the rest parameter is not last. Report the
          // spread — it is the operand that has to move — and drop it, keeping
          // the parameters after it so the rest of the head still parses. This
          // is what the mapsto parameter list does for the same mistake.
          this.error(['symbol-expected'], dots.start, restTok.end);
          continue;
        }
        if (this.startsLiteralParam()) {
          const p = this.parseLiteralParam(params.length + 1);
          if (p === null) {
            this.recoverInBracket();
            break;
          }
          params.push(p);
          quantified?.push(false);
          if (!this.match('COMMA')) break;
          if (this.check('CLOSE_PAREN')) break; // trailing comma
          continue;
        }
        // `bind NAME` — a BOUND-VARIABLE parameter of a `hold` definition
        // (`hold mySum(body, bind i, n) = …`). `bind` is contextual: it is the
        // marker only when a plain symbol follows it inside a parameter list;
        // `f(bind)` and `f(bind: integer)` are ordinary parameters named
        // `bind`. `hold NAME` — a HELD parameter (`f(hold e, n) = …`): its
        // argument is bound unevaluated, and the other arguments are
        // evaluated. `hold` is contextual in the same way. The marked names
        // are handed to the enclosing definition through
        // `pendingParamMarkers` (`takeParamMarkers`); a protocol member
        // takes them too, to diagnose them — it has no attributes.
        let bound = false;
        let held = false;
        if (
          tok.type === 'SYMBOL' &&
          (tok.text === 'bind' || tok.text === 'hold') &&
          (this.peek(1).type === 'SYMBOL' ||
            this.peek(1).type === 'VERBATIM_SYMBOL') &&
          !this.peek(1).precededByLinebreak
        ) {
          this.advance(); // 'bind' or 'hold'
          if (tok.text === 'bind') bound = true;
          else held = true;
        }
        const nameTok = this.current;
        if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
          this.error(['symbol-expected'], nameTok.start, nameTok.end);
          this.recoverInBracket();
          break;
        }
        this.advance();
        this.harvest(nameTok);
        const pname =
          nameTok.type === 'VERBATIM_SYMBOL'
            ? (nameTok.value ?? '')
            : nameTok.text;
        if (bound) this.pendingParamMarkers.bind.push({ name: pname, tok });
        if (held) this.pendingParamMarkers.hold.push({ name: pname, tok });
        // The generated literal-parameter namespace is RESERVED: a
        // user-written parameter of that shape would be indistinguishable
        // from a generated one, and serialization/diagnostics would drop
        // its name.
        if (isLiteralParamName(pname))
          this.error(['reserved-word', pname], nameTok.start, nameTok.end);
        const symNode = this.wrap({ sym: pname }, nameTok.start, nameTok.end);

        // Optional `: Type` — an annotated param is a typed function-literal
        // parameter `["Typed", sym, {str: type}]`. Comma-delimited, so
        // `allowWhere` stays false (the default): the definition's OWN clause
        // trails the whole head, and a clause here would read the next
        // parameter as one of its `<var_decl>`s.
        if (this.check('OPERATOR') && this.current.text === ':') {
          const hits = quantified !== undefined ? new Set<string>() : null;
          const outerHits = this.typeParamHits;
          this.typeParamHits = hits;
          const annotation = this.parseTypeAnnotation({ declaration: true });
          this.typeParamHits = outerHits;
          if (annotation !== null)
            params.push(
              this.wrap(
                ['Typed', symNode, annotation.node] as MathJsonExpression[],
                tok.start,
                annotation.end
              )
            );
          else {
            // Diagnosed; the cursor is still at the malformed type. Resync to
            // the next `,` or the `)` so the remaining parameters parse; the
            // parameter itself survives untyped.
            this.recoverInBracket(true);
            params.push(symNode);
          }
          quantified?.push((hits?.size ?? 0) > 0);
        } else {
          params.push(symNode);
          quantified?.push(false);
        }

        // Optional `= default` — a DEFAULT VALUE, which makes the parameter
        // optional. The default is parsed as an ordinary expression, so that
        // a default that is not a literal (`k = x + 1`) is consumed whole and
        // diagnosed once; it is checked when the whole list is known, because
        // a default may not name a parameter written after it either.
        if (this.check('OPERATOR') && this.current.text === '=') {
          const eq = this.advance();
          const value = this.parseExpression(0);
          if (value === null) {
            this.error(['expression-expected'], eq.start, eq.end);
            this.recoverInBracket(true);
          } else
            defaults.push({
              index: params.length - 1,
              value,
              ...(bound ? { bound: true } : {}),
            });
        }

        if (!this.match('COMMA')) break;
        if (this.check('CLOSE_PAREN')) break; // trailing comma
      }
    }

    this.brackets.pop();

    if (this.check('CLOSE_PAREN')) this.advance();
    else this.error(['closing-bracket-expected', ')'], open.start, open.end);

    if (defaults.length > 0) this.applyParameterDefaults(params, defaults);

    return params;
  }

  /**
   * Check the default values written in a parameter list and wrap each
   * parameter that has a valid one as `["Optional", param, default]`, the
   * engine's spelling of a parameter with a default value. `defaults` gives,
   * for each default, the index of its parameter in `params` and the parsed
   * default expression. A parameter whose default is refused stays a
   * parameter without a default, after a `default-value-invalid` diagnostic
   * on the default.
   *
   * A default is a constant: a number literal (with an optional sign), a
   * string without interpolation, `true`, `false`, the empty list `[]`, the
   * empty dictionary `{}`, or a constant symbol (a
   * library constant, a `const` or another symbol declared constant, or a
   * symbol that the parameter type lists). The value
   * is checked against the parameter type, and a symbol for being
   * constant, when the function is defined, by the engine. Refused here:
   * - any other expression: the type language that stores a default in a
   *   signature has no spelling for it;
   * - a symbol that names a parameter of the same list;
   * - `Nothing` and `Missing`: `Nothing` is the value of an empty block, not
   *   an argument value, and `Missing` is a result only, not a value that a
   *   call supplies;
   * - a default in a parameter list that has a rest parameter: a call that
   *   leaves out an argument would not know which parameter it leaves out;
   * - a default on a `bind` parameter of a `hold` definition: the parameter
   *   names a variable that the caller writes;
   * - a default in a parameter list that has a literal parameter
   *   (`function f(0, k = 2)`): such a list is a clause of a multi-clause
   *   function, and a default in a multi-clause function is not supported
   *   yet, because the clause that receives a call is not always known when
   *   the call is filled in.
   *
   * The design is in `docs/plans/2026-10-31-parameter-default-values.md`
   * (R1, R7 and R9).
   */
  private applyParameterDefaults(
    params: MathJsonExpression[],
    defaults: readonly PendingParameterDefault[]
  ): void {
    const names = new Set<string>();
    for (const p of params) collectParamNames(p, names);
    const clause = params.some(isLiteralParamNode);
    const rest = params.some((p) => fnOps(p)?.[0] === 'Spread');
    for (const { index, value, bound } of defaults) {
      const param = params[index];
      if (param === undefined) continue;
      const lowered = clause
        ? {
            reason:
              'a default value in an overloaded signature is not supported yet',
          }
        : rest
          ? {
              reason:
                'a function with a rest parameter has no default values: drop the default or the rest parameter',
            }
          : bound
            ? {
                reason:
                  'a `bind` parameter of a `hold` definition cannot have a default value',
              }
            : lowerParameterDefault(value, names);
      if ('reason' in lowered) {
        const o = nodeOffsets(value);
        this.error(
          ['default-value-invalid', lowered.reason],
          o ? o[0] - this.baseOffset : 0,
          o ? o[1] - this.baseOffset : 0
        );
        continue;
      }
      params[index] = this.wrap(
        ['Optional', param, lowered.value] as MathJsonExpression[],
        this.localStart(param) ?? 0,
        this.localEnd(value) ?? this.localEnd(param) ?? 0
      );
    }
  }

  /** Whether the current token begins a **literal parameter**: a number
   * (optionally signed), a string, or a boolean literal in parameter
   * position. `Infinity` and `NaN` count: they are numeric LITERALS in
   * expression position (see {@link parseSymbol}), so the literal reading
   * is the consistent one — unlike an ordinary constant name (`Pi`), which
   * is a symbol everywhere and stays a parameter name. */
  private startsLiteralParam(): boolean {
    const tok = this.current;
    if (tok.type === 'NUMBER' || tok.type === 'STRING') return true;
    if (
      tok.type === 'OPERATOR' &&
      (tok.text === '-' || tok.text === '+') &&
      (this.peek(1).type === 'NUMBER' ||
        (this.peek(1).type === 'SYMBOL' &&
          (this.peek(1).text === 'Infinity' || this.peek(1).text === 'oo')))
    )
      return true;
    return (
      tok.type === 'SYMBOL' &&
      (tok.text === 'true' ||
        tok.text === 'false' ||
        tok.text === 'Infinity' ||
        tok.text === 'oo' ||
        tok.text === 'NaN' ||
        tok.text === 'Indeterminate')
    );
  }

  /** Parse one literal parameter (`0`, `-1.5`, `"yes"`, `true`) and lower it
   * to an anonymous value-typed parameter
   * `["Typed", "literalParam_<position>", {str: "<value-type>"}]` — the §4.5
   * pinned encoding of the function-polymorphism design. The generated name
   * (1-based parameter position, reserved prefix) never surfaces: clause
   * identity uses parameter TYPES, and serialization renders the literal
   * spelling back. Returns `null` (diagnosed) for a literal that has no
   * value-type spelling — an interpolated string. */
  private parseLiteralParam(position: number): MathJsonExpression | null {
    const start = this.current.start;
    let negative = false;
    if (this.current.type === 'OPERATOR') {
      negative = this.current.text === '-';
      this.advance(); // '-' / '+'
    }
    const tok = this.advance();
    this.harvest(tok);

    let typeText: string;
    if (tok.type === 'NUMBER') {
      typeText = numberPayload(tok.text, negative);
    } else if (
      tok.type === 'SYMBOL' &&
      (tok.text === 'Infinity' || tok.text === 'oo')
    ) {
      // The type grammar spells the infinity value types `oo` / `-oo`.
      typeText = negative ? '-oo' : 'oo';
    } else if (
      tok.type === 'SYMBOL' &&
      (tok.text === 'NaN' || tok.text === 'Indeterminate')
    ) {
      // The NaN value type admits exactly NaN (amended D1 — "match only
      // themselves", like the infinities). The spelling must be the
      // CAPITALIZED `NaN`: the type grammar reads the lowercase `nan` as the
      // name of the not-a-number PRIMITIVE type, which admits NaN as a member
      // of a tier rather than as the literal a clause dispatches on.
      // `Indeterminate` is an input spelling of `NaN`.
      typeText = 'NaN';
    } else if (tok.type === 'STRING') {
      // Only a plain string is a literal — an interpolation hole is an
      // expression, and expressions are not parameters.
      const parts = tok.parts ?? [''];
      if (parts.some((p) => typeof p !== 'string')) {
        this.error(['literal-expected'], tok.start, tok.end);
        return null;
      }
      const cooked = parts.join('');
      typeText = `"${cooked.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    } else {
      // SYMBOL `true` / `false` (guaranteed by `startsLiteralParam`).
      typeText = tok.text;
    }

    return this.wrap(
      [
        'Typed',
        this.wrap(
          { sym: `${LITERAL_PARAM_PREFIX}${position}` },
          start,
          tok.end
        ),
        this.wrap({ str: typeText }, start, tok.end),
      ] as MathJsonExpression[],
      start,
      tok.end
    );
  }

  /** Consume a `Type` starting at the current token (a return type after
   * `->`). Returns the held `{str: type}` node (to be ascribed onto the
   * function body as `["Typed", body, {str: type}]`), or `null` on a malformed
   * type (the following `{` / `=` expectation reports the problem).
   *
   * `allowWhere` stays false (the default): a trailing clause quantifies the
   * whole assembled signature, not the return type, so it is left for the
   * definition parser to consume (see {@link consumeWhereClause}).
   *
   * `options.blockFollows` says the caller REQUIRES a `{ … }` body after the
   * type (with at most a `where` clause in between) — true of a `function`
   * declaration, false of the math form `f(x) -> T = expr`. It is what tells
   * the type parser that the `{` after a bare `record`/`object` return type
   * opens the body rather than a field list, so `function f() -> record { … }`
   * keeps its body (see `startsFieldList` in `src/common/type/parser.ts`). */
  private parseHeldType(options?: {
    blockFollows?: boolean;
  }): MathJsonExpression | null {
    const start = this.current.start;
    try {
      const { end } = parseTypePrefix(
        this.source.slice(start),
        this.typeResolver,
        undefined,
        { blockFollows: options?.blockFollows ?? false }
      );
      const typeString = this.source.slice(start, start + end).trim();
      this.advanceToOffset(start + end);
      return this.wrap({ str: typeString }, start, start + end);
    } catch {
      // A malformed return type: leave the cursor; the following
      // `{` / `=` expectation reports the problem.
      return null;
    }
  }

  /**
   * A bare type annotation in target position (no `let`/`const` keyword): a
   * target symbol immediately followed by an `OPERATOR` token whose text is
   * `:`. A type annotation *implies a declaration* (Phase 4 reconciliation), so
   * this emits the same (non-const) `Declare` shape as a keyword declaration:
   *   - `x: T`        →  `["Declare", "x", {str: "T"}]`
   *   - `x: T = expr` →  `["Declare", "x", {str: "T"}, ["Dictionary",
   *                         ["KeyValuePair", value, expr]]]`
   *
   * where `"T"` is the (trimmed) source text of the annotation type. Returns
   * `undefined` when the current position is *not* an annotation (the caller
   * falls back to an expression), or `null` on a malformed type (already
   * recovered).
   */
  private tryParseAnnotation(): MathJsonExpression | null | undefined {
    const target = this.current;
    if (target.type !== 'SYMBOL' && target.type !== 'VERBATIM_SYMBOL')
      return undefined;
    const colon = this.peek(1);
    if (colon.type !== 'OPERATOR' || colon.text !== ':') return undefined;

    // Commit to an annotation (a declaration).
    this.advance(); // the target symbol
    this.harvest(target);
    const name =
      target.type === 'VERBATIM_SYMBOL' ? (target.value ?? '') : target.text;
    // An annotation implies a declaration: a literal word cannot be its
    // target (`oo: number = 5`); the verbatim form still can.
    if (target.type === 'SYMBOL' && LITERAL_WORDS.has(name))
      this.error(['reserved-word', name], target.start, target.end);
    const nameNode = this.wrap({ sym: name }, target.start, target.end);

    // The cursor is now on the `:`; `finishDeclaration` parses the type and an
    // optional initializer, building the (non-const) `Declare` node.
    return this.finishDeclaration(false, target.start, nameNode);
  }

  /**
   * Parse a `: Type` annotation starting at the current `:` OPERATOR token. The
   * type is parsed by the engine's `common/type` prefix subparser, then parsing
   * resumes in Epsil just past the type. Returns the held `{str}` type node and
   * its end offset, or `null` on a malformed type (after emitting a
   * `type-annotation-error` diagnostic). On `null` the cursor is left AT the
   * offending token: the caller resynchronizes, since the right resync unit
   * depends on the context (a statement boundary for a declaration, the next
   * `,`/closer for a parameter or pattern list).
   *
   * `options.allowWhere` — see {@link parseTypeBody}.
   */
  private parseTypeAnnotation(options?: {
    allowWhere?: boolean;
    declaration?: boolean;
  }): {
    node: MathJsonExpression;
    end: number;
    type: Type;
  } | null {
    const colonTok = this.advance(); // ':'
    const result = this.parseTypeBody(colonTok.end, options);
    // The declared type of a variable or a parameter may not name the marker
    // `missing`: `Missing` is a result only (`declaredTypeNamesMissing()`).
    // A pattern annotation is a type test, not a declaration, and is not
    // checked.
    if (
      result !== null &&
      options?.declaration === true &&
      declaredTypeNamesMissing(result.type)
    ) {
      this.error(
        ['type-annotation-error', DECLARED_MISSING_MESSAGE],
        colonTok.end,
        result.end
      );
      return null;
    }
    return result;
  }

  /** Parse a type starting at the (local) source offset `typeSourceStart` —
   * the raw text after a `:` annotation marker or a `type name =` head. The
   * type is parsed by the engine's `common/type` prefix subparser (with this
   * parser's known-type-name resolver), then parsing resumes in Epsil just
   * past the type. Returns the held `{str}` type node and its end offset, or
   * `null` on a malformed type (after emitting a `type-annotation-error`
   * diagnostic). Recovery is the CALLER's: on `null` the cursor is left at the
   * offending token, un-advanced (see {@link parseTypeAnnotation}).
   *
   * `options.allowWhere` (default `false`) admits a trailing `where` clause —
   * pass `true` only where the annotation is the WHOLE type (a standalone
   * `let f: <type> = …` declaration, a `type name = <type>` body). Everywhere
   * else the clause belongs to an enclosing construct, or — in a
   * comma-delimited list — its own `,`-separated declarations would swallow
   * the next parameter, so a clause there is diagnosed AT the `where` (see
   * {@link misplacedWhereClause}). */
  private parseTypeBody(
    typeSourceStart: number,
    options?: { allowWhere?: boolean; allowObjectType?: boolean }
  ): {
    node: MathJsonExpression;
    end: number;
    type: Type;
  } | null {
    const allowWhere = options?.allowWhere ?? false;
    let typeEnd: number;
    let typeString: string;
    let type: Type;
    try {
      const parsed = parseTypePrefix(
        this.source.slice(typeSourceStart),
        this.typeResolver,
        undefined,
        { allowWhere, allowObjectType: options?.allowObjectType }
      );
      // The type parsed, but a clause this context does not admit follows it.
      if (
        !allowWhere &&
        this.misplacedWhereClause(typeSourceStart, typeSourceStart + parsed.end)
      )
        return null;
      type = parsed.type;
      typeEnd = typeSourceStart + parsed.end;
      typeString = this.source.slice(typeSourceStart, typeEnd).trim();
      this.advanceToOffset(typeEnd);
    } catch (e) {
      // A type that parses only WITH a clause fails here on the variable the
      // clause would have bound (`(T) -> T where T` reports `Unknown type
      // "T"`). Report the misplaced clause instead — that is the real problem.
      if (!allowWhere && this.misplacedWhereClause(typeSourceStart))
        return null;
      const err = e as { position?: number; rawMessage?: string };
      const rel = typeof err.position === 'number' ? err.position : 0;
      const message =
        err.rawMessage ?? (e instanceof Error ? e.message : String(e));
      const errStart = typeSourceStart + rel;
      // Offset-shift the type error to the absolute Epsil position. Use the
      // token at that offset (if any) for the diagnostic's end.
      let errEnd = errStart + 1;
      const errTok = this.firstTokenAtOrAfter(errStart);
      if (errTok !== undefined) errEnd = Math.max(errTok.end, errStart + 1);
      // A PROTOCOL name in type position gets its own diagnostic, pointing at
      // the constrained-variable spelling rather than reporting an unknown type.
      const protocol = protocolInTypePosition(e);
      if (protocol !== null) {
        this.error(
          ['protocol-in-type-position', protocol],
          errStart,
          Math.max(errEnd, errStart + 1)
        );
        return null;
      }
      // An `object{…}` layout outside a named type's definition: the type
      // parser codes the refusal, so the author gets the rule by name rather
      // than a generic type-annotation failure.
      if ((e as { code?: string }).code === 'object-type-not-inline') {
        this.error(
          ['object-type-not-inline'],
          errStart,
          Math.max(errEnd, errStart + 1)
        );
        return null;
      }
      this.error(['type-annotation-error', message], errStart, errEnd);
      return null;
    }

    const node = this.wrap({ str: typeString }, typeSourceStart, typeEnd);
    return { node, end: typeEnd, type };
  }

  /**
   * Diagnose a `where` clause in an annotation position that cannot carry one
   * (every comma-delimited context — a parameter, a pattern, a mapsto
   * parameter — plus the `is` operator's compound operand). Returns `true`
   * when a clause was found and reported.
   *
   * Two entry points, because the clause shows up differently on each:
   *
   *  - with `consumedEnd`, the type PARSED (`(integer) -> integer where T`)
   *    and the clause is the `where` word just past it. Left unreported, the
   *    enclosing list would stop at the `where` and blame its own missing
   *    `,`/`)`, and the clause's `,`-separated declarations would read the
   *    next parameter as a `<var_decl>`.
   *  - without it, the type FAILED — `(T) -> T where T` reports `Unknown type
   *    "T"`, since `T` is only a variable once the clause is admitted. A
   *    re-parse that admits the clause tells us the clause is the real
   *    problem, and where it starts.
   */
  private misplacedWhereClause(
    typeSourceStart: number,
    consumedEnd?: number
  ): boolean {
    const src = this.source;
    let at: number | null = null;
    if (consumedEnd !== undefined) {
      let pos = consumedEnd;
      while (pos < src.length && /\s/.test(src[pos])) pos += 1;
      if (/^where\b/.test(src.slice(pos))) at = pos;
    } else {
      try {
        const { end } = parseTypePrefix(
          src.slice(typeSourceStart),
          this.typeResolver,
          undefined,
          { allowWhere: true }
        );
        // The TRAILING clause is the one that was rejected; a nested one is
        // parenthesized and already legal.
        for (const m of src
          .slice(typeSourceStart, typeSourceStart + end)
          .matchAll(/\bwhere\b/g))
          at = typeSourceStart + m.index;
      } catch {
        at = null;
      }
    }
    if (at === null) return false;
    this.error(
      ['type-annotation-error', NESTED_WHERE_CLAUSE_MESSAGE],
      at,
      Math.min(at + 'where'.length, src.length)
    );
    return true;
  }

  /** Advance the token cursor until the current token starts at or past the
   * (local) `offset`. Used to resume Epsil parsing after a type subparse
   * consumed a prefix of the raw source. */
  private advanceToOffset(offset: number): void {
    while (this.current.type !== 'EOF' && this.current.start < offset) {
      const t = this.current;
      // An operator token that the end of a type cuts in two: in
      // `let xs: list<real>=[]` the lexer reads `>=` as one token, and the
      // type ends after its `>`. The rest (`=`) is the next token. (Only a
      // rest that starts with `=`: the `?` of `list<real>?` is the type's.)
      if (
        t.type === 'OPERATOR' &&
        t.end > offset &&
        t.text[offset - t.start] === '='
      ) {
        this.tokens[this.pos] = {
          ...t,
          text: t.text.slice(offset - t.start),
          start: offset,
          precededByWhitespace: false,
          precededByLinebreak: false,
        };
        return;
      }
      this.advance();
    }
  }

  /** Emit exactly one diagnostic for an unexpected token. The end of the
   * input (`[1,`, `f(`) is a missing expression, not a symbol. */
  private reportUnexpected(token: Token): void {
    if (token.diagnostics && token.diagnostics.length > 0) {
      this.harvest(token);
    } else if (token.type === 'EOF') {
      this.error(['expression-expected'], token.start, token.end);
    } else {
      this.error(['unexpected-symbol', token.text], token.start, token.end);
    }
  }

  /** Skip the offending token, then continue to the next statement boundary. */
  private recoverAtTopLevel(): void {
    this.advance(); // the offending token
    while (
      this.current.type !== 'EOF' &&
      this.current.type !== 'SEMICOLON' &&
      !this.current.precededByLinebreak
    ) {
      this.advance();
    }
    if (this.current.type === 'SEMICOLON') this.advance();
  }

  /** Resynchronize at the end of a malformed statement whose diagnostic has
   * already been emitted, and record that fact (see {@link
   * statementRecovered}) so the statement loop does not recover a SECOND time
   * — which would skip the statement that follows. Unlike {@link
   * recoverAtTopLevel} the current token is not consumed unconditionally (the
   * cursor may already be past the error), and an UNMATCHED `}` stops the skip
   * so a statement inside a block never eats the block's closing brace.
   *
   * "Unmatched" is what makes the skip work over a brace-delimited region the
   * statement itself opened — a `record{…}` / `object{…}` type annotation or a
   * `{…}` literal. Without the depth count the skip would stop at that
   * region's own closing brace and the statement loop would report it a second
   * time (`let x: object{id: string} = 1`, whose real diagnostic is
   * `object-type-not-inline`, would also report an unexpected `}`). */
  private recoverAtStatementBoundary(): void {
    let braceDepth = 0;
    while (
      this.current.type !== 'EOF' &&
      this.current.type !== 'SEMICOLON' &&
      !(this.current.type === 'CLOSE_BRACE' && braceDepth === 0) &&
      !this.current.precededByLinebreak
    ) {
      if (this.current.type === 'OPEN_BRACE') braceDepth += 1;
      else if (this.current.type === 'CLOSE_BRACE') braceDepth -= 1;
      this.advance();
    }
    if (this.current.type === 'SEMICOLON') this.advance();
    this.statementRecovered = true;
  }

  /**
   * Consume a statement separator after a statement, or diagnose its absence.
   *
   * Statements are separated by an explicit `;` or by a linebreak
   * (`precededByLinebreak`). Two full expressions on one line with no separator
   * are a diagnostic (language-review §2.5) — there is no silent
   * `Block`-juxtaposition. The offending region is skipped by the top-level
   * recovery so exactly one diagnostic is reported.
   */
  private expectStatementSeparator(): void {
    while (this.consumeOtherLanguageTail());
    if (this.check('SEMICOLON')) {
      this.advance();
      return;
    }
    if (this.current.type === 'EOF' || this.current.precededByLinebreak) return;

    // A second expression on the same line with no separator.
    this.error(
      ['unexpected-symbol', this.current.text],
      this.current.start,
      this.current.end
    );
    this.recoverAtTopLevel();
  }

  //
  // ─── Expression (precedence climbing) ─────────────────────────────────────
  //

  /**
   * Parse an expression whose operators all bind at least as tightly as
   * `minPrecedence`. Returns `null` if no primary can be parsed.
   */
  private parseExpression(
    minPrecedence: number,
    dictionaryKey = false
  ): MathJsonExpression | null {
    this.expressionNesting += 1;
    try {
      if (this.expressionNesting > MAX_EXPRESSION_NESTING) {
        this.error(
          ['expression-nesting-limit', MAX_EXPRESSION_NESTING],
          this.current.start,
          this.current.end
        );
        throw EXPRESSION_NESTING_ABORT;
      }
      return this.parseExpressionAtDepth(minPrecedence, dictionaryKey);
    } finally {
      this.expressionNesting -= 1;
    }
  }

  private parseExpressionAtDepth(
    minPrecedence: number,
    dictionaryKey: boolean
  ): MathJsonExpression | null {
    // CONSUME the statement-position flag: only this call may read a bare `=`
    // as an assignment, and every nested `parseExpression` — including the one
    // that parses this expression's own right operand — sees it cleared.
    const atStatement = this.assignPosition;
    this.assignPosition = false;

    let left = this.parseUnary();
    if (left === null) return null;

    for (;;) {
      // Postfix operators (`!` Factorial). They bind tighter than any infix
      // operator and must abut their operand (see the whitespace rule above),
      // so they are consumed before `peekInfix`. `x!` → `["Factorial", x]`.
      const post = this.peekPostfix();
      if (post !== null && post.precedence >= minPrecedence) {
        const start = this.outerStart(left) ?? this.current.start;
        const opTok = this.advance(); // the postfix operator token
        left = this.wrap(
          [post.name, left] as MathJsonExpression[],
          start,
          opTok.end
        );
        continue;
      }

      // A superscript run is the operand's exponent (`x¹⁰` → `["Power", x,
      // 10]`, `xⁿ⁺¹` → `["Power", x, ["Add", n, 1]]`); a subscript run that
      // did not join a symbol (see the lexer: `xₙ` IS the symbol `x_n`) is
      // its subscript (`xₖ₊₁` → `["Subscript", x, ["Add", k, 1]]`). Like
      // the factorial, a script must abut its operand; `x ²` ends the
      // expression at `x`, and the stray script is diagnosed as a statement
      // that begins with nothing.
      if (
        (this.current.type === 'SUPERSCRIPT' ||
          this.current.type === 'SUBSCRIPT') &&
        !this.current.precededByWhitespace &&
        SCRIPT_PRECEDENCE >= minPrecedence
      ) {
        const scriptTok = this.advance();
        const script = this.parseScript(scriptTok);
        if (script === null) break;
        const start = this.outerStart(left) ?? scriptTok.start;
        const base = left;
        left = this.wrap(
          [
            scriptTok.type === 'SUPERSCRIPT' ? 'Power' : 'Subscript',
            base,
            script,
          ] as MathJsonExpression[],
          start,
          scriptTok.end
        );
        if (
          scriptTok.type === 'SUPERSCRIPT' &&
          (isNumberNode(base) || this.glyphCoefficients.has(base))
        )
          this.glyphCoefficients.add(left);
        continue;
      }

      // Conditional expression: `a if cond else b` → `["If", cond, a, b]`.
      // A word-spelled TERNARY, so it is recognized here rather than through
      // the shared operator table (`peekInfix` never claims `if`).
      //
      // The `if` must be on the SAME LINE as `a`: a linebreak is a statement
      // separator (see "Statement sequencing" above), so an `if` that starts a
      // line is a new `if`-statement, never a conditional tail. Without this
      // guard, `let y = 3` followed by `if c { … }` on the next line would
      // glue into `3 if c …` and then fail on the `{`.
      if (
        CONDITIONAL_PRECEDENCE >= minPrecedence &&
        this.check('SYMBOL') &&
        this.current.text === 'if' &&
        !this.current.precededByLinebreak
      ) {
        const conditional = this.parseConditionalTail(left);
        if (conditional === null) break;
        left = conditional;
        continue;
      }

      // `x is integer` — the dynamic type test. Also recognized here rather
      // than through the operator table, because its right operand is a TYPE:
      // the type subparser consumes it, so `x is intger` is a parse-time
      // diagnostic instead of a comparison against an undeclared symbol.
      //
      // `is` is a CONTEXTUAL word, not a reserved one: it is claimed only in
      // infix position after an operand, so `let is = 5` and `f(is)` remain
      // legal.
      //
      // For the same reason it must be on the SAME LINE as its left operand,
      // exactly like the conditional `if` above. A linebreak is a statement
      // separator, and `is` is still spellable as an ordinary identifier, so
      // an `is` starting a line is a new statement reading that variable —
      // without this guard, `x` followed by `is + 1` on the next line is
      // swallowed as a type test and diagnosed.
      if (
        TYPE_TEST_PRECEDENCE >= minPrecedence &&
        this.check('SYMBOL') &&
        this.current.text === 'is' &&
        !this.current.precededByLinebreak
      ) {
        const kw = this.advance();
        const next = this.current;
        const negative =
          next.type === 'SYMBOL' &&
          next.text === 'not' &&
          !next.precededByLinebreak;
        const test = this.parseTypeTestTail(
          left,
          negative ? this.advance() : kw
        );
        if (test === null) break;
        left = negative
          ? this.wrap(
              ['Not', test],
              this.outerStart(left) ?? kw.start,
              this.previousEnd()
            )
          : test;
        continue;
      }

      // At the TOP LEVEL of a `match` case body, a linebreak ends the body —
      // the next line is a new case, which may well START with an operator
      // (a pinned pattern `== lim => …`, an or-alternative). Continuing the
      // expression across the break would swallow the next case's pattern
      // (`1 => "one"` then `== lim => …` fused into `"one" == lim`).
      // Parenthesized subexpressions are deeper in `this.brackets`, so they
      // keep the ordinary leading-operator continuation.
      if (
        this.current.precededByLinebreak &&
        this.matchBodyStops.length > 0 &&
        this.matchBodyStops[this.matchBodyStops.length - 1] ===
          this.brackets.length
      )
        break;

      const op = this.peekInfix();
      // Recover an old dictionary separator before the infix pair operator
      // consumes its value. Nested expressions keep the ordinary pair syntax.
      if (dictionaryKey && op?.def.name === 'KeyValuePair') break;
      if (op === null) {
        // Invisible multiplication: a number literal immediately followed (no
        // whitespace) by a token that begins a primary (`2x`, `2(x+1)`). Binds
        // at `Multiply` precedence, so `^` stays tighter (`3x^3` is
        // `3·(x^3)`).
        //
        // It is also read in the RIGHT operand of an explicit `*` or `/`,
        // which is parsed one level above `Multiply` (left associativity):
        // `a * 2n` is `a·(2n)` and `a / 2n` is `a/(2n)`. Refusing it there
        // parsed `a * 2n` as `a * 2` and reported the `n` as an unexpected
        // symbol, and the serializer writes `a * 2x` for that product. The
        // right operand of `^` binds tighter still, so `2^2x` stays a
        // diagnostic.
        if (
          this.startsInvisibleMultiply(left) &&
          MULTIPLY_PRECEDENCE + 1 >= minPrecedence
        ) {
          // The right factor is parsed one level above the `*`/`/` right
          // operand, so an invisible multiplication inside it does not start
          // a nested product: `2√3x` stays the left-nested `(2·√3)·x` chain.
          // No operator has that precedence, so it binds the same operators.
          const right = this.parseExpression(MULTIPLY_PRECEDENCE + 2);
          if (right === null) break;
          const start = this.outerStart(left) ?? 0;
          const end = this.outerEnd(right) ?? this.previousEnd();
          left = this.wrap(
            ['Multiply', left, right] as MathJsonExpression[],
            start,
            end
          );
          // A product whose right factor is a glyph coefficient is itself
          // one, so the chain continues: `2√3x` is `2·√3·x`. A bare number
          // right factor does not qualify — `2(3)x` keeps its diagnostic.
          if (this.glyphCoefficients.has(right))
            this.glyphCoefficients.add(left);
          continue;
        }
        break;
      }
      // Resolve a bare `=` to the spelling it actually means BEFORE the
      // precedence test, because the two readings bind differently: `Assign`
      // is the loosest operator (10) so it takes the whole right-hand side,
      // while `Equal` is relational (60) so `if x = 5 && y` groups as
      // `(x = 5) && y`. From here on `def` is the resolved row, so the node
      // built below — and its n-ary relational chaining — is identical to one
      // written with `:=` or `==`.
      const asAssign =
        op.def.name === 'AssignOrEqual' &&
        atStatement &&
        minPrecedence === 0 &&
        isBindingTarget(left) &&
        this.startsWithSymbolToken(left) &&
        !this.isLiteralWordNode(left);
      // `(a, b) = (b, a)` — a destructuring assignment written with a bare
      // `=`. A parenthesized left side is not a binding target, so this
      // resolved to a COMPARISON of two tuples whose result is discarded:
      // the swap silently does nothing. Diagnosed only for a left side
      // shaped exactly like a destructuring pattern (bare symbols, `_`,
      // nested tuples), so a genuine tuple equation — `(x, y) = f(t)` with
      // computed components — stays silent.
      if (
        op.def.name === 'AssignOrEqual' &&
        atStatement &&
        minPrecedence === 0 &&
        !asAssign &&
        isDestructuringPatternShape(left)
      )
        this.error(
          ['destructuring-bare-equal'],
          this.localStart(left) ?? 0,
          this.localEnd(left) ?? this.previousEnd()
        );

      const def =
        op.def.name === 'AssignOrEqual'
          ? asAssign
            ? ASSIGN_OPERATOR
            : EQUAL_OPERATOR
          : op.def;

      if (def.precedence < minPrecedence) break;

      // A `=>` that belongs to an enclosing `match` case ends the expression:
      // it is the case arrow, not a lambda arrow. See `mapstoStops`.
      if (def.name === 'MapsTo' && this.atMapstoStop()) break;

      if (op.asymmetric) this.emitAsymmetric(this.current, op.def.symbol);

      if (def.name === 'MapsTo') this.checkLegacyMapstoArrow();

      // Consume the operator token(s).
      const opStart = this.current.start;
      for (let i = 0; i < op.tokenCount; i++) this.advance();
      const opEnd = this.previousEnd();

      if (
        def.name === 'Range' &&
        this.inIndex() &&
        (this.check('CLOSE_BRACKET') || this.check('COMMA'))
      ) {
        left = this.indexSpan(
          left,
          null,
          null,
          this.outerStart(left) ?? opStart
        );
        break;
      }
      const rightMin =
        def.assoc === 'right' ? def.precedence : def.precedence + 1;
      // A mapsto's right operand is a LAMBDA BODY, so it is a
      // `break`/`continue` boundary: `for x in xs { f(y => break) }` must not
      // let the lambda's `break` bind to the enclosing loop.
      const reported = this.diagnostics.length;
      const enclosing = this.pendingArrows;
      const pending =
        def.name === 'Pipe'
          ? new Map<MathJsonExpression, MathJsonExpression>()
          : undefined;
      if (pending) this.pendingArrows = pending;
      const inPipe = this.inPipeOperand;
      if (pending) this.inPipeOperand = true;
      let right =
        def.name === 'MapsTo'
          ? this.inLoopContext(0, () => this.parseExpression(rightMin))
          : this.parseExpression(rightMin);
      this.inPipeOperand = inPipe;
      if (pending) this.pendingArrows = enclosing;
      if (right === null && this.diagnostics.length > reported) break;
      if (right === null) {
        // When the next token is on another line (`let a = 1 +` and then
        // `let b = 2`), the operand is missing after the operator: the error
        // is at the operator, not on the next line.
        if (this.current.type === 'EOF' || this.current.precededByLinebreak)
          this.error(['expression-expected'], opStart, opEnd);
        else
          this.error(
            ['expression-expected'],
            this.current.start,
            this.current.end
          );
        break;
      }

      // Pipe-stage sugar: a `=>` after the operand forms an unparenthesized
      // stage lambda, and an operator-written placeholder expression (`_^2`)
      // becomes an implicit lambda. See `pipeStage`.
      if (pending) {
        right = this.pipeStage(left, right, rightMin, pending);
        for (const [key, value] of pending)
          this.reportMapstoArrowExpected(key, value);
      }

      // `a = b = 5` reads as "assign a the boolean (b == 5)" — coherent, but
      // never what someone writing a chained assignment means. Diagnose it;
      // `a = (b = 5)` (explicitly a comparison) stays silent. An assignment
      // is a statement, not a value, so `a := b := 5` is diagnosed too: write
      // two statements, `b := 5; a := b`.
      if (
        (asAssign && right === this.lastBareEqualNode) ||
        ((def.name === 'Assign' ||
          def.name === 'AddTo' ||
          def.name === 'SubtractFrom') &&
          (operator(right) === 'Assign' || operator(right) === 'AddTo'))
      )
        this.error(
          ['chained-assignment'],
          this.localStart(right) ?? 0,
          this.localEnd(right) ?? this.previousEnd()
        );
      left = this.combineInfix(def, left, right);
      if (def.name === 'KeyValuePair' && operator(left) === 'KeyValuePair')
        this.pairArrows.set(left as object, [opStart, opEnd]);
      // Record a BARE-`=` comparison so the chained-assignment check above can
      // recognize it by identity on the next iteration / outer frame.
      if (op.def.name === 'AssignOrEqual' && !asAssign)
        this.lastBareEqualNode = left;
    }

    return left;
  }

  /**
   * The tail of a conditional expression — `if cond else alternative`, with
   * the already-parsed `consequent` to its left and the `if` current —
   * yielding `["If", cond, consequent, alternative]`. In a call argument, an
   * indexing set with no `else` (`k in xs if cond`) is the guarded clause
   * `["Element", k, xs, cond]`.
   *
   * Unlike the block form (`parseIf`), both branches are plain **expressions**,
   * never `Block`s, so the conditional introduces no scope and no statement can
   * appear in a branch (they never reach `parseStatement`). The `else` is
   * MANDATORY: it is what terminates the condition, and a missing branch would
   * leave the false case with no spelling. No `else if` spelling is needed —
   * the alternative is parsed at the conditional's own precedence, so
   * `a if c else b if d else e` right-nests on its own.
   */
  private parseConditionalTail(
    consequent: MathJsonExpression
  ): MathJsonExpression | null {
    const kw = this.advance(); // 'if'

    const cond = this.parseExpression(CONDITIONAL_PRECEDENCE + 1);
    if (cond === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }

    if (!(this.check('SYMBOL') && this.current.text === 'else')) {
      // `k in xs if cond` as an argument of a call is an indexing set with a
      // condition (`sum(k, k in 1..10 if isPrime(k))`), the clause of a
      // comprehension: `["Element", k, xs, cond]`.
      // The conditional is the whole argument: it starts the argument and a
      // `,` or the `)` follows it, so a lambda body (`map(xs, x => x in s if
      // c)`) or a named argument keeps needing its `else`.
      const top = this.brackets[this.brackets.length - 1];
      if (
        top !== undefined &&
        this.callArgumentOpens.has(top.start) &&
        this.callArgumentStarts.get(top.start) ===
          this.outerStart(consequent) &&
        (this.check('COMMA') || this.check('CLOSE_PAREN')) &&
        operator(consequent) === 'Element' &&
        operands(consequent).length === 2 &&
        symbol(operand(consequent, 1)) !== null
      )
        return this.wrap(
          [
            'Element',
            operand(consequent, 1)!,
            operand(consequent, 2)!,
            cond,
          ] as MathJsonExpression[],
          this.outerStart(consequent) ?? kw.start,
          this.outerEnd(cond) ?? this.previousEnd()
        );
      this.error(
        ['conditional-else-expected'],
        this.current.start,
        this.current.end
      );
      return null;
    }
    this.advance(); // 'else'

    const alternative = this.parseExpression(CONDITIONAL_PRECEDENCE);
    if (alternative === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return null;
    }

    return this.wrap(
      ['If', cond, consequent, alternative] as MathJsonExpression[],
      this.outerStart(consequent) ?? kw.start,
      this.outerEnd(alternative) ?? this.previousEnd()
    );
  }

  /**
   * The tail of a dynamic type test — `is T`, with the already-parsed
   * `subject` to its left and the `is` current. Three lowerings, selected
   * here at parse time:
   *
   * - a PROTOCOL name (or a `&`-conjunction of protocol names) →
   *   `["Conforms", subject, "P", …]` — the conformance test, subject
   *   evaluated once for the whole conjunction;
   * - any TYPE — a simple name or a full type expression (`list<integer>`,
   *   `integer | string`, `!error`) → `["MatchesType", subject,
   *   ["TypeFrom", "<source>"]]`.
   *
   * `MatchesType` is exactly what a `match` type pattern (`n: integer => …`)
   * lowers to, so the two surfaces agree by construction. The registries are
   * consulted BEFORE the type subparser sees the name — the type grammar
   * diagnoses a protocol in type position, and this contextual slot is the
   * deliberate exception (ruling R5,
   * `docs/TYPE-SYSTEM.md`). A `&` tail that MIXES a
   * protocol with a type is diagnosed: an intersection of a type and a
   * protocol names no test.
   */
  private parseTypeTestTail(
    subject: MathJsonExpression,
    kw: Token
  ): MathJsonExpression | null {
    const start = this.outerStart(subject) ?? kw.start;
    const tok = this.current;

    // The type must be on the SAME LINE as `is`, for the same reason `is`
    // itself must be on the same line as its subject: a linebreak is a
    // statement separator, so without this the test reaches across it and
    // silently fuses two statements (`x is` / `integer + 1` became one
    // expression with no diagnostic at all).
    if (tok.precededByLinebreak) {
      this.error(
        ['type-annotation-error', 'Expected a type on the same line as `is`'],
        kw.start,
        kw.end
      );
      return null;
    }

    // The `&&`/`||` boundary: the lexer munches `&&`/`||` into single
    // tokens, so a compound TYPE is recognizable by a LONE `|`, `&`, `<`, or
    // `->` after the first name — `x is integer && y is string` stays a
    // conjunction of two tests, never an intersection type.
    //
    // `{` is deliberately NOT in that set, even though a layout-record type
    // (`record{a: integer}`) is spelled with one: a brace after the type
    // name must stay available as a BLOCK opener, or `if x is record { 1 }
    // else { 2 }` would swallow its consequent into the type. The
    // parenthesized spelling `x is (record{a: integer})` is the layout-record
    // route on this surface — it reaches the compound fallthrough below,
    // where the brace is unambiguous.
    // `::` continues a qualified name (`x is g::Point`).
    const next = this.peek();
    const continuesType =
      next.type === 'OPERATOR' &&
      (next.text === '|' ||
        next.text === '&' ||
        next.text === '<' ||
        next.text === '->' ||
        next.text === '::');

    // A PROTOCOL name: the conformance lowering. Consulted before the type
    // subparser (which would diagnose protocol-in-type-position — correct
    // everywhere EXCEPT this slot). Protocols and types share no names, so
    // the branch is unambiguous. A conjunction consumes `& P2 & …`, each arm
    // a protocol; a type name (or anything else) after `&` is the MIXED
    // diagnostic — `Hashable & integer` names no test.
    if (
      tok.type === 'SYMBOL' &&
      PLAIN_IDENTIFIER.test(tok.text) &&
      this.protocolNames.has(tok.text) &&
      !this.knownTypeNames.has(tok.text)
    ) {
      this.advance();
      this.harvest(tok);
      const names: MathJsonExpression[] = [
        this.wrap({ str: tok.text }, tok.start, tok.end),
      ];
      let end = tok.end;
      // A LONE `|`, `<`, or `->` after a protocol name (the same token set
      // `continuesType` recognizes above) continues a TYPE, and a type
      // cannot extend a conformance test. Diagnose it where it is written:
      // `x is Marker | integer` is a plausible typo for the `&`
      // conjunction, and left alone it returns `Conforms(x, "Marker")` and
      // strands `| integer` for the expression grammar — an obscure
      // downstream error, where the mixed `&` tail below gets a
      // purpose-built one. `||`/`&&` are lexed as single tokens, so a
      // boolean use of the conformance result (`x is Marker || …`) is
      // untouched.
      const typeTailAfterProtocol = (): boolean => {
        if (!this.check('OPERATOR')) return false;
        const op = this.current;
        if (op.text !== '|' && op.text !== '<' && op.text !== '->')
          return false;
        this.error(
          [
            'type-annotation-error',
            `Unexpected \`${op.text}\` after a protocol name — a conformance ` +
              'test conjoins protocols with `&` only; `|`, `<` and `->` ' +
              'build a type, which names no conformance test',
          ],
          op.start,
          op.end
        );
        return true;
      };
      if (typeTailAfterProtocol()) return null;
      while (this.check('OPERATOR') && this.current.text === '&') {
        this.advance(); // '&'
        const p = this.current;
        if (
          p.type !== 'SYMBOL' ||
          !PLAIN_IDENTIFIER.test(p.text) ||
          !this.protocolNames.has(p.text)
        ) {
          this.error(
            [
              'type-annotation-error',
              'Expected a protocol name after `&` — a conformance test ' +
                'conjoins protocols only; a type and a protocol cannot be ' +
                'intersected',
            ],
            p.start,
            p.end
          );
          return null;
        }
        this.advance();
        this.harvest(p);
        names.push(this.wrap({ str: p.text }, p.start, p.end));
        end = p.end;
        if (typeTailAfterProtocol()) return null;
      }
      return this.wrap(
        ['Conforms', subject, ...names] as MathJsonExpression[],
        start,
        end
      );
    }

    // A TYPE — simple name or full expression. The single-token fast path
    // avoids the subparser for the common `x is integer`; both paths lower
    // identically, carrying the SOURCE TEXT into a `TypeFrom` that settles
    // (validates, reduces) engine-side at canonicalization.
    if (
      tok.type === 'SYMBOL' &&
      PLAIN_IDENTIFIER.test(tok.text) &&
      !continuesType
    ) {
      this.advance();
      this.harvest(tok);
      // Validate the name against the type grammar in isolation, so a typo is
      // caught here (`x is intger`) rather than at evaluation. A bare name,
      // so `allowWhere` is moot; it stays false (the default).
      try {
        parseTypePrefix(tok.text, this.typeResolver);
      } catch (e) {
        const err = e as { rawMessage?: string };
        const message =
          err.rawMessage ?? (e instanceof Error ? e.message : String(e));
        this.error(['type-annotation-error', message], tok.start, tok.end);
      }
      return this.wrap(
        [
          'MatchesType',
          subject,
          this.wrap(
            ['TypeFrom', this.wrap({ str: tok.text }, tok.start, tok.end)],
            tok.start,
            tok.end
          ),
        ] as MathJsonExpression[],
        start,
        tok.end
      );
    }

    // A compound type (`!error`, `integer | string`, `list<integer>`). The
    // subparser validates the whole expression (a protocol name inside it is
    // its protocol-in-type-position diagnostic — only the LEADING name gets
    // the conformance reading above) and the source text rides the lowering.
    // The operand of `is` is a ground type test, never a polytype, so
    // `allowWhere` stays false (the default).
    const annotation = this.parseTypeBody(kw.end);
    if (annotation === null) return null;
    const text = stringValue(annotation.node) ?? '';
    return this.wrap(
      [
        'MatchesType',
        subject,
        this.wrap(
          ['TypeFrom', this.wrap({ str: text }, kw.end, annotation.end)],
          kw.end,
          annotation.end
        ),
      ] as MathJsonExpression[],
      start,
      annotation.end
    );
  }

  /** A prefix-operator run followed by its operand, or a primary. */
  private parseUnary(): MathJsonExpression | null {
    const token = this.current;
    if (token.type === 'SYMBOL' && token.text === 'not') {
      this.advance();
      const operand = this.parseExpression(
        prefixOperatorForSymbol('not')!.precedence
      );
      if (operand === null) {
        this.error(['expression-expected'], token.start, token.end);
        return null;
      }
      return this.wrap(['Not', operand], token.start, this.previousEnd());
    }
    const rootDegree = this.rootSignDegree(token);
    if (rootDegree !== null) return this.parseRoot(rootDegree);
    const sigils = this.prefixSigils(token);
    if (sigils === null) return this.parsePostfix();

    // A prefix operator must abut its operand: `-x`, never `- x`.
    const operandToken = this.peek();
    if (operandToken.precededByWhitespace) {
      this.error(['unexpected-symbol', token.text], token.start, token.end);
      this.advance(); // the offending prefix operator
      return null;
    }

    const start = token.start;
    this.advance(); // the prefix-operator token
    const operand = this.parseExpression(PREFIX_PRECEDENCE);
    if (operand === null) {
      this.error(['expression-expected'], token.start, token.end);
      return null;
    }
    // A signed temperature literal is a reading below zero. Keep the
    // sign on its magnitude so a sum cannot mistake it for subtraction.
    if (
      operandToken.type === 'NUMBER' &&
      sigils.length === 1 &&
      sigils[0] === '-'
    ) {
      const args = fnOps(operand);
      const unit = args?.[3];
      if (
        args?.[0] === 'Apply' &&
        typeof unit === 'object' &&
        unit !== null &&
        'str' in unit &&
        ['degC', 'degF', 'K'].includes(unit.str)
      ) {
        const signed = foldSignedNumber(args[2], true);
        if (signed)
          return this.wrap(
            [
              'Apply',
              args[1],
              this.wrap(signed, start, operandToken.end),
              unit,
            ],
            start,
            this.previousEnd()
          );
      }
    }
    return this.applyPrefix(sigils, operand, start);
  }

  /**
   * The degree of the root a radical-sign token spells (`√` → 2, `∛` → 3,
   * `∜` → 4), or `null` if the token is not a radical sign. A radical sign is
   * a Pattern_Syntax character the lexer does not know, so it arrives as a
   * single-glyph `ERROR` token — the same way `¬` and `−` do.
   */
  private rootSignDegree(token: Token): number | null {
    if (token.type !== 'ERROR') return null;
    if ([...token.text].length !== 1) return null;
    return ROOT_SIGN_UNICODE.get(token.text.codePointAt(0)!) ?? null;
  }

  /**
   * A radical sign applied to the operand that follows it: `√x` →
   * `["Sqrt", x]`, `∛x` → `["Root", x, 3]`, `∜x` → `["Root", x, 4]`.
   *
   * Unlike `-` and `!`, the sign may be separated from its operand by
   * whitespace (`√ 2`): a radical sign has no infix reading, so there is
   * nothing for the whitespace to disambiguate. The operand extends as far as
   * a function call's callee would — see `ROOT_OPERAND_PRECEDENCE`.
   */
  private parseRoot(degree: number): MathJsonExpression | null {
    const signTok = this.advance(); // the radical sign
    const operand = this.parseExpression(ROOT_OPERAND_PRECEDENCE);
    if (operand === null) {
      this.error(['expression-expected'], signTok.start, signTok.end);
      return null;
    }
    const end = this.outerEnd(operand) ?? this.previousEnd();
    const node =
      degree === 2
        ? this.wrap(['Sqrt', operand], signTok.start, end)
        : this.wrap(['Root', operand, degree], signTok.start, end);
    if (isNumberNode(operand) || this.glyphCoefficients.has(operand))
      this.glyphCoefficients.add(node);
    return node;
  }

  /**
   * The prefix-operator sigils a token would contribute in prefix position, or
   * `null` if it is not a prefix operator. An `OPERATOR` token is a run of
   * `!`/`-`/`+` (e.g. `!!`); a single fancy-Unicode `ERROR` token is translated
   * first (`¬` → `!`, `−` → `-`).
   */
  private prefixSigils(token: Token): string[] | null {
    let text: string;
    if (token.type === 'OPERATOR') text = token.text;
    else if (token.type === 'ERROR') {
      const mapped = this.fancyOperator(token);
      if (mapped === null) return null;
      text = mapped;
    } else return null;

    const sigils = [...text];
    if (sigils.length === 0) return null;
    for (const s of sigils) if (!PREFIX_SIGILS.has(s)) return null;
    return sigils;
  }

  /** Apply a run of prefix sigils to an operand, innermost (rightmost) first. */
  private applyPrefix(
    sigils: string[],
    operand: MathJsonExpression,
    start: number
  ): MathJsonExpression {
    const end = this.outerEnd(operand) ?? this.previousEnd();
    // A signed glyph coefficient is still a coefficient: `-√2x` and `-2²x`
    // multiply as `-2x` does. Membership is copied onto every wrapper the
    // loop below builds around a member.
    const coefficient = this.glyphCoefficients.has(operand);
    let result = operand;
    for (let i = sigils.length - 1; i >= 0; i--) {
      const s = sigils[i];
      if (s === '!') {
        result = this.wrap(['Not', result], start, end);
      } else {
        // `-` and `+`: fold the sign into a bare number literal, otherwise
        // wrap in `Negate` (`+` on a non-literal is the identity).
        const negative = s === '-';
        const folded = foldSignedNumber(result, negative);
        if (folded !== null) result = this.wrap(folded, start, end);
        else if (negative) result = this.wrap(['Negate', result], start, end);
        // `+` on a non-literal is the identity, but the node must still span
        // the sign: without it `+x` reports the span of `x` alone, and `+x = 5`
        // looked like a bare binding target (positional `=` then assigned
        // instead of comparing).
        else result = this.wrap(result, start, end);
      }
      if (coefficient) this.glyphCoefficients.add(result);
    }
    return result;
  }

  /**
   * If an infix operator continues the current expression, describe it.
   * Applies the whitespace rule; returns `null` when the expression should end
   * (no operator, or a whitespace-vetoed `a +b`).
   */
  private peekInfix(): {
    def: OperatorDef;
    tokenCount: number;
    asymmetric: boolean;
  } | null {
    const token = this.current;

    let def: OperatorDef | undefined;
    let tokenCount = 1;

    // Both spellings of NotElement are two tokens.
    if (
      token.type === 'SYMBOL' &&
      token.text === 'not' &&
      this.peek().type === 'SYMBOL' &&
      this.peek().text === 'in' &&
      !this.peek().precededByLinebreak
    ) {
      def = infixOperatorForSymbol('not in');
      tokenCount = 2;
    } else if (
      token.type === 'OPERATOR' &&
      token.text === '!' &&
      this.peek().type === 'SYMBOL' &&
      this.peek().text === 'in' &&
      !this.peek().precededByWhitespace
    ) {
      def = infixOperatorForSymbol('!in');
      tokenCount = 2;
    } else {
      const text = isUnitDot(this.tokens, this.pos)
        ? '*'
        : this.operatorText(token);
      if (text !== null) def = infixOperatorForSymbol(text);
    }

    if (!def) return null;

    // Whitespace rule. `leftWS` is the whitespace before the operator; `rightWS`
    // the whitespace before its operand (the token after the operator run).
    const leftWS = token.precededByWhitespace;
    const rightWS = this.peek(tokenCount).precededByWhitespace;
    // In a selector '.. by -1' has an upper bound named by minus one.
    // There is no bound before by, so it cannot introduce a stride.
    if (
      this.inIndex() &&
      ((def.name === 'Range' &&
        (this.peek().text === 'by' ||
          this.peek().type === 'COMMA' ||
          this.peek().type === 'CLOSE_BRACKET')) ||
        (token.text === '-' &&
          this.tokens[this.pos - 1]?.text === 'by' &&
          this.tokens[this.pos - 2]?.text === '..'))
    )
      return { def, tokenCount, asymmetric: false };
    if (leftWS === rightWS) return { def, tokenCount, asymmetric: false };
    if (leftWS && !rightWS) return null; // `a +b`: expression ends here
    return { def, tokenCount, asymmetric: true }; // `a+ b`
  }

  /**
   * If a postfix operator (`!` Factorial) abuts the current operand, return its
   * definition. A postfix operator must NOT be preceded by whitespace (`x!`,
   * never `x !`); a whitespace-preceded `!` is left for the infix/statement
   * machinery, which is how postfix `!` (Factorial) is kept distinct from prefix
   * `!` (Not). The `!=`/`!in` operators never reach here: the lexer munches
   * `!=` into a single token, and `!in` is handled by `peekInfix` first.
   */
  private peekPostfix(): OperatorDef | null {
    const token = this.current;
    if (token.precededByWhitespace) return null;
    // A single fancy glyph that spells a postfix operator (`⁈`, U+2048, is
    // `?!` in the `FANCY_UNICODE` table) reaches the parser as an `ERROR`
    // token, because the glyph is not an operator character for the lexer;
    // read it as its ASCII spelling, as `peekInfix` does for `×`.
    if (token.type === 'ERROR') {
      const mapped = this.fancyOperator(token);
      return mapped === null
        ? null
        : (postfixOperatorForSymbol(mapped) ?? null);
    }
    if (token.type !== 'OPERATOR') return null;
    // NOTE: the lexer maximal-munches a run of operator characters into one
    // token, so a `!` directly abutting another operator char is not seen here
    // as a lone `!` (`3!^2` lexes `!^` as one token — write `3! ^ 2`; `x!+1`
    // lexes `!+` — write `x! + 1`). This mirrors the existing operator-adjacency
    // behavior elsewhere in the grammar. The serializer always spaces infix
    // operators, so serialized output round-trips.
    //
    // A `!` that abuts an `in` starts the `!in` (NotElement) compound; leave it
    // for `peekInfix` rather than reading it as a postfix factorial.
    if (
      token.text === '!' &&
      this.peek().type === 'SYMBOL' &&
      this.peek().text === 'in' &&
      !this.peek().precededByWhitespace
    )
      return null;
    return postfixOperatorForSymbol(token.text) ?? null;
  }

  /**
   * Whether the current token is an arrow that makes the parenthesized group
   * just parsed a LAMBDA PARAMETER LIST — the mapsto arrow `=>` (in any of its
   * spellings: `=>`, the Unicode `⇒`/`↦`, and the retired `|->`), or the `->`
   * that people write for it by mistake.
   *
   * `->` is included so `parseParenthesizedBody` lets a typed or empty
   * parameter list through to `combineInfix`, which reports the ONE real
   * problem (`mapsto-arrow-expected`, with a fixit) and recovers as the lambda
   * that was meant, rather than adding a spurious complaint about the `:` or
   * the empty `()`.
   *
   * Reading the spelling through `operatorText` — rather than comparing
   * `this.current.text` — is what makes the Unicode arrows work here: `↦` and
   * `⇒` lex as single-glyph non-OPERATOR tokens whose text is the glyph, so a
   * literal comparison missed them and `(x: integer) ↦ x` used to report a
   * spurious `unexpected-symbol ":"`.
   */
  private atLambdaArrow(): boolean {
    const text = this.operatorText(this.current);
    return text === '=>' || text === '->';
  }

  /**
   * Whether the current token is a `)` that closes into a lambda arrow — the
   * current token and any immediately following `)` tokens, then `=>` (or the
   * wrong-arrow `->`).
   *
   * The one caller is the annotated-group diagnostic in
   * {@link parseParenthesizedBody}: a nested group has finished parsing and
   * sits on its own closing parenthesis, and the question is whether the
   * groups it closes into are a lambda's parameter list — which is what makes
   * the group a destructuring PATTERN rather than a misplaced annotation.
   */
  private atLambdaArrowPastCloseParens(): boolean {
    if (!this.check('CLOSE_PAREN')) return false;
    let i = this.pos;
    while (this.tokens[i]?.type === 'CLOSE_PAREN') i += 1;
    const token = this.tokens[i];
    if (token === undefined) return false;
    const text = this.operatorText(token);
    return text === '=>' || text === '->';
  }

  /**
   * Whether the current token is the `match` case arrow `=>` — in any of its
   * spellings, including the Unicode `⇒`/`↦` and the retired `|->`, all of
   * which `operatorText` folds onto `=>`.
   *
   * Each is a single token, so the caller advances past it exactly once.
   * Reading the arrow this way rather than comparing `this.current.text` is
   * what lets a case be written with a Unicode arrow: `⇒` and `↦` lex as
   * single-glyph non-OPERATOR tokens whose text is the glyph itself.
   */
  private atCaseArrow(): boolean {
    return this.operatorText(this.current) === '=>';
  }

  /** The operator spelling a token would contribute in infix position (fancy
   * Unicode translated, legacy spellings folded onto their replacement), or
   * `null` if the token cannot be an operator. */
  private operatorText(token: Token): string | null {
    if (token.type === 'OPERATOR') {
      // The retired mapsto spelling still parses AS the mapsto arrow, so the
      // rest of the program parses without cascaded errors; the arrow's
      // consumption sites report `mapsto-arrow-legacy` with a fixit to `=>`.
      if (token.text === LEGACY_MAPSTO_ARROW) return '=>';
      return token.text;
    }
    if (token.type === 'SYMBOL') return this.fancyOperator(token) ?? token.text;
    if (token.type === 'ERROR') return this.fancyOperator(token);
    return null;
  }

  /** Translate a single fancy-Unicode-codepoint token to its ASCII operator
   * spelling (`×` → `*`, `∈` → `in`), or `null`. */
  private fancyOperator(token: Token): string | null {
    const text = token.text;
    if ([...text].length !== 1) return null;
    return FANCY_UNICODE.get(text.codePointAt(0)!) ?? null;
  }

  private emitAsymmetric(token: Token, symbol: string): void {
    this.diagnostics.push({
      severity: 'warning',
      message: ['asymmetric-operator-whitespace', symbol],
      range: [this.baseOffset + token.start, this.baseOffset + token.end],
      fixits: [
        [
          this.baseOffset + token.start,
          this.baseOffset + token.end,
          ` ${symbol} `,
        ],
      ],
    });
  }

  /** Combine an infix operator with its operands, flattening a run of the same
   * relational operator into an n-ary node (`a < b < c` → `Less(a,b,c)`). */
  /**
   * Pipe-stage sugar on the just-parsed right operand of `|>` (or `~>`).
   *
   * 1/ Stage lambda: a `=>` directly after the operand makes the operand the
   *    lambda's parameter list and the whole mapsto the pipe stage —
   *    `xs |> x => x^2 |> Sum` is `xs |> (x => x^2) |> Sum`. Globally `=>`
   *    (15) binds LOOSER than `|>` (20), which would otherwise make an
   *    unparenthesized lambda stage unwritable: the mapsto captured the
   *    pipeline itself as its parameter list and failed with
   *    `symbol-expected`. Only in this position is the pair inverted. The
   *    body is parsed at the pipe's right binding power, so the stage ends at
   *    the next `|>` or anything looser — in particular a trailing `?? d`
   *    still applies to the PIPELINE result, exactly as the `Coalesce` row in
   *    `operators.ts` pins for `xs |> f ?? d`. Right-recursion supports a
   *    curried stage (`xs |> x => y => x + y`).
   *
   * 2/ Implicit lambda: an operand written with ORDINARY OPERATORS that
   *    mentions a shorthand placeholder — `_^2`, `_ + 1`, `-_` — is wrapped
   *    as `["Function", operand]`, the engine's canonical spelling of a
   *    wildcard lambda, so the stage behaves exactly like `x => x^2` (in
   *    particular it triggers the implicit `Map` over a collection topic; see
   *    the `Pipe` definition in `library/core.ts`). A function CALL is
   *    deliberately NOT wrapped: there `_` is the pipeline-topic placeholder
   *    (`Take(_, 10)`, `Map(_^2, _)`), bound to the piped value by the
   *    existing shorthand machinery. The call-vs-operator split is a SURFACE
   *    distinction — `Power(_, 2)` and `Take(_, 10)` are structurally alike
   *    in MathJSON — so it is decided here in the parser; the `ce.box()`
   *    route keeps the topic reading for both spellings.
   */
  private pipeStage(
    topic: MathJsonExpression,
    operand: MathJsonExpression,
    rightMin: number,
    pending: Map<MathJsonExpression, MathJsonExpression>
  ): MathJsonExpression {
    const lambda = this.pipeStageLambdaTail(operand, rightMin);
    if (lambda !== null) return lambda;

    // Only a written arrow in the stage or its immediate list is a rule.
    // Qualify the constructor so a local function named Rule cannot capture it.
    const lower = (node: MathJsonExpression): void => {
      const arrow = this.pairArrows.get(node as object);
      const ops = fnOps(node);
      if (!arrow || !ops) return;
      pending.delete(ops[1]);
      const [start, end] = arrow;
      const name = symbolNameOf(ops[1]);
      if (
        node === operand &&
        name &&
        !name.startsWith('_') &&
        literalRuleTarget(topic)
      ) {
        const from = this.baseOffset + start;
        const to = this.baseOffset + end;
        this.diagnostics.push({
          severity: 'warning',
          message: ['unmatched-pipe-rule', name],
          range: [from, to],
          fixits: [[from, to, '=>']],
        });
      }
      const callee = this.wrap(
        ['Module', this.wrap('Rule', start, end)],
        start,
        end
      );
      ops.splice(0, 1, 'Apply', callee);
    };
    const stage = fnOps(operand);
    if (stage?.[0] === 'List') stage.slice(1).forEach(lower);
    else lower(operand);
    return this.wrapImplicitPipeLambda(operand);
  }

  /** Case 1 of `pipeStage`: consume a `=>` (and, recursively, a curried
   * chain of them) following a pipe's right operand. Returns `null` when no
   * `=>` follows — the operand is an ordinary stage. */
  private pipeStageLambdaTail(
    operand: MathJsonExpression,
    rightMin: number
  ): MathJsonExpression | null {
    const op = this.peekInfix();
    if (op === null || op.def.name !== 'MapsTo') return null;
    // Inside a `match` case's pattern or guard the arrow is the CASE arrow, so
    // the stage-lambda sugar must not claim it: `n if xs |> f => n` is a guard
    // `xs |> f` and a body `n`, not a guard ending in a stage lambda. See
    // `mapstoStops`.
    if (this.atMapstoStop()) return null;
    if (op.asymmetric) this.emitAsymmetric(this.current, op.def.symbol);
    this.checkLegacyMapstoArrow();
    for (let i = 0; i < op.tokenCount; i++) this.advance();
    // A lambda body is a `break`/`continue` boundary, exactly as in the
    // ordinary mapsto branch of the precedence loop.
    const body = this.inLoopContext(0, () => this.parseExpression(rightMin));
    if (body === null) {
      this.error(['expression-expected'], this.current.start, this.current.end);
      return operand;
    }
    // The mapsto right-associates: in `xs |> x => y => body` the inner
    // lambda is the outer lambda's body.
    const curried = this.pipeStageLambdaTail(body, rightMin);
    return this.combineInfix(op.def, operand, curried ?? body);
  }

  /** Case 2 of `pipeStage`: wrap an operator-written placeholder expression
   * as a `Function` literal. The operand qualifies when its top-level
   * operator has a row in the shared operator table (it was written with
   * operator syntax, or is indistinguishable from it) and it mentions a
   * shorthand placeholder. */
  private wrapImplicitPipeLambda(
    operand: MathJsonExpression
  ): MathJsonExpression {
    const op = operator(operand);
    if (typeof op !== 'string' || op === '') return operand;
    if (operatorDefByName(op) === undefined) return operand;
    if (!mentionsWildcard(operand)) return operand;
    const start = this.outerStart(operand) ?? 0;
    const end = this.outerEnd(operand) ?? this.previousEnd();
    return this.wrap(['Function', operand] as MathJsonExpression[], start, end);
  }

  /**
   * Extend a chain of comparisons that mixes operators: `a < b <= c` is
   * `And(Less(a, b), LessEqual(b, c))`, where adjacent links share their
   * boundary term. `left` is the chain read so far, written without
   * parentheses: a comparison with another operator than `name`, or a chain
   * that this function made. Return `null` when `left` is neither: a run of
   * the same operator becomes one n-ary node in `combineInfix`.
   *
   * The engine reads a comparison nested in another as a comparison of truth
   * values (`Equal(LessEqual(a, 0), LessEqual(b, 0))`), so the chain must not
   * be written as a nested tree. The LaTeX parser follows the same rule
   * (`chainComparison()` in `src/compute-engine/latex-syntax/comparison-chain.ts`).
   */
  private extendComparisonChain(
    name: string,
    left: MathJsonExpression,
    right: MathJsonExpression,
    end: number
  ): MathJsonExpression | null {
    let links: MathJsonExpression[];
    if (
      typeof left === 'object' &&
      left !== null &&
      this.comparisonChains.has(left)
    )
      links = [...operands(left)];
    else {
      const op = operator(left);
      if (op === name || !CHAINABLE_COMPARISONS.has(op)) return null;
      if (typeof left !== 'object' || left === null) return null;
      if (!this.infixRelations.has(left)) return null;
      links = [left];
    }
    const last = links[links.length - 1];
    const lastTerms = operands(last);
    const boundary = lastTerms[lastTerms.length - 1];
    const linkStart = this.outerStart(last) ?? 0;
    if (operator(last) === name)
      links[links.length - 1] = this.wrap(
        [name, ...lastTerms, right] as MathJsonExpression[],
        linkStart,
        end
      );
    else
      links.push(
        this.wrap(
          [name, boundary, right] as MathJsonExpression[],
          this.outerStart(boundary) ?? linkStart,
          end
        )
      );
    const chain = this.wrap(
      ['And', ...links] as MathJsonExpression[],
      this.outerStart(left) ?? 0,
      end
    );
    if (typeof chain === 'object' && chain !== null)
      this.comparisonChains.add(chain);
    return chain;
  }

  private combineInfix(
    def: OperatorDef,
    left: MathJsonExpression,
    right: MathJsonExpression,
    position: 'expression' | 'pattern' = 'expression'
  ): MathJsonExpression {
    const start = this.outerStart(left) ?? 0;
    const end = this.outerEnd(right) ?? this.previousEnd();

    // In a pattern, `lo..hi` is a membership test and keeps its two operands
    // (see `checkRangePatterns`).
    if (def.name === 'Range' && position === 'expression')
      return this.ascendingRange(left, right, start, end);

    // The mapsto arrow `params => body`: `left` is a parameter list (a bare
    // symbol, or a parenthesized/tuple list of symbols), `right` is the body.
    // Rewrite into the engine `Function` shape `["Function", body, …params]`.
    if (def.name === 'MapsTo')
      return this.wrap(
        functionLiteralNode(right, this.mapstoParams(left)),
        start,
        end
      );

    // `(x: number) -> x^2`, `(x, y) -> x + y`, `= x -> x + 1`: a
    // `KeyValuePair` whose left side is shaped like a parameter list is a
    // function written with the wrong arrow (`->` for `=>`). None of these
    // shapes is a valid dictionary key (keys are strings), so diagnose — with
    // a fixit on the arrow — and RECOVER as the intended function. (The right
    // operand was parsed at `->`'s precedence, which is tighter than `=>`'s,
    // so a `??`/`|>` tail still lands outside the recovered lambda: the
    // fixit, not the recovery, is the real repair.)
    if (def.name === 'KeyValuePair' && this.lambdaMistypedAsPair(left, right)) {
      this.reportMapstoArrowExpected(left, right);
      return this.wrap(
        functionLiteralNode(right, this.mapstoParams(left)),
        start,
        end
      );
    }

    if (
      (def.name === 'Assign' ||
        def.name === 'AddTo' ||
        def.name === 'SubtractFrom') &&
      operator(left) === 'At'
    ) {
      // Flattening the path into ReplaceAt would lose the distinction
      // between a row of a selection and a selection in each row.
      let base = operand(left, 1);
      while (base && operator(base) === 'At') {
        const last = operands(base).at(-1);
        if (last) endInnerBracket(last);
        if (
          operands(base)
            .slice(1)
            .some((p) =>
              [
                'List',
                'Range',
                'Function',
                '_IndexSpan',
                'Set',
                'set',
              ].includes(operator(p))
            )
        ) {
          this.error(
            [
              'selection-write',
              'Only the last bracket may select several elements. Put the positions in one bracket, separated by commas.',
            ],
            start,
            end
          );
          return this.wrap({ sym: 'Nothing' }, start, end);
        }
        base = operand(base, 1);
      }
    }
    if (def.name === 'Assign') {
      this.checkAssignTarget(left);
      const element = this.elementAssignment(left, right, start, end);
      if (element !== null) return element;
      if (operator(left) === 'Tuple') {
        const pattern = this.assignmentPattern(left);
        if (pattern === null) return this.wrap({ sym: 'Nothing' }, start, end);
        left = pattern;
      }
    }

    if (def.name === 'AddTo')
      return this.addToAssignment(left, right, start, end);
    // `t -= e` is `t += -e` (`operators.ts`, the `SubtractFrom` row).
    if (def.name === 'SubtractFrom')
      return this.addToAssignment(
        left,
        this.wrap(
          ['Negate', right],
          this.outerStart(right) ?? start,
          this.outerEnd(right) ?? end
        ),
        start,
        end
      );

    // A parenthesized comparison is an operand, never a link of a chain:
    // `(a < b) <= c` compares the truth value of `a < b` with `c`.
    const leftIsGroup =
      typeof left === 'object' &&
      left !== null &&
      this.parenthesizedSpans.has(left);

    if (CHAINABLE_COMPARISONS.has(def.name) && !leftIsGroup) {
      const chain = this.extendComparisonChain(def.name, left, right, end);
      if (chain !== null) return chain;
    }

    if (
      def.relational &&
      !leftIsGroup &&
      typeof left === 'object' &&
      left !== null &&
      this.infixRelations.has(left) &&
      'fn' in left &&
      Array.isArray((left as { fn: MathJsonExpression[] }).fn) &&
      (left as { fn: MathJsonExpression[] }).fn[0] === def.name
    ) {
      const fn = (left as unknown as { fn: MathJsonExpression[] }).fn;
      return this.markInfixRelation(
        def,
        this.wrap([...fn, right] as MathJsonExpression[], start, end)
      );
    }

    // A pattern is held raw, but the subject is canonical, and the canonical
    // form of `x + y + z` is one sum of three terms. So a pattern
    // `a + b + c` (or `(a + b) + c`) is one sum of three terms too.
    if (position === 'pattern' && ASSOCIATIVE_PATTERN_OPERATORS.has(def.name)) {
      const terms = (p: MathJsonExpression): MathJsonExpression[] =>
        operatorOf(p) === def.name ? fnOps(p)!.slice(1) : [p];
      return this.wrap(
        [def.name, ...terms(left), ...terms(right)] as MathJsonExpression[],
        start,
        end
      );
    }

    return this.markInfixRelation(
      def,
      this.wrap([def.name, left, right] as MathJsonExpression[], start, end)
    );
  }

  /**
   * The value of `a..b`: `Range(a, b, 1)`, which has no element when `a > b`,
   * so `for k in 1..n` runs zero times when `n` is 0. The operator `Range`
   * with no step counts toward its end in either direction
   * (`docs/COLLECTIONS-MODEL.md`), and a program reaches that rule with the
   * call: `Range(7, 4)` is `[7, 6, 5, 4]`. The step has no source offsets:
   * the source does not write it.
   *
   * Two literal bounds with `a > b` give the warning `range-empty`, with a
   * fix-it to the range that counts down, `Range(a, b, -1)`.
   */
  private ascendingRange(
    left: MathJsonExpression,
    right: MathJsonExpression,
    start: number,
    end: number
  ): MathJsonExpression {
    const lo = rangeBoundValue(left);
    const hi = rangeBoundValue(right);
    if (
      lo !== undefined &&
      hi !== undefined &&
      lo > hi &&
      !(this.inIndex() && this.strideWord())
    ) {
      const text = (bound: MathJsonExpression): string =>
        this.source.slice(
          this.localStart(bound) ?? start,
          this.localEnd(bound) ?? end
        );
      this.diagnostics.push({
        severity: 'warning',
        message: ['range-empty', lo, hi],
        ...(this.inIndex() && hi === -1 && lo > 0
          ? {
              notes: [{ message: `For the suffix write \`xs[${lo}..]\`.` }],
            }
          : {}),
        range: [this.baseOffset + start, this.baseOffset + end],
        fixits: [
          [
            this.baseOffset + start,
            this.baseOffset + end,
            `Range(${text(left)}, ${text(right)}, -1)`,
          ],
        ],
      });
    }
    return this.wrap(
      ['Range', left, right, { num: '1' }] as MathJsonExpression[],
      start,
      end
    );
  }

  /** Record `node` in {@link infixRelations} when `def` is a relation. */
  private markInfixRelation(
    def: OperatorDef,
    node: MathJsonExpression
  ): MathJsonExpression {
    if (def.relational && typeof node === 'object' && node !== null)
      this.infixRelations.add(node);
    return node;
  }

  /**
   * An assignment to a list element, `xs[i] = v`, is a rebinding of the list:
   * `Assign(xs, ReplaceAt(xs, i, v))`. Lists have value semantics, so the
   * assignment gives `xs` a new list, and another variable that holds the old
   * list (`let a = xs` before) keeps it. A nested target, `m[j][i] = v`, and a
   * target with several positions, `m[j, i] = v`, are the same rebinding with
   * the positions in order: `Assign(m, ReplaceAt(m, j, i, v))`. As for any
   * assignment, the target must be a variable that the program can assign: a
   * `const` gives `constant-assignment`.
   *
   * An entry of a dictionary, `d["k"] = v`, is the same rebinding,
   * `Assign(d, ReplaceAt(d, "k", v))`: `ReplaceAt` of a dictionary gives a
   * copy with the entry `k -> v`, added or replaced. A string position among
   * several positions (`d["k"][1] = v`, `m[1, "k"] = v`) is the parse
   * diagnostic `assignment-to-list-element`, and the statement is `Nothing`,
   * which changes no variable: `ReplaceAt` writes one level of a dictionary
   * only.
   *
   * Gives `null` for any other target: a symbol, and a `Field` path, which is
   * a property store.
   *
   * The `xs` read by `ReplaceAt` has no source offsets: the source has one
   * `xs`, and it is the target of the assignment.
   */
  private elementAssignment(
    target: MathJsonExpression,
    value: MathJsonExpression,
    start: number,
    end: number
  ): MathJsonExpression | null {
    const element = elementTargetParts(target);
    if (element === null) return null;
    if (element.positions.length > 1 && element.positions.some(isStringNode)) {
      this.error(['assignment-to-list-element'], start, end);
      return this.wrap({ sym: 'Nothing' }, start, end);
    }
    const list = symbolNameOf(element.list)!;
    // The evaluate handler of `Assign` refuses a rebinding that cannot give a
    // list (an out-of-range position, a target that is not a list), and the
    // variable keeps its value (`elementRebindingRefusal()` in
    // `library/core.ts`).
    return this.wrap(
      [
        'Assign',
        element.list,
        this.wrap(
          ['ReplaceAt', { sym: list }, ...element.positions, value],
          this.outerStart(target) ?? start,
          end
        ),
      ],
      start,
      end
    );
  }

  /**
   * The target of a destructuring assignment, `(a[1], p.x, n) := v`, with the
   * positions of each nested index in order: the leaf `m[j][i]` is
   * `At(m, j, i)`, the same cell as `m[j, i]`, as for the single assignment
   * (`elementAssignment()`). `null`, with the diagnostic
   * `assignment-to-list-element`, when a leaf has a string position among
   * several positions.
   */
  private assignmentPattern(
    pattern: MathJsonExpression
  ): MathJsonExpression | null {
    const start = this.outerStart(pattern) ?? 0;
    const end = this.outerEnd(pattern) ?? this.previousEnd();
    const leaves: MathJsonExpression[] = [];
    for (const leaf of fnOps(pattern)!.slice(1)) {
      if (operator(leaf) === 'Tuple') {
        const nested = this.assignmentPattern(leaf);
        if (nested === null) return null;
        leaves.push(nested);
        continue;
      }
      const element = indexTargetParts(leaf);
      if (element === null) {
        leaves.push(leaf);
        continue;
      }
      this.checkAssignTarget(leaf);
      const leafStart = this.outerStart(leaf) ?? start;
      const leafEnd = this.outerEnd(leaf) ?? end;
      if (
        element.positions.length > 1 &&
        element.positions.some(isStringNode)
      ) {
        this.error(['assignment-to-list-element'], leafStart, leafEnd);
        return null;
      }
      leaves.push(
        this.wrap(
          ['At', element.base, ...element.positions],
          leafStart,
          leafEnd
        )
      );
    }
    return this.wrap(['Tuple', ...leaves], start, end);
  }

  /**
   * The compound assignment `t += e` → `["AddTo", t, e]`. The target is a
   * variable (`s += e`) or an index of any expression: `L[i] += e`,
   * `m[j, i] += e` and `m[j][i] += e`, which all lower to one `At` with the
   * positions in order (`["At", "m", j, i]`), and `p.pixels[i] += e` and
   * `f(x)[i] += e`, whose base is the field or the call
   * (`["At", ["Field", "p", "'pixels'"], i]`), the store of a cell of an
   * array. Any other target (a field `p.x`, a call, a literal) and a string
   * position are the diagnostic `add-to-target`, and the statement is
   * `Nothing`, which changes no variable.
   *
   * The `AddTo` head is kept, not lowered to `Assign(t, Add(t, e))`: inside a
   * `parallel for` loop it is an accumulator update, which the static checks
   * and the compile targets recognize by its head.
   */
  private addToAssignment(
    target: MathJsonExpression,
    value: MathJsonExpression,
    start: number,
    end: number
  ): MathJsonExpression {
    this.checkAssignTarget(target);
    if (symbolNameOf(target) !== null && this.startsWithSymbolToken(target))
      return this.wrap(['AddTo', target, value], start, end);
    const element = indexTargetParts(target);
    if (element !== null && !element.positions.some(isStringNode))
      return this.wrap(
        [
          'AddTo',
          this.wrap(
            ['At', element.base, ...element.positions],
            this.outerStart(target) ?? start,
            this.outerEnd(target) ?? end
          ),
          value,
        ],
        start,
        end
      );
    this.error(['add-to-target'], start, end);
    return this.wrap({ sym: 'Nothing' }, start, end);
  }

  /**
   * A literal word is not an assignment target: `true = 5` would bind the
   * boolean literal, and `NaN = 1` a numeric one. This is the bare-target
   * position of the five-word rejection set — the other positions reject the
   * word at its token, but here the literal has already become its value node
   * (`true` → `{sym:"True"}`, `oo` → `{num:"+Infinity"}`), so the check reads
   * the target's source slice instead. A verbatim `` `True` `` (or a plain
   * `True`, which is not a reserved word) is unaffected.
   */
  private checkAssignTarget(target: MathJsonExpression): void {
    // The ROOT of the path, not the whole node: the span of `true.x` is
    // `true.x`, which is not a literal word, so checking it whole let a
    // literal-rooted path through.
    target = bindingTargetRoot(target) ?? target;
    const start = this.localStart(target);
    const end = this.localEnd(target);
    if (start === undefined || start === null) return;
    if (end === undefined || end === null) return;
    const text = this.source.slice(start, end);
    if (LITERAL_WORDS.has(text))
      this.error(['reserved-word', text], start, end);
  }

  /**
   * Whether a node's source begins with a bare-symbol token — the check that
   * keeps `isBindingTarget` honest about the *authored* syntax rather than the
   * reduced node.
   *
   * A `+` prefix is the identity, so `+x` reduces to the bare symbol `x` and
   * would otherwise look like a name; positional `=` must compare there.
   *
   * A parenthesized group is deliberately NOT caught: it returns its content
   * node, whose span excludes the parentheses, so `(x) = 5` still assigns.
   * That is the intended reading — redundant parentheses around a name do not
   * change what it is. (The case the design note names, `Solve((x = 4), x)`,
   * is already handled: the inner `=` is in expression position and compares.)
   *
   * The same holds for parentheses around the receiver of a property or an
   * index: `(p).x = 1` and `(xs)[1] = 1` assign. The span of the `Field` or
   * `At` node covers those parentheses (see {@link outerStart}), so the
   * opening parentheses at its start are skipped. The token after them must
   * be the root symbol of the target (see {@link bindingTargetRoot}): in
   * `(+p).x = 1` it is the `+`, and the statement compares.
   */
  private startsWithSymbolToken(target: MathJsonExpression): boolean {
    const start = this.localStart(target);
    if (start === undefined || start === null) return false;
    const first = this.firstTokenIndexAtOrAfter(start);
    let i = first;
    while (i < this.tokens.length && this.tokens[i].type === 'OPEN_PAREN') i++;
    const tok = this.tokens[i];
    if (tok === undefined) return false;
    if (tok.type !== 'SYMBOL' && tok.type !== 'VERBATIM_SYMBOL') return false;
    if (i === first) return true;
    // Parentheses were skipped: the symbol must be where the root starts.
    const root = bindingTargetRoot(target);
    return root !== null && this.localStart(root) === tok.start;
  }

  /**
   * The first token whose `start` is at or after `offset` (a local offset),
   * or `undefined` when every token begins before it.
   *
   * Binary search: `this.tokens` is the lexer's output in source order, so
   * `start` is non-decreasing along the array. This is called once per bare
   * `=` statement (see {@link startsWithSymbolToken}); a linear scan from the
   * first token made parsing a program of N assignments O(N²) — the scan
   * dominated the parse of a few-thousand-line program (measured 2026-08-15:
   * 69% of parse time on a 16 000-statement program).
   */
  private firstTokenAtOrAfter(offset: number): Token | undefined {
    return this.tokens[this.firstTokenIndexAtOrAfter(offset)];
  }

  /** The index in `this.tokens` of {@link firstTokenAtOrAfter}, or the length
   * of `this.tokens` when every token begins before `offset`. */
  private firstTokenIndexAtOrAfter(offset: number): number {
    const tokens = this.tokens;
    let lo = 0;
    let hi = tokens.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tokens[mid].start < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /**
   * Whether a node was spelled as a literal word. `true`/`false` become SYMBOL
   * nodes (`{sym:"True"}`), so `isBindingTarget` would otherwise accept them
   * and a bare `true = 5` would resolve to an assignment — while `NaN = 1`,
   * whose literal becomes a NUMBER node, resolved to a comparison. Excluding
   * them makes all five literal words behave alike: a bare `=` against one is
   * the equation, and only the explicit `:=` asks to bind (and is rejected by
   * {@link checkAssignTarget}).
   */
  private isLiteralWordNode(target: MathJsonExpression): boolean {
    target = bindingTargetRoot(target) ?? target;
    const start = this.localStart(target);
    const end = this.localEnd(target);
    if (start === undefined || start === null) return false;
    if (end === undefined || end === null) return false;
    return LITERAL_WORDS.has(this.source.slice(start, end));
  }

  /** Extract the parameters from a mapsto LHS: a bare symbol (one parameter),
   * or a `Tuple` of parameters (`(x, y) => …`). Each parameter is either a
   * bare symbol, a typed `["Typed", sym, type]` node (`(x: integer) => …`), or
   * a TUPLE DESTRUCTURING PATTERN — one parameter that binds several names.
   * A parenthesized single parameter arrives here already unwrapped. A
   * non-parameter LHS element is a diagnostic and is dropped.
   *
   * **Destructuring.** A parameter may be a tuple pattern, spelled with a
   * second pair of parentheses: `((p, q)) => p && q` is a UNARY function whose
   * argument is a pair, destructured into `p` and `q`, while `(p, q) => p && q`
   * stays the binary function it has always been. The two spellings differ only
   * by those parentheses, which is why the LHS is tested against
   * {@link redundantlyParenthesized}. Patterns nest and mix freely:
   * `(x, (p, q)) => …` is binary with its second parameter destructured, and
   * `((a, (b, c))) => …` is unary with a nested pattern. (Kotlin's design, and
   * the same pattern grammar `let (a, b) = v` and `match` already use.)
   */
  private mapstoParams(left: MathJsonExpression): MathJsonExpression[] {
    const emit = (bad: MathJsonExpression) => {
      const o = nodeOffsets(bad);
      this.error(
        ['symbol-expected'],
        o ? o[0] - this.baseOffset : 0,
        o ? o[1] - this.baseOffset : 0
      );
    };

    // A parameter is a bare symbol or a `["Typed", sym, type]` node. A tuple
    // pattern is handled separately at each site: it reports its own leaf
    // diagnostics, so it must not also be reported as "not a symbol".
    const isParam = (p: MathJsonExpression): boolean => {
      if (symbolNameOf(p) !== null) return true;
      const pops = fnOps(p);
      return pops !== null && pops[0] === 'Typed';
    };
    const isTuple = (p: MathJsonExpression): boolean => {
      const pops = fnOps(p);
      return pops !== null && pops[0] === 'Tuple';
    };
    // A REST parameter `...rest`, carried from the parameter list as
    // `["Spread", symbol]`. It binds one name to a tuple of every argument
    // from its own position onwards, so it is only meaningful LAST; the
    // caller checks the position and this predicate checks the shape.
    const isRest = (p: MathJsonExpression): boolean => {
      const pops = fnOps(p);
      return (
        pops !== null &&
        pops[0] === 'Spread' &&
        pops.length === 2 &&
        symbolNameOf(pops[1]) !== null
      );
    };
    const isSpread = (p: MathJsonExpression): boolean =>
      fnOps(p)?.[0] === 'Spread';
    // The name a plain parameter binds: a bare symbol, the symbol inside a
    // `["Typed", sym, type]` annotation, or the symbol inside a rest
    // parameter's `["Spread", …]` wrapper.
    const boundName = (p: MathJsonExpression): string | null => {
      const s = symbolNameOf(p);
      if (s !== null) return s;
      const pops = fnOps(p);
      if (
        pops !== null &&
        (pops[0] === 'Typed' || pops[0] === 'Spread') &&
        pops[1] !== undefined
      )
        return symbolNameOf(pops[1]);
      return null;
    };

    // Every name bound by this parameter list, shared across all of its tuple
    // patterns so a leaf repeating a name — `((p, p)) => …`, `(x, (p, x)) => …`
    // — is a parse diagnostic here rather than a redeclaration error surfacing
    // later out of canonicalization.
    const names = new Set<string>();

    // A parameter with a DEFAULT VALUE. A typed one, `k: number = 2`, arrives
    // as `["Optional", typed, default]` (see `parseBracketedList`). An untyped
    // one, `k = 2`, arrives as the comparison `["Equal", k, 2]`: the group
    // was parsed as an expression before the arrow showed it to be a
    // parameter list. `==` also parses as `Equal`, so the operator token is
    // read to tell the two apart. The parameter is returned without its
    // default; the default is kept in `defaultOf` and checked at the end
    // (`applyParameterDefaults`).
    const defaultOf = new Map<MathJsonExpression, MathJsonExpression>();
    const splitDefault = (p: MathJsonExpression): MathJsonExpression => {
      const pops = fnOps(p);
      if (pops === null || pops.length !== 3) return p;
      let param: MathJsonExpression | undefined;
      if (pops[0] === 'Optional') param = pops[1];
      else if (pops[0] === 'Equal' && this.isParameterDefaultEqual(pops))
        param = pops[1];
      if (param === undefined || typeof param !== 'object' || param === null)
        return p;
      defaultOf.set(param, pops[2]);
      return param;
    };
    const withDefaults = (
      params: MathJsonExpression[]
    ): MathJsonExpression[] => {
      const pending: PendingParameterDefault[] = [];
      params.forEach((p, index) => {
        const value = defaultOf.get(p);
        if (value !== undefined) pending.push({ index, value });
      });
      if (pending.length > 0) this.applyParameterDefaults(params, pending);
      return params;
    };

    // A `Tuple` LHS is the parameter LIST — unless the extra parentheses of
    // `((p, q)) => …` made it a single destructured parameter.
    // `isTuple` already implies `left` is an object node, which is what the
    // weak set can hold.
    if (isTuple(left) && !this.redundantlyParenthesized.has(left as object)) {
      const listOps = fnOps(left)!.slice(1).map(splitDefault);
      // Seed the bound names with the PLAIN parameters before walking the
      // patterns, so a pattern leaf colliding with one is caught whichever
      // side comes first in the list. A plain parameter repeating an earlier
      // one — `(x, x) => …`, `(x: integer, x) => …` — is the same mistake as a
      // repeated pattern leaf and gets the same `unexpected-symbol`
      // diagnostic here, instead of surfacing later as a redeclaration error
      // out of canonicalization. The repeat is dropped from the parameter
      // list, as a rejected pattern is.
      // Duplicates are tracked by POSITION, not by node: a bare parameter is
      // a plain string, so two occurrences of `x` are value-equal and a
      // node-keyed set would drop the first, valid, one along with the repeat.
      const duplicates = new Set<number>();
      listOps.forEach((p, i) => {
        const name = boundName(p);
        if (name === null || name === '_') return;
        if (names.has(name)) {
          const o = nodeOffsets(p);
          this.error(
            ['unexpected-symbol', name],
            o ? o[0] - this.baseOffset : 0,
            o ? o[1] - this.baseOffset : 0
          );
          duplicates.add(i);
        }
        names.add(name);
      });
      const params: MathJsonExpression[] = [];
      for (const [i, p] of listOps.entries()) {
        if (duplicates.has(i)) continue;
        if (isSpread(p)) {
          // A rest parameter takes every remaining argument, so a parameter
          // written after it could never receive one. Reject the spread in
          // that position instead of the parameters that follow it: the
          // spread is the one operand that has to move.
          if (isRest(p) && i === listOps.length - 1) params.push(p);
          else emit(p);
          continue;
        }
        if (isTuple(p)) {
          if (this.checkDestructuringPattern(p, names)) params.push(p);
        } else if (isParam(p)) params.push(p);
        else emit(p);
      }
      return withDefaults(params);
    }

    if (isTuple(left))
      return this.checkDestructuringPattern(left, names) ? [left] : [];

    // `(...rest) => …` — a lambda whose only parameter is the rest parameter.
    if (isSpread(left)) {
      if (isRest(left)) return [left];
      emit(left);
      return [];
    }

    // `(k = 2) => …` — a lambda whose only parameter has a default value.
    // Only a parenthesized group is a parameter list.
    if (
      typeof left === 'object' &&
      left !== null &&
      this.redundantlyParenthesized.has(left)
    ) {
      const param = splitDefault(left);
      if (param !== left && isParam(param)) return withDefaults([param]);
    }

    if (isParam(left)) return [left];

    emit(left);
    return [];
  }

  /**
   * Validate a tuple pattern in PARAMETER position, reporting each leaf that
   * cannot bind. Returns whether the pattern is usable.
   *
   * A pattern here is a BINDING pattern, not a `match` pattern: its leaves are
   * names, `_` to discard a position, and nested patterns. A literal or a
   * computed leaf — `((1, q)) => …` — matches nothing and binds nothing, so it
   * is rejected (`pattern-binding-expected`) rather than read as a value to
   * match against. A per-element type annotation is rejected too, by
   * `parseParenthesizedBody`: a pattern position states no type.
   *
   * `names` collects the names already bound by the parameter list this
   * pattern belongs to (including its own outer levels), so a leaf repeating
   * one of them is reported as `unexpected-symbol` — the same diagnostic
   * `parseDeclarationPattern` emits for `let (p, p) = v`. `_` discards a
   * position rather than binding, so it may repeat.
   */
  private checkDestructuringPattern(
    pattern: MathJsonExpression,
    names: Set<string>
  ): boolean {
    const ops = fnOps(pattern);
    if (ops === null || ops[0] !== 'Tuple') return false;
    let ok = true;
    for (const el of ops.slice(1)) {
      const name = symbolNameOf(el);
      if (name !== null) {
        if (name !== '_') {
          if (names.has(name)) {
            const o = nodeOffsets(el);
            this.error(
              ['unexpected-symbol', name],
              o ? o[0] - this.baseOffset : 0,
              o ? o[1] - this.baseOffset : 0
            );
            ok = false;
          }
          names.add(name);
        }
        continue;
      }
      const elOps = fnOps(el);
      if (elOps !== null && elOps[0] === 'Tuple') {
        if (!this.checkDestructuringPattern(el, names)) ok = false;
        continue;
      }
      // An ANNOTATED leaf was already reported where its `:` was parsed
      // (`parseParenthesizedBody`, `pattern-element-annotation`); reporting it
      // again here as "not a binding position" would double up on one mistake.
      if (elOps !== null && elOps[0] === 'Typed') {
        ok = false;
        continue;
      }
      const o = nodeOffsets(el);
      this.error(
        ['pattern-binding-expected'],
        o ? o[0] - this.baseOffset : 0,
        o ? o[1] - this.baseOffset : 0
      );
      ok = false;
    }
    return ok;
  }

  /** Whether the operands `pops` of an `Equal` node are an untyped parameter
   * with a default value, `k = 2`: the left operand is a symbol and the
   * operator token after it is `=`. `==` also parses as `Equal`, and is a
   * comparison. */
  private isParameterDefaultEqual(pops: MathJsonExpression[]): boolean {
    if (pops[1] === undefined || symbolNameOf(pops[1]) === null) return false;
    const end = this.localEnd(pops[1]);
    const op = end === undefined ? undefined : this.firstTokenAtOrAfter(end);
    return op?.type === 'OPERATOR' && op.text === '=';
  }

  /** Is a `KeyValuePair`'s left operand shaped like a parameter list — a
   * `Typed` parameter (`(x: number) -> …`), a tuple of parameters
   * (`(x, y) -> …`), or a bare symbol right after a grouping `(` or a `=`
   * outside a pipe stage (`(x) -> …`, `(x -> …)`, `f = x -> …`)?
   * None of these is a valid dictionary key, so the `->` was almost
   * certainly meant to be `=>`. A bare symbol in any other position
   * (a list element or rule argument) is left alone.
   *
   * A bare symbol right after the `(` of a CALL argument list is also left
   * alone, whatever the number of arguments: `f(GridLines -> 1, Axes -> 2)`
   * is a call with two rule arguments, the same reading as the later
   * arguments of `f(x, GridLines -> 1)`. The serializer writes a rule
   * argument this way, so a lambda reading here broke the round trip of a
   * call whose first argument is a rule (GitHub issue #435). The parser
   * cannot tell a rule from a lambda written with the wrong arrow in this
   * position; the callee's signature can, so the typo `map(x -> x^2, xs)`
   * is diagnosed by the static checker instead (see
   * `ruleAtFunctionSlotDiagnostics` in `static-diagnostics.ts`), with the
   * same `mapsto-arrow-expected` code and fixit, and is not recovered.
   *
   * A parameter with a default value counts as a parameter too: an element
   * of a tuple of parameters (`(x, k = 2) -> …`, `(x, k: number = 2) -> …`),
   * or a single one that is the whole content of a parenthesized group
   * (`(k = 2) -> …`). An unparenthesized `a = 1 -> b` stays a pair. */
  private lambdaMistypedAsPair(
    left: MathJsonExpression,
    right: MathJsonExpression
  ): boolean {
    const isTypedParam = (p: MathJsonExpression): boolean => {
      const pops = fnOps(p);
      return (
        pops !== null &&
        pops[0] === 'Typed' &&
        pops[1] !== undefined &&
        symbolNameOf(pops[1]) !== null
      );
    };
    // A rest parameter `...rest`, which only a parameter list can hold: a
    // `Spread` reaches a `->` operand solely because
    // `parseParenthesizedBody` admits one for the mapsto list. Without this
    // arm `(a, ...rest) -> a` produced a silent `KeyValuePair` — neither the
    // wrong-arrow diagnostic nor a lambda.
    const isRestParam = (p: MathJsonExpression): boolean => {
      const pops = fnOps(p);
      return (
        pops !== null &&
        pops[0] === 'Spread' &&
        pops.length === 2 &&
        symbolNameOf(pops[1]) !== null
      );
    };
    // A parameter with a default value: a typed one, `k: number = 2`, is
    // `["Optional", typed, default]`; an untyped one, `k = 2`, is the
    // comparison `["Equal", k, 2]` written with the `=` token (see
    // `mapstoParams`). The parameter is operand 1 of either node.
    const withoutDefault = (p: MathJsonExpression): MathJsonExpression => {
      const pops = fnOps(p);
      if (pops === null || pops.length !== 3) return p;
      if (pops[0] === 'Optional') return pops[1];
      if (pops[0] === 'Equal' && this.isParameterDefaultEqual(pops)) {
        return pops[1];
      }
      return p;
    };
    const ops = fnOps(left);
    // A single parameter with a default, `(k: number = 2) -> k` or
    // `(k = 2) -> k`. An `Equal` qualifies only as the content of a
    // parenthesized group, where it cannot be a comparison key of a pair.
    const single = withoutDefault(left);
    if (single !== left) {
      if (ops?.[0] === 'Equal' && !this.parenthesizedSpans.has(left as object))
        return false;
      return symbolNameOf(single) !== null || isTypedParam(single);
    }
    if (ops !== null && ops[0] === 'Typed') return isTypedParam(left);
    if (isRestParam(left)) return true;
    // An empty Tuple only ever comes from a `()` parameter list, so it
    // qualifies vacuously (`() -> 42`).
    if (ops !== null && ops[0] === 'Tuple')
      return ops
        .slice(1)
        .map(withoutDefault)
        .every(
          (p) => symbolNameOf(p) !== null || isTypedParam(p) || isRestParam(p)
        );
    if (symbolNameOf(left) !== null) {
      const start = this.localStart(left);
      if (start === undefined) return false;
      let i = start - 1;
      while (i >= 0 && /\s/.test(this.source[i])) i -= 1;
      if (i < 0) return false;
      if (this.source[i] === '(' && !this.callArgumentOpens.has(i)) {
        if (!this.pendingArrows) return true;
        this.pendingArrows.set(left, right);
        return false;
      }
      return this.source[i] === '=';
    }
    return false;
  }

  /** Report the retired `|->` spelling of the mapsto arrow, with a fixit
   * replacing it by `=>`. Called at each site that CONSUMES the arrow (the
   * infix loop and the pipe-stage tail), before the token is advanced past, so
   * exactly one diagnostic is emitted per written arrow — `peekInfix` is
   * speculative and may see the same token many times. Parsing then continues
   * as if `=>` had been written, so a program using the old spelling still
   * yields its real shape instead of a cascade of parse errors. */
  private checkLegacyMapstoArrow(): void {
    const token = this.current;
    if (token.type !== 'OPERATOR' || token.text !== LEGACY_MAPSTO_ARROW) return;
    this.diagnostics.push({
      severity: 'error',
      message: ['mapsto-arrow-legacy'],
      range: [this.baseOffset + token.start, this.baseOffset + token.end],
      fixits: [
        [this.baseOffset + token.start, this.baseOffset + token.end, '=>'],
      ],
    });
  }

  /** Report a `->` that was meant to be `=>`, with a fixit replacing the
   * arrow (found in the source gap between the two operands — the operator
   * token has already been consumed by the infix loop). */
  private reportMapstoArrowExpected(
    left: MathJsonExpression,
    right: MathJsonExpression
  ): void {
    const gapStart = this.localEnd(left);
    const gapEnd = this.localStart(right);
    let span: [number, number] | null = null;
    if (gapStart !== undefined && gapEnd !== undefined) {
      const gap = this.source.slice(gapStart, gapEnd);
      for (const arrow of ['->', '→']) {
        const at = gap.indexOf(arrow);
        if (at >= 0) {
          span = [gapStart + at, gapStart + at + arrow.length];
          break;
        }
      }
    }
    const fallback: [number, number] = [
      this.outerStart(left) ?? 0,
      this.outerEnd(right) ?? this.previousEnd(),
    ];
    const diagnostic: ParsingDiagnostic = {
      severity: 'error',
      message: ['mapsto-arrow-expected'],
      range: [
        this.baseOffset + (span?.[0] ?? fallback[0]),
        this.baseOffset + (span?.[1] ?? fallback[1]),
      ],
    };
    if (span !== null)
      diagnostic.fixits = [
        [this.baseOffset + span[0], this.baseOffset + span[1], '=>'],
      ];
    this.diagnostics.push(diagnostic);
  }

  /** End offset (local) of the most recently consumed token. */
  private previousEnd(): number {
    const t = this.tokens[Math.max(0, this.pos - 1)];
    return t ? t.end : 0;
  }

  /** Local start offset of a node (undoing `baseOffset`), if it has one. */
  private localStart(expr: MathJsonExpression): number | undefined {
    const o = nodeOffsets(expr);
    return o ? o[0] - this.baseOffset : undefined;
  }

  /** Local end offset of a node (undoing `baseOffset`), if it has one. */
  private localEnd(expr: MathJsonExpression): number | undefined {
    const o = nodeOffsets(expr);
    return o ? o[1] - this.baseOffset : undefined;
  }

  /** Record that `expr` is the content of a parenthesized group whose local
   * span (parentheses included) is `[start, end]`. */
  private markParenthesized(
    expr: MathJsonExpression,
    start: number,
    end: number
  ): void {
    if (typeof expr === 'object' && expr !== null)
      this.parenthesizedSpans.set(expr, [start, end]);
  }

  /** Local start offset of a node, including the parentheses of a group that
   * wraps it (see {@link parenthesizedSpans}). Use it, not
   * {@link localStart}, for the start of a node that contains `expr`. */
  private outerStart(expr: MathJsonExpression): number | undefined {
    if (typeof expr === 'object' && expr !== null) {
      const span = this.parenthesizedSpans.get(expr);
      if (span !== undefined) return span[0];
    }
    return this.localStart(expr);
  }

  /** Local end offset of a node, including the parentheses of a group that
   * wraps it (see {@link parenthesizedSpans}). Use it, not {@link localEnd},
   * for the end of a node or statement that contains `expr`. */
  private outerEnd(expr: MathJsonExpression): number | undefined {
    if (typeof expr === 'object' && expr !== null) {
      const span = this.parenthesizedSpans.get(expr);
      if (span !== undefined) return span[1];
    }
    return this.localEnd(expr);
  }

  //
  // ─── Postfix: calls and indexing ──────────────────────────────────────────
  //

  /**
   * A primary followed by zero or more call/index clauses (the tightest-binding
   * layer). A clause abuts its operand: `f(x)`, `xs[i]`, never `f (x)`.
   *
   * One exception: a field clause that starts a line continues the
   * expression before it, at any indentation, so a chain can be broken
   * before its dots (`b.grow(2)` then `  .grow(3)`). No statement starts
   * with `.`, so the continuation changes no valid program.
   */
  private parsePostfix(): MathJsonExpression | null {
    const numeric = this.current.type === 'NUMBER';
    let expr = this.parsePrimary();
    if (expr === null) return null;
    // A literal unit cannot be called or indexed. In particular, leave
    // the parenthesis in `2 min(3, 4)` for the unexpected-token diagnostic.
    if (numeric && !isNumberNode(expr)) return expr;

    for (;;) {
      const t = this.current;
      if (t.precededByWhitespace && !this.isLeadingFieldClause(t)) break;
      if (t.type === 'OPEN_PAREN') {
        // A number callee is never a call: `2(x+1)` is invisible multiplication.
        if (isNumberNode(expr)) break;
        expr = this.parseCall(expr);
      } else if (t.type === 'OPEN_BRACKET') {
        expr = this.parseIndex(expr);
      } else if (
        t.type === 'OPERATOR' &&
        t.text === '.' &&
        (!isNumberNode(expr) || this.parenthesizedSpans.has(expr as object))
      ) {
        // A field clause `.name` — the dot must abut the base, exactly like
        // the call and index clauses (`p .x` ends the expression). A bare
        // number never takes a field: the lexer folds a first trailing dot
        // into the numeric literal (`2.x` is `2. * x`), and a second dot
        // (`1.2.3`) keeps its historical unexpected-symbol diagnostic. A
        // number in parentheses, `(5).x`, takes one as any other group does.
        const field = this.parseField(expr);
        // A field clause immediately followed by an argument list is a MEMBER
        // CALL, `c.area(2)`: the member `area` called with `c` as its first
        // argument. It is a distinct node from a field read applied to
        // arguments — `(c.area)(2)` keeps the `Apply(Field(…))` shape — because
        // the two mean different things: a protocol FUNCTION member is only
        // reachable through the call form, and the read form of the same name
        // stays the `protocol-function-not-a-field` error.
        expr =
          field !== expr &&
          this.current.type === 'OPEN_PAREN' &&
          !this.current.precededByWhitespace
            ? this.parseMemberCall(field)
            : field;
      } else break;
    }
    return expr;
  }

  /** A call clause `( args )` applied to `callee`. A bare-symbol callee becomes
   * the operator head (`f(x)` → `["f", x]`); any other callee is wrapped in
   * `Apply` (`(g)(x)` → `["Apply", g, x]`). */
  private parseCall(callee: MathJsonExpression): MathJsonExpression {
    const start = this.outerStart(callee) ?? this.current.start;
    // The explicit `Function(body, …params)` literal is a function boundary
    // for `break`/`continue`, exactly as `=>` is. Without this, a call
    // argument is parsed in the ENCLOSING loop context, so
    // `for x in xs { let f = Function(break) }` would be accepted and the
    // lambda could later emit `Break()` into an unrelated running loop — the
    // non-local control flow the boundary exists to prevent. Every other head
    // keeps the surrounding context: a `do` block or a `match` inside a loop
    // body is still inside that loop. The call spelling of a loop,
    // `Loop(…)` or `ParallelLoop(…)` (the serializer writes it for a loop
    // that has no `for`/`while` spelling), is a loop: its arguments are one
    // level deeper. A function of the program with one of these names is an
    // ordinary call.
    const head = symbolNameOf(callee);
    const isProgramFunction =
      head !== null && this.functionNameScopes.some((names) => names.has(head));
    const isFunctionLiteral = head === 'Function';
    const isLoop =
      (head === 'Loop' || head === 'ParallelLoop') && !isProgramFunction;
    // Spread arguments (`f(...t)`) and named arguments (`f(rate: 0.05)`) are
    // admitted in call argument lists only.
    const parseArguments = () =>
      this.parseBracketedList('CLOSE_PAREN', ')', false, true, true);
    const { values, end } = isFunctionLiteral
      ? this.inLoopContext(0, parseArguments)
      : isLoop
        ? this.inLoopContext(this.loopDepth + 1, parseArguments)
        : parseArguments();
    // The call form `Break()` / `Continue()` (the form the serializer writes)
    // has the context of the keywords `break` / `continue`: outside a loop
    // body it is a `control-outside-loop` diagnostic.
    if (
      (head === 'Break' || head === 'Continue') &&
      this.loopDepth === 0 &&
      !isProgramFunction
    )
      this.error(['control-outside-loop', `${head}()`], start, end);
    if (head !== null)
      return this.wrap([head, ...values] as MathJsonExpression[], start, end);
    return this.wrap(
      ['Apply', callee, ...values] as MathJsonExpression[],
      start,
      end
    );
  }

  /** Whether `t` is the `.` of a field clause that starts a line: a linebreak
   * before it, and a field name, a verbatim name or the `(` of a qualified
   * field after it. Any other token after the dot (`x` then `.5`) keeps the
   * unexpected-symbol diagnostic. */
  private isLeadingFieldClause(t: Token): boolean {
    if (!t.precededByLinebreak || t.type !== 'OPERATOR' || t.text !== '.')
      return false;
    const next = this.peek(1).type;
    return (
      next === 'SYMBOL' || next === 'VERBATIM_SYMBOL' || next === 'OPEN_PAREN'
    );
  }

  /** A field clause `.name` applied to `base` → `["Field", base, "name"]`.
   * The field name is a symbol (or verbatim symbol); whitespace after the
   * dot is tolerated (`p. x`), the dot itself must abut the base. Chains
   * left-associate: `a.b.c` → `Field(Field(a, "b"), "c")`. Positional access
   * (`t.1`) is NOT claimed — fields are names; positions are `t[1]`.
   *
   * A PARENTHESIZED qualified name — `p.(Nameable.name)` — names a protocol
   * property explicitly, and lowers to `["ProtocolProperty", "Nameable",
   * "name", base]`. This is the field-grammar amendment the protocols design
   * makes to D16 of the nominal-types design (ruling P6): exactly
   * SYMBOL `.` SYMBOL inside the parentheses, nothing else. */
  private parseField(base: MathJsonExpression): MathJsonExpression {
    const start = this.outerStart(base) ?? this.current.start;
    const dot = this.advance(); // '.'
    // A dot at the end of a line before a statement (`[1, 2].` and then
    // `let b = 2`) has no field name: the error is at the dot, and the
    // statement on the next line parses.
    if (
      this.current.precededByLinebreak &&
      this.current.type === 'SYMBOL' &&
      (STATEMENT_ONLY_HEADS.has(this.current.text as string) ||
        BLOCK_ONLY_HEADS.has(this.current.text as string))
    ) {
      this.error(['symbol-expected'], dot.start, dot.end);
      return base;
    }
    if (this.current.type === 'OPEN_PAREN')
      return this.parseQualifiedField(base, start);
    const nameTok = this.current;
    if (nameTok.type !== 'SYMBOL' && nameTok.type !== 'VERBATIM_SYMBOL') {
      this.error(['symbol-expected'], nameTok.start, nameTok.end);
      return base;
    }
    this.advance();
    const name =
      nameTok.type === 'VERBATIM_SYMBOL' ? (nameTok.value ?? '') : nameTok.text;
    return this.wrap(
      ['Field', base, { str: name }] as MathJsonExpression[],
      start,
      nameTok.end
    );
  }

  /** A member call: the field clause `field` (already parsed, the cursor on
   * the `(` that abuts it) followed by its argument list.
   *
   * - `c.area(2)`, a plain field clause, lowers to
   *   `["MemberCall", c, "area", 2]`. The `MemberCall` operator decides at
   *   canonicalization whether `area` is a field the receiver's type declares
   *   (then the node means `Apply(Field(c, "area"), 2)`, a call of the stored
   *   value) or a protocol function member (then it means `area(c, 2)`). The
   *   decision needs the engine's types and protocol registry, which the
   *   parser does not have; see `docs/plans/2026-09-04-protocol-member-dot-call.md`.
   * - `c.(Shape.area)(2)`, a QUALIFIED field clause, names the protocol, so
   *   it lowers directly to `["ProtocolMember", "Shape", "area", c, 2]` — the
   *   qualified member call, dispatching inside `Shape` only. This is the
   *   spelling that resolves a `protocol-call-ambiguous` error.
   *
   * Spread and named arguments are admitted, as in any call argument list. */
  private parseMemberCall(field: MathJsonExpression): MathJsonExpression {
    const start = this.outerStart(field) ?? this.current.start;
    const { values, end } = this.parseBracketedList(
      'CLOSE_PAREN',
      ')',
      false,
      true,
      true
    );
    // `parseField` produced either a `Field` or a `ProtocolProperty` node (on
    // a failed field clause it returns the base itself, and the caller does
    // not reach here).
    if (operator(field) === 'ProtocolProperty')
      return this.wrap(
        [
          'ProtocolMember',
          operand(field, 1)!,
          operand(field, 2)!,
          operand(field, 3)!,
          ...values,
        ],
        start,
        end
      );
    return this.wrap(
      ['MemberCall', operand(field, 1)!, operand(field, 2)!, ...values],
      start,
      end
    );
  }

  /** The parenthesized qualified field name `( Protocol . name )`, positioned
   * just after the `(` (P6). Anything that is not exactly SYMBOL `.` SYMBOL
   * `)` takes the recovery of an ordinary bad field name, with the code of
   * the token that is missing: `symbol-expected` for a name,
   * `literal-expected` for the `.`, `closing-bracket-expected` for the `)`. */
  private parseQualifiedField(
    base: MathJsonExpression,
    start: number
  ): MathJsonExpression {
    /** A SYMBOL / VERBATIM_SYMBOL at the cursor, consumed; `null` otherwise
     * (with the diagnostic already emitted). */
    const symbolName = (): string | null => {
      const tok = this.current;
      if (tok.type !== 'SYMBOL' && tok.type !== 'VERBATIM_SYMBOL') {
        this.error(['symbol-expected'], tok.start, tok.end);
        return null;
      }
      this.advance();
      return tok.type === 'VERBATIM_SYMBOL' ? (tok.value ?? '') : tok.text;
    };

    /** After a diagnostic, skip the rest of the parentheses on the line, and
     * their `)`, so that the enclosing construct (a statement, the argument
     * list of a call) does not report the same tokens again. A closer of
     * another bracket, a `;`, a line break or the end of the input stops the
     * skip: the parentheses are not closed, and what follows belongs to the
     * enclosing construct. */
    const recover = (): MathJsonExpression => {
      // The closers that the skipped tokens expect, the `)` of the field
      // first. A closer that is not the last one expected belongs to an
      // enclosing construct (the `}` of `do { p.(P [ }`), and is left to it.
      const expected: TokenType[] = ['CLOSE_PAREN'];
      for (;;) {
        const t = this.current;
        if (t.type === 'EOF' || t.precededByLinebreak) return base;
        if (t.type === 'SEMICOLON' && expected.length === 1) return base;
        if (isCloseToken(t.type)) {
          if (t.type !== expected[expected.length - 1]) return base;
          expected.pop();
          this.advance();
          if (expected.length === 0) return base;
          continue;
        }
        const closer = closerOf(t.type);
        if (closer !== undefined) expected.push(closer);
        this.advance();
      }
    };

    const open = this.advance(); // '('
    const protocol = symbolName();
    if (protocol === null) return recover();
    const dot = this.current;
    if (dot.type !== 'OPERATOR' || dot.text !== '.') {
      this.error(['literal-expected', '.'], dot.start, dot.end);
      return recover();
    }
    this.advance(); // '.'
    const name = symbolName();
    if (name === null) return recover();
    const close = this.current;
    if (close.type !== 'CLOSE_PAREN') {
      // At the end of the input the `(` is unclosed, and the diagnostic is at
      // it, as for every unclosed bracket. Before another token it is at
      // that token.
      const at = close.type === 'EOF' ? open : close;
      this.error(['closing-bracket-expected', ')'], at.start, at.end);
      return recover();
    }
    const end = close.end;
    this.advance(); // ')'
    return this.wrap(
      [
        'ProtocolProperty',
        { str: protocol },
        { str: name },
        base,
      ] as MathJsonExpression[],
      start,
      end
    );
  }

  /** An index clause `[ i ]` applied to `base` → `["At", base, i]` (1-based). */
  private parseIndex(base: MathJsonExpression): MathJsonExpression {
    const start = this.outerStart(base) ?? this.current.start;
    this.indexOpens.add(this.current);
    const { values, end } = this.parseBracketedList('CLOSE_BRACKET', ']');
    // A bounded positive prefix works without the size of the source.
    const limit = operator(base) === 'Range' ? operand(base, 2) : null;
    if (
      limit &&
      rangeBoundValue(limit) === Infinity &&
      values.length > 0 &&
      operator(values[0]) === '_IndexSpan'
    ) {
      const [lo, hi, step] = operands(values[0]);
      if (
        symbol(hi) === 'Nothing' ||
        (rangeBoundValue(lo) ?? 0) < 0 ||
        (rangeBoundValue(hi) ?? 0) < 0 ||
        (symbol(lo) === 'Nothing' && (rangeBoundValue(step) ?? 1) < 0)
      )
        this.error('infinite-span', this.localStart(values[0]) ?? start, end);
    }
    // A literal index 0 is the zero-based-indexing reflex; `At` is 1-based
    // and `xs[0]` evaluates to NaN. Advisory only — the parse is unchanged.
    for (const v of values)
      if (isNumberNode(v) && (v as { num: string }).num === '0')
        this.error(
          'zero-index',
          this.localStart(v) ?? start,
          this.localEnd(v) ?? end,
          'warning'
        );
    return this.wrap(
      ['At', base, ...values.map((v) => this.selector(v))],
      start,
      end
    );
  }

  private strideWord(): boolean {
    return (
      this.current.type === 'SYMBOL' &&
      this.current.text === 'by' &&
      this.current.precededByWhitespace &&
      !['CLOSE_BRACKET', 'CLOSE_PAREN', 'COMMA', 'EOF'].includes(
        this.peek().type
      )
    );
  }

  private parseStride(): MathJsonExpression | null {
    const keyword = this.advance();
    const step = this.parseExpression(0);
    if (step === null)
      this.error(['expression-expected'], keyword.start, keyword.end);
    return step;
  }

  private indexSpan(
    lower: MathJsonExpression | null,
    upper: MathJsonExpression | null,
    step: MathJsonExpression | null,
    start: number
  ): MathJsonExpression {
    const end = this.previousEnd();
    for (const part of [lower, upper, step]) {
      if (!part) continue;
      const n = rangeBoundValue(part);
      if (
        (n !== undefined &&
          (!Number.isInteger(n) || (part === step && n === 0))) ||
        isStringNode(part) ||
        ['Range', 'Tuple', 'List'].includes(operator(part)) ||
        ['True', 'False', 'nothing', 'Nothing', 'NaN', 'missing'].includes(
          symbol(part) ?? ''
        )
      )
        this.error(
          ['invalid-span', part === step ? 'step' : 'bound'],
          this.outerStart(part) ?? start,
          this.outerEnd(part) ?? end
        );
    }
    return this.wrap(
      ['_IndexSpan', lower ?? 'Nothing', upper ?? 'Nothing', step ?? 'Nothing'],
      start,
      end
    );
  }

  /** A bracket binds its own element before a surrounding pipe sees
   * the expression. A lone slot in a stage still takes the whole topic.
   * Only the unnumbered slot introduces this shorthand. */
  private selector(value: MathJsonExpression): MathJsonExpression {
    if (this.inPipeOperand && symbol(value) === '_') {
      if (typeof value === 'object') this.pipeSlots.add(value);
      return value;
    }
    const slots: { sym: string }[] = [];
    let hasTopic = false;
    if (operator(value) === 'Function') return value;
    mentionsWildcard(value, undefined, (node) => {
      if (typeof node === 'object' && 'sym' in node && node.sym === '_') {
        if (this.pipeSlots.has(node)) hasTopic = true;
        else slots.push(node);
      }
      return false;
    });
    if (slots.length === 0) return value;
    const fn: MathJsonExpression[] = ['Function', value];
    if (hasTopic) {
      // In xs[_ > ys[_]] the inner slot can belong to a pipe. Name
      // the element so the predicate leaves the topic free.
      let name = 'selectorElement';
      while (this.source.includes(name)) name += 'X';
      for (const slot of slots) slot.sym = name;
      fn.push(name);
    }
    return this.wrap(
      fn,
      this.localStart(value) ?? this.previousEnd(),
      this.localEnd(value) ?? this.previousEnd()
    );
  }

  /** Whether `left` can be the left operand of an invisible multiplication: a
   * numeric coefficient immediately followed (no whitespace) by a token that
   * begins a primary. The coefficient is a bare number literal, or a number
   * literal under radical signs and superscript exponents (see
   * `glyphCoefficients`) — `√2x` is `Sqrt(2)·x` and `2²x` is `2^2·x`,
   * exactly as `2x` is `2·x`. A symbol never leads one: `xy` is the symbol
   * `xy`, so `x²y` stops at `y`. */
  private startsInvisibleMultiply(left: MathJsonExpression): boolean {
    if (!isNumberNode(left) && !this.glyphCoefficients.has(left)) return false;
    const t = this.current;
    if (t.precededByWhitespace) return false;
    return this.startsPrimary(t);
  }

  /** Whether a token can begin a primary expression (number, symbol, string,
   * `(`, `{`, `[`, pragma) or a radical sign (`2√3` is `2·Sqrt(3)`).
   * Operator/word-operator tokens are handled by `peekInfix` before this is
   * consulted. */
  private startsPrimary(token: Token): boolean {
    if (this.rootSignDegree(token) !== null) return true;
    switch (token.type) {
      case 'NUMBER':
      case 'SYMBOL':
      case 'VERBATIM_SYMBOL':
      case 'STRING':
      case 'PRAGMA':
      case 'OPEN_PAREN':
      case 'OPEN_BRACKET':
      case 'OPEN_BRACE':
        return true;
      default:
        return false;
    }
  }

  //
  // ─── Primary ──────────────────────────────────────────────────────────────
  //

  private parsePrimary(): MathJsonExpression | null {
    const token = this.current;

    switch (token.type) {
      case 'PRAGMA':
        return this.parsePragma();
      case 'NUMBER':
        return this.parseQuantityOrNumber();
      case 'STRING':
        return this.parseString();
      case 'SYMBOL':
        // `if … { … } else { … }` is an expression (it yields a value), so it
        // is a primary — usable as an assignment RHS, argument, or operand,
        // not only as a top-level statement. (`while`/`for` stay statement-only:
        // they evaluate for effect to `Nothing`.)
        if (token.text === 'if') return this.parseIf();
        // `match subject { … }` is an expression (it yields a value, like the
        // conditional-value heads `Which`/`If`), so it is a primary usable as
        // an assignment RHS, argument, or operand — not only a statement.
        if (token.text === 'match') return this.parseMatch();
        // `do { … }` is a block expression: a statement block whose value is
        // its final statement, usable in any expression position. It lowers to
        // the same `["Block", …]` an `if`/`function` body produces, so block
        // scoping and the final-statement value come from the engine unchanged.
        if (token.text === 'do') return this.parseDoBlock();
        // `function(x) { … }`, the function literal of JavaScript: the
        // fixit makes it `(x) => { … }`. The body is parsed so that its
        // own errors show.
        if (
          token.text === 'function' &&
          this.peek(1).type === 'OPEN_PAREN' &&
          !this.peek(1).precededByLinebreak
        )
          return this.parseFunctionKeywordLiteral();
        // `break`/`continue` are statements, but Epsil's statement-bearing
        // forms are expressions: a `match` case body and a conditional branch
        // are expressions, not blocks. Admitting them here is what makes
        // `match x { 1 => break }` work inside a loop — and, outside one,
        // turns a confusing `reserved-word` into the precise
        // `control-outside-loop`.
        if (token.text === 'break' || token.text === 'continue')
          return this.parseLoopControl();
        // A whole loop in expression position (`timing(for k in ks { … })`) is
        // parsed as the `do` block it needs.
        if (
          (token.text === 'for' || token.text === 'while') &&
          this.atLoopInExpression()
        )
          return this.parseLoopInExpression();
        // `let`, `const`, `while` and `for` head statements and never start
        // an expression: an operand that is missing before one that starts a
        // line (`let a = 1 +` and then `let b = 2`) is reported where it is
        // missing, and the statement that the word heads parses. On the same
        // line (`y = while`), the word is a `reserved-word` error.
        if (
          token.precededByLinebreak &&
          STATEMENT_ONLY_HEADS.has(token.text as string)
        )
          return null;
        // `std::pi`: a qualified name. The `::` abuts the module name, as
        // the dot of a field clause abuts its base.
        if (
          this.peek().type === 'OPERATOR' &&
          this.peek().text === '::' &&
          !this.peek().precededByWhitespace
        )
          return this.parseQualifiedName();
        return this.parseSymbol();
      case 'VERBATIM_SYMBOL':
        return this.parseVerbatimSymbol();
      case 'OPEN_PAREN':
        return this.parseParenthesized();
      case 'OPEN_BRACKET':
        return this.parseList();
      case 'OPEN_BRACE':
        // Function literals, pipeline stages and match cases share this rule.
        if (
          this.pos > 0 &&
          this.operatorText(this.tokens[this.pos - 1]) === '=>'
        )
          return this.parseBlock(true);
        return this.parseBrace();
      case 'LATEX_ISLAND':
        return this.parseLatexIsland();
      default:
        // Prefix operators are handled by `parseUnary`; anything else in
        // primary position (an infix operator, a stray bracket, …) is not a
        // primary.
        return null;
    }
  }

  //
  // ─── Numbers ──────────────────────────────────────────────────────────────
  //

  /** Lower to std::quantity so neither the constructor nor any of the
   * units can be shadowed by local bindings. Validate the names only
   * after the grammar has settled the complete suffix. */
  private parseQuantityOrNumber(): MathJsonExpression {
    const start = this.current.start;
    const last = unitEnd(this.source, this.tokens, this.pos);
    const number = this.parseNumber();
    if (this.pos > last) return number;
    if (this.strideWord() && this.brackets.some((b) => this.indexOpens.has(b)))
      return number;

    // In `{a: 1 b: 2}`, leave the next key to the list parser so
    // it can suggest the missing comma, even when the key names a unit.
    if (
      this.brackets.at(-1)?.type === 'OPEN_BRACE' &&
      (this.tokens[this.pos - 2]?.text === ':' ||
        this.tokens[this.pos - 2]?.text === '->') &&
      (isValueColon(this.peek()) || this.peek().text === '->')
    )
      return number;

    const from = this.current.start;
    const end = this.tokens[last].end;
    // A suffix belongs to one number. Reject the easy misreading of
    // `10^3 m` as a thousand metres instead of 10 raised to a length.
    let before = this.pos - 2;
    if (['+', '-'].includes(this.tokens[before]?.text)) before--;
    if (['^', '**'].includes(this.tokens[before]?.text))
      this.error(['ambiguous-unit', 'exponent'], from, end);
    let unit = '';
    let denominator = false;
    // A parenthesized denominator (`J/(mol*K)`) is the last factor of the
    // unit (`unitEnd()`): a `*` inside it is not ambiguous.
    let grouped = false;
    while (this.pos <= last) {
      const t = this.advance();
      let text = this.source.slice(t.start, t.end).normalize('NFC');
      // The lexer reports `⋅` as an unknown character: here it is a product.
      if (text === UNIT_DOT) text = '*';
      else this.harvest(t);
      if (t.type === 'OPEN_PAREN') grouped = true;
      // The string grammar groups everything after a slash. Avoid silently
      // reading m/s/s as m/(s/s), or m/s*s as m/(s*s).
      if (!grouped && denominator && (text === '/' || text === '*')) {
        this.error(['ambiguous-unit'], t.start, t.end);
        denominator = false;
      } else if (text === '/') denominator = true;
      if (t.type === 'SYMBOL') {
        const spelling = unitSpelling(text, t.start !== from || t.end !== end);
        if (spelling === text && !getUnitDimension(text))
          this.error(['unknown-unit', text], t.start, t.end);
        unit += spelling;
      } else if (t.type === 'SUPERSCRIPT') unit += '^' + t.value;
      else if (t.type === 'NUMBER') unit += text.replaceAll('_', '');
      else unit += text.replace('**', '^');
    }
    const next = this.current;
    if (
      next.start === end &&
      (next.type === 'SUPERSCRIPT' || ['^', '**'].includes(next.text))
    )
      this.error(['ambiguous-unit', 'power'], next.start, next.end);
    // After a parenthesized denominator, a tight `*` or `/` would read as
    // part of the denominator in the string grammar: `J/(mol*K)*s`.
    else if (
      grouped &&
      next.start === end &&
      (isUnitProduct(next.text) || next.text === '/')
    )
      this.error(['ambiguous-unit'], next.start, next.end);
    const callee = this.wrap(
      ['Module', this.wrap('quantity', from, from)],
      from,
      from
    );
    return this.wrap(
      ['Apply', callee, number, this.wrap({ str: unit }, from, end)],
      start,
      end
    );
  }

  private parseNumber(): MathJsonExpression {
    const token = this.advance();
    this.harvest(token);
    return this.wrap(
      { num: numberPayload(token.text, false) },
      token.start,
      token.end
    );
  }

  //
  // ─── Symbols ──────────────────────────────────────────────────────────────
  //

  private parseSymbol(): MathJsonExpression {
    const token = this.advance();
    this.harvest(token);

    // `NaN` and `Infinity` are numeric constants, not plain symbols. `oo`
    // is an input alias for `Infinity` (the type grammar's spelling; the
    // serializer emits the canonical `Infinity`).
    // `Indeterminate` is an input spelling of `NaN`.
    if (token.text === 'NaN' || token.text === 'Indeterminate')
      return this.wrap({ num: 'NaN' }, token.start, token.end);
    if (token.text === 'Infinity' || token.text === 'oo')
      return this.wrap({ num: '+Infinity' }, token.start, token.end);

    // `true`/`false` are reserved-word input aliases for the boolean constants
    // `True`/`False` (the serializer emits the capitalized spelling). Handled
    // here, before the reserved-word rejection below, so they parse in
    // expression position; a `let true = …` binding is still rejected in
    // `parseDeclaration`.
    if (token.text === 'true')
      return this.wrap({ sym: 'True' }, token.start, token.end);
    if (token.text === 'false')
      return this.wrap({ sym: 'False' }, token.start, token.end);

    // A HARD-reserved word — a literal, or a head/word operator the grammar
    // claims — is rejected in expression position: `y = while` is a keyword out
    // of place, not a symbol reference. The verbatim `` `word` `` form (handled
    // by `parseVerbatimSymbol`) still works. Word operators such as `in` reach
    // here only out of position; in place they are consumed by the Pratt loop
    // before a primary is attempted.
    //
    // Merely *reserved* words (`set`, `with`, `label`, …) are ordinary symbols:
    // their constructs do not exist, so nothing claims them. See
    // `reserved-words.ts` for the two tiers.
    if (HARD_RESERVED_WORDS.has(token.text))
      this.error(['reserved-word', token.text], token.start, token.end);

    return this.wrap({ sym: token.text }, token.start, token.end);
  }

  /**
   * A qualified name `std::name`, the cursor on the module name: the
   * definition of `name` in the standard library, also where a binding of
   * the program shadows the name. It lowers to `["Module", name]`, with the
   * name as written (`std::pi` is `["Module", "pi"]`): the resolution pass
   * (`resolveLibraryNames()`) rewrites an Epsil spelling to the library name,
   * as it does for a free `pi`. A call `std::floor(2.5)` is the postfix call
   * clause applied to this node, `["Apply", ["Module", "floor"], 2.5]`.
   *
   * `std` is not a reserved word and not a binding, so `let std = 5` is
   * legal and `std::pi` still names the library constant in that program.
   * The other module names are the namespaces of the program
   * (`import "./geometry.epsil" as g`): `g::area` lowers to
   * `["Module", "area", "g"]`, which the engine resolves through the import.
   * Another name before `::` is the error `unknown-module`. A qualified name does not nest (`std::a::b`), and
   * `std::` must be followed by a name. Each of these errors gives an `Error`
   * node, so that the program is never read with another meaning.
   */
  private parseQualifiedName(): MathJsonExpression {
    const moduleToken = this.advance();
    this.harvest(moduleToken);
    const separator = this.advance(); // '::'
    const nameToken = this.current;
    if (nameToken.type !== 'SYMBOL' && nameToken.type !== 'VERBATIM_SYMBOL') {
      this.error(['symbol-expected'], separator.start, separator.end);
      return this.wrap(
        ['Error', { str: 'symbol-expected' }] as MathJsonExpression[],
        moduleToken.start,
        separator.end
      );
    }
    this.advance();
    this.harvest(nameToken);
    const name =
      nameToken.type === 'VERBATIM_SYMBOL'
        ? (nameToken.value ?? '')
        : nameToken.text;
    let end = nameToken.end;
    let nested = false;
    while (this.current.type === 'OPERATOR' && this.current.text === '::') {
      const extra = this.advance();
      if (!nested)
        this.error(['unexpected-symbol', extra.text], extra.start, extra.end);
      nested = true;
      end = extra.end;
      const next: Token = this.current;
      if (next.type === 'SYMBOL' || next.type === 'VERBATIM_SYMBOL')
        end = this.advance().end;
    }
    if (nested)
      return this.wrap(
        ['Error', { str: 'unexpected-symbol' }] as MathJsonExpression[],
        moduleToken.start,
        end
      );
    // `g::name`, with `g` a namespace of the program: the name in the
    // module that `g` names, resolved by the engine.
    if (this.namespaceNames.has(moduleToken.text))
      return this.wrap(
        [
          'Module',
          this.wrap({ sym: name }, nameToken.start, nameToken.end),
          this.wrap(
            { sym: moduleToken.text },
            moduleToken.start,
            moduleToken.end
          ),
        ] as MathJsonExpression[],
        moduleToken.start,
        end
      );
    if (moduleToken.text !== 'std') {
      this.error(
        ['unknown-module', moduleToken.text],
        moduleToken.start,
        moduleToken.end
      );
      return this.wrap(
        [
          'Error',
          { str: 'unknown-module' },
          { str: moduleToken.text },
        ] as MathJsonExpression[],
        moduleToken.start,
        end
      );
    }
    return this.wrap(
      [
        'Module',
        this.wrap({ sym: name }, nameToken.start, nameToken.end),
      ] as MathJsonExpression[],
      moduleToken.start,
      end
    );
  }

  private parseVerbatimSymbol(): MathJsonExpression {
    const token = this.advance();
    this.harvest(token);
    return this.wrap({ sym: token.value ?? '' }, token.start, token.end);
  }

  //
  // ─── LaTeX islands ────────────────────────────────────────────────────────
  //
  // A `$…$` island is a primary. Its inner LaTeX is parsed by an **injected**
  // parser (`parseLatex`, a structural mirror of the engine's `ILatexSyntax`
  // injection — `src/epsil` never statically imports `latex-syntax`). The
  // returned MathJSON is spliced in raw (Epsil owns canonicalization) with its
  // `sourceOffsets` set to the island's Epsil-source range. Without an injected
  // parser, an island is a `latex-parsing-unavailable` diagnostic. An
  // unterminated island already carries a lexer diagnostic, surfaced here.
  //

  private parseLatexIsland(): MathJsonExpression {
    const token = this.advance();
    this.harvest(token); // surface an unterminated-island lexer diagnostic
    const span = token.island!;
    const latex = this.source.slice(span.start, span.end);

    if (!this.parseLatex) {
      this.error(['latex-parsing-unavailable'], token.start, token.end);
      // "Errors are values": splice an Error node so parsing continues cleanly.
      return this.wrap(
        ['Error', { str: 'latex-parsing-unavailable' }] as MathJsonExpression[],
        token.start,
        token.end
      );
    }

    // Splice the imported MathJSON as a primary, tagging it with the island's
    // Epsil-source range. Diagnostics *inside* the LaTeX (engine `["Error", …]`
    // nodes) stay embedded in the returned expression (v0 does not translate
    // them into `ParsingDiagnostic`s).
    const value = this.parseLatex(latex, this.baseOffset + token.start);
    return this.wrap(value, token.start, token.end);
  }

  //
  // ─── Strings ──────────────────────────────────────────────────────────────
  //

  private parseString(): MathJsonExpression {
    const token = this.advance();
    this.harvest(token);

    const parts = token.parts ?? [''];

    // Extended strings (`#"…"#`) contain no escape sequences and no
    // interpolation. Emit the cooked text directly so embedded `"` and `\`
    // remain unchanged.
    if (token.text[0] === '#') {
      const raw = parts.map((p) => (typeof p === 'string' ? p : '')).join('');
      return this.wrap({ str: raw }, token.start, token.end);
    }

    // Fold cooked segments and parsed interpolations into strings and
    // expressions.
    const values: (string | MathJsonExpression)[] = [];
    let previous: string | undefined;
    // With `pragmasAsWritten`, a string that holds the value of a pragma
    // (`"at {#time}"`) carries the key `pragma`: the same text with the name
    // of the pragma where its value is (`at #time`).
    let written = '';
    let hasPragma = false;
    const flush = (): void => {
      if (previous === undefined) return;
      values.push(
        hasPragma
          ? ({ str: previous, pragma: written } as MathJsonExpression)
          : previous
      );
      previous = undefined;
      written = '';
      hasPragma = false;
    };

    for (const part of parts) {
      if (typeof part === 'string') {
        previous = (previous ?? '') + part;
        written += part;
        continue;
      }
      const expr = this.parseInterpolation(part);
      if (expr === null) continue;
      if (isStringObject(expr)) {
        previous = (previous ?? '') + expr.str;
        const name = (expr as { pragma?: unknown }).pragma;
        if (typeof name === 'string') hasPragma = true;
        written += typeof name === 'string' ? name : expr.str;
      } else {
        flush();
        values.push(expr);
      }
    }
    flush();

    if (values.length === 1 && typeof values[0] === 'string')
      return this.wrap({ str: values[0] }, token.start, token.end);
    if (values.length === 1 && isStringObject(values[0] as MathJsonExpression))
      return this.wrap(values[0], token.start, token.end);

    const parts2: MathJsonExpression[] = values.map((x) =>
      typeof x === 'string' ? { str: x } : x
    );
    return this.wrap(
      ['String', ...parts2] as MathJsonExpression[],
      token.start,
      token.end
    );
  }

  /** Recursively parse a `{…}` interpolation span (offset-shifted so its
   * diagnostics and `sourceOffsets` are absolute). Returns `null` for an empty
   * interpolation. */
  private parseInterpolation(span: SourceSpan): MathJsonExpression | null {
    const sub = new Parser(this.source.slice(span.start, span.end), {
      url: this.url,
      offset: this.baseOffset + span.start,
      parseLatex: this.parseLatex,
      allowHostPragmas: this.allowHostPragmas,
      pragmasAsWritten: this.pragmasAsWritten,
      deadline: this.deadline,
      isLibraryFunction: this.isLibraryFunction,
      span: true,
      // An unclosed hole runs to the end of the source.
      endsInput: this.endsInput && span.end >= this.source.length,
      // A copy: a `function` statement in the interpolation does not count
      // after it.
      functionNames: new Set(
        this.functionNameScopes.flatMap((names) => [...names])
      ),
      // The sub-parser recurses on THIS parser's JavaScript stack, so it
      // continues the enclosing expression descent rather than starting a
      // fresh one: seeding it with the current depth makes nested `{…}`
      // spans share the single `MAX_EXPRESSION_NESTING` budget instead of
      // each level restarting at zero and overflowing the real stack.
      nestingDepth: this.expressionNesting,
      namespaceNames: new Set(this.namespaceNames),
    });
    const value = sub.parseProgram();
    if (
      value === null &&
      sub.diagnostics.length === 0 &&
      this.source[span.start - 1] === '{' &&
      this.source[span.end] === '}'
    )
      this.diagnostics.push({
        severity: 'error',
        message: ['expression-expected'],
        range: [
          this.baseOffset + span.start - 1,
          this.baseOffset + span.end + 1,
        ],
      });
    for (const d of sub.diagnostics) this.diagnostics.push(d);
    return value;
  }

  /**
   * Parse the ASCII translation of a script token (`token.value`, see
   * `tokens.ts`) as an expression: the exponent of `xⁿ⁺¹` is the parse of
   * `n+1`. Every script character translates to one ASCII character of the
   * same UTF-16 length, so the sub-parser is offset by the token's start and
   * its diagnostics and `sourceOffsets` point into the original source.
   * Returns `null`, after a diagnostic, for a run that is not an expression
   * (`x⁺`).
   */
  private parseScript(token: Token): MathJsonExpression | null {
    const sub = new Parser(token.value ?? '', {
      url: this.url,
      offset: this.baseOffset + token.start,
      parseLatex: this.parseLatex,
      allowHostPragmas: this.allowHostPragmas,
      pragmasAsWritten: this.pragmasAsWritten,
      deadline: this.deadline,
      isLibraryFunction: this.isLibraryFunction,
      nestingDepth: this.expressionNesting,
      span: true,
      endsInput:
        this.endsInput && token === this.tokens[this.tokens.length - 2],
    });
    const value = sub.parseProgram();
    for (const d of sub.diagnostics) this.diagnostics.push(d);
    if (value === null) {
      if (sub.diagnostics.length === 0)
        this.error(['expression-expected'], token.start, token.end);
      return null;
    }
    return value;
  }

  //
  // ─── Parenthesized expression ─────────────────────────────────────────────
  //

  /**
   * A parenthesized construct: `(a)` → the inner expression `a`; `(a, b)` →
   * `["Tuple", a, b]`; `()` → diagnostic (no empty tuple in v0).
   */
  private parseParenthesized(): MathJsonExpression | null {
    // Parentheses are the EXPLICIT comparison spelling: `a = (b = 5)` says
    // "assign a the value of b == 5" on purpose, so it must not be reported as
    // an accidental chained assignment. Restoring the bare-`=` marker to what
    // it was BEFORE the group — so nothing created inside it can be matched by
    // identity afterwards — is what distinguishes it from bare `a = b = 5`.
    const outerBareEqual = this.lastBareEqualNode;
    try {
      return this.parseParenthesizedBody();
    } finally {
      this.lastBareEqualNode = outerBareEqual;
    }
  }

  private parseParenthesizedBody(): MathJsonExpression | null {
    const diagBefore = this.diagnostics.length;
    // Allow `bare-symbol : Type` elements so a typed mapsto parameter list
    // `(x: integer) => …` parses (a `:` has no infix parselet, so it would
    // otherwise die with `closing-bracket-expected`).
    //
    // Spread elements are admitted for the same reason: `(a, ...rest) => …`
    // is a mapsto parameter list whose last parameter is a REST parameter, and
    // `...` has no prefix parselet either. A group that turns out NOT to be a
    // parameter list is diagnosed below, exactly as a stray annotation is.
    const { values, open, end, typed } = this.parseBracketedList(
      'CLOSE_PAREN',
      ')',
      true,
      /* allowSpread */ true
    );

    if (values.length === 0) {
      // An empty `()` immediately before a mapsto arrow is a zero-parameter
      // lambda parameter list: `() => expr` → `["Function", body]`. Emit an
      // empty `Tuple` so `mapstoParams` yields no parameters. Anywhere else,
      // an empty parenthesis is a diagnostic (no empty tuple in v0). A `->`
      // here is the wrong-arrow spelling of the same lambda — let it through
      // so `combineInfix` diagnoses (`mapsto-arrow-expected`) and recovers.
      if (this.atLambdaArrow())
        return this.wrap(['Tuple'] as MathJsonExpression[], open.start, end);
      if (this.diagnostics.length === diagBefore)
        this.error(['expression-expected'], open.start, end);
      return null;
    }
    // A spread element is only meaningful in a mapsto parameter list, where it
    // is the rest parameter. Anywhere else a parenthesized `...x` is a group
    // with no reading at all — a call argument list and a collection literal
    // parse their own spreads — so report it and drop the element.
    if (!this.atLambdaArrow()) {
      for (let i = values.length - 1; i >= 0; i--) {
        if (fnOps(values[i])?.[0] !== 'Spread') continue;
        const o = nodeOffsets(values[i]);
        this.error(
          ['unexpected-symbol', '...'],
          o ? o[0] - this.baseOffset : open.start,
          o ? o[1] - this.baseOffset : end
        );
        values.splice(i, 1);
      }
      if (values.length === 0) return null;
    }
    // A type annotation is only meaningful in a mapsto parameter list. If the
    // annotated group is not the LHS of a `=>`, it is a type annotation in an
    // invalid position. A following `->` is exempt: that is the wrong-arrow
    // spelling of a lambda, and `combineInfix` reports the ONE real problem
    // (`mapsto-arrow-expected`) instead of a spurious `:` complaint.
    if (typed && !this.atLambdaArrow()) {
      // A DESTRUCTURING PATTERN in a lambda parameter list — `((p: integer,
      // q)) => …`, `(x, (p: integer, q)) => …` — is the one shape where the
      // annotation is not merely misplaced but meaningless: a pattern position
      // binds a name by position and states no type, so say that instead of
      // complaining about the `:`. Recognized by the group being multi-valued
      // (so pattern-shaped, not a parenthesized single parameter) and closing
      // into a run of `)` that ends at the arrow.
      const isPatternElement =
        values.length >= 2 && this.atLambdaArrowPastCloseParens();
      // Underline the first ANNOTATED element — with several elements the last
      // one usually carries no annotation (`((p: integer, q)) => …`). Outside a
      // pattern the group is a single value, where last and annotated coincide.
      const annotated = isPatternElement
        ? (values.find((v) => fnOps(v)?.[0] === 'Typed') ??
          values[values.length - 1])
        : values[values.length - 1];
      const o = nodeOffsets(annotated);
      this.error(
        isPatternElement
          ? ['pattern-element-annotation']
          : ['unexpected-symbol', ':'],
        o ? o[0] - this.baseOffset : open.start,
        o ? o[1] - this.baseOffset : end
      );
    }
    // A single value is a parenthesized expression, not a 1-tuple. Record the
    // node so a mapsto LHS can tell `((p, q)) => …` — ONE destructured
    // parameter — from `(p, q) => …`, two parameters. The redundant
    // parentheses are the whole difference between the two spellings, and they
    // leave no other trace: the group returns its content node, whose span
    // covers only the inner parentheses. See `mapstoParams`.
    if (values.length === 1) {
      // A number or string literal is a MathJSON primitive, not an object, so
      // it cannot be held weakly — and it can never be a parameter list.
      if (typeof values[0] === 'object' && values[0] !== null)
        this.redundantlyParenthesized.add(values[0]);
      this.markParenthesized(values[0], open.start, end);
      return values[0];
    }
    return this.wrap(
      ['Tuple', ...values] as MathJsonExpression[],
      open.start,
      end
    );
  }

  //
  // ─── Collections and dictionaries ─────────────────────────────────────────
  //

  /** `[a, b]` → `["List", a, b]`; `[]` → `["List"]`. A `...expr` element is
   * a spread (`["Spread", expr]`), spliced by `List`'s canonicalization:
   * `[...xs, c]` canonicalizes to `ListJoin(xs, [c])`, whose result is always
   * a list (`canonicalList`, `library/collections.ts`). */
  private parseList(): MathJsonExpression {
    const { values, open, end, comprehension } = this.parseBracketedList(
      'CLOSE_BRACKET',
      ']',
      false,
      /* allowSpread */ true,
      false,
      false,
      /* allowComprehension */ true
    );
    // `[body for x in xs]` — a list comprehension is the engine's
    // `Comprehension`, a lazy indexed collection like `map()` and `Range`: it
    // enumerates when it is indexed, aggregated or iterated.
    if (comprehension !== undefined)
      return this.wrap(comprehension, open.start, end);
    return this.wrap(
      ['List', ...values] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /**
   * A brace construct is a dictionary: `{}` is the empty
   * `Dictionary`, and every element is a `key: value` pair, a shorthand name or a `...d`
   * merge. Braces do not make a set: a literal whose elements are values
   * (`{1, 2}`) or a comprehension whose body is a value (`{x for x in xs}`)
   * is a `brace-set-literal` error, with a fixit to `set(…)` or
   * `setFrom([…])`, and is recovered as that set.
   */
  private parseBrace(): MathJsonExpression {
    // A brace whose first word heads a statement (`let y = { let s = 0 … }`) is
    // the block of another language: no dictionary or set starts with such a
    // word. It is parsed as the `do` block it means, so the statements in it
    // parse, and the fixit inserts `do`.
    const first = this.peek();
    if (first.type === 'SYMBOL' && BLOCK_ONLY_HEADS.has(first.text as string)) {
      const block = this.parseBlock();
      const start = this.localStart(block);
      const end = this.localEnd(block);
      if (start !== undefined && end !== undefined) {
        this.reportBraceSet(start, end, 'do {', '}');
        // The range is the `{`, where `do` goes, not the lines of the block.
        const reported = this.diagnostics[this.diagnostics.length - 1];
        reported.range = [this.baseOffset + start, this.baseOffset + start + 1];
      }
      return block;
    }

    // `{}` → empty Dictionary.
    if (this.peek().type === 'CLOSE_BRACE') {
      const open = this.advance(); // `{`
      const close = this.advance(); // `}`
      return this.wrap(['Dictionary'], open.start, close.end);
    }
    const { values, open, end, comprehension } = this.parseBracketedList(
      'CLOSE_BRACE',
      '}',
      false,
      /* allowSpread */ true,
      false,
      /* dictionary */ true,
      /* allowComprehension */ true
    );

    // A brace comprehension: `{k: v for …}` builds a DICTIONARY from the
    // `(key, value)` pairs the comprehension produces (the key is an
    // expression here — it is evaluated, unlike the unquoted literal key of
    // `{one: 1}`, which becomes a string), as `DictionaryFrom`, so the
    // dictionary keeps the last value of a repeated key. A body that is not
    // a pair is the set `setFrom([body for …])` written with braces.
    if (comprehension !== undefined) {
      const body = operand(comprehension, 1);
      if (body !== null && operator(body) === 'KeyValuePair') {
        const bodyOffsets = nodeOffsets(body);
        const pair = this.wrap(
          [
            'Tuple',
            this.comprehensionKey(operand(body, 1) ?? 'Nothing'),
            operand(body, 2) ?? 'Nothing',
          ] as MathJsonExpression[],
          bodyOffsets ? bodyOffsets[0] - this.baseOffset : open.start,
          bodyOffsets ? bodyOffsets[1] - this.baseOffset : end
        );
        const clauses = operands(comprehension).slice(1);
        return this.wrap(
          [
            'DictionaryFrom',
            this.wrap(
              [
                operator(comprehension),
                pair,
                ...clauses,
              ] as MathJsonExpression[],
              open.start,
              end
            ),
          ] as MathJsonExpression[],
          open.start,
          end
        );
      }
      this.reportBraceSet(open.start, end, 'setFrom([', '])');
      return this.wrap(
        ['SetFrom', comprehension] as MathJsonExpression[],
        open.start,
        end
      );
    }

    // Decide before expanding names so `{1, x}` still offers `set(1, x)`.
    const shorthand = (v: MathJsonExpression) =>
      symbolNameOf(v) !== null &&
      !this.isLiteralWordNode(v) &&
      this.outerStart(v) === this.localStart(v);
    if (
      values.some((v) => operator(v) === 'KeyValuePair') ||
      values.every((v) => operator(v) === 'Spread' || shorthand(v))
    ) {
      const entries = values.map((v) =>
        shorthand(v)
          ? this.wrap(
              ['KeyValuePair', keyToString(v), v],
              this.localStart(v)!,
              this.localEnd(v)!
            )
          : v
      );
      return this.buildDictionary(entries, open.start, end);
    }

    // A brace that holds one `name = value` is the block of another
    // language (`x => { a = 2 }`): the fixit makes it a `do` block.
    if (values.length === 1 && this.isSingleEqualsEquation(values[0]))
      this.reportBraceSet(open.start, end, 'do {', '}');
    else this.reportBraceSet(open.start, end, 'set(', ')');
    return this.wrap(
      ['Set', ...values] as MathJsonExpression[],
      open.start,
      end
    );
  }

  /** The key of a dictionary comprehension `{key: value for …}`. The key is
   * already an expression there, but `{[key]: value}` is how a literal
   * computes a key, so a key written in brackets with one expression is that
   * expression: `{["a{k}"]: k for k in ks}` is `{"a{k}": k for k in ks}`. A
   * list is never a valid key, so no valid program changes. Brackets with no
   * expression, several expressions or a spread are the
   * `computed-key-expression-expected` error, as in a literal. */
  private comprehensionKey(key: MathJsonExpression): MathJsonExpression {
    // The same test as the computed key of a literal (`buildDictionary`).
    if (operator(key) !== 'List') return key;
    const computed = operand(key, 1);
    if (
      computed === null ||
      operator(computed) === 'Spread' ||
      operands(key).length !== 1
    ) {
      const start = this.localStart(key);
      const end = this.localEnd(key);
      if (start !== undefined && end !== undefined)
        this.error(['computed-key-expression-expected'], start, end);
      return key;
    }
    return computed;
  }

  /** Whether `node` is an `Equal` written with `=` (not `==`): the parser
   * gives both the same node, so only the source between its operands tells
   * them apart. */
  private isSingleEqualsEquation(node: MathJsonExpression): boolean {
    if (operator(node) !== 'Equal' || operands(node).length !== 2) return false;
    const gapStart = this.localEnd(operand(node, 1)!);
    const gapEnd = this.localStart(operand(node, 2)!);
    if (gapStart === undefined || gapEnd === undefined) return false;
    return /^\s*=(?!=)/.test(this.source.slice(gapStart, gapEnd));
  }

  /** Report a set written with braces, `{…}` from the local `start` to
   * `end`, with a fixit that replaces the opening brace by `opening` and the
   * closing brace by `closing` (`set(…)`, `setFrom([…])`, `do {…}`, whose
   * closing brace stays). The fixit is left out when the literal has no
   * closing brace. */
  private reportBraceSet(
    start: number,
    end: number,
    opening: string,
    closing: string
  ): void {
    const diagnostic: ParsingDiagnostic = {
      severity: 'error',
      message: ['brace-set-literal', opening],
      range: [this.baseOffset + start, this.baseOffset + end],
    };
    if (this.source[end - 1] === '}')
      diagnostic.fixits = [
        [this.baseOffset + start, this.baseOffset + start + 1, opening],
        ...(closing === '}'
          ? []
          : [
              [this.baseOffset + end - 1, this.baseOffset + end, closing] as [
                number,
                number,
                string,
              ],
            ]),
      ];
    this.diagnostics.push(diagnostic);
  }

  /** Assemble a `Dictionary` from parsed brace elements. Every element must be
   * a `key: value` pair; unquoted symbol keys become strings; duplicate keys
   * are diagnosed. */
  private buildDictionary(
    elements: MathJsonExpression[],
    start: number,
    end: number,
    pattern = false
  ): MathJsonExpression {
    const entries: MathJsonExpression[] = [];
    const seenKeys = new Set<string>();

    for (const el of elements) {
      // A `...d` merge entry passes through verbatim: the `Dictionary`
      // canonical handler owns the merge lowering (last-wins on key
      // collisions — see `library/collections.ts`). The parser's
      // duplicate-key diagnostic below deliberately covers LITERAL keys
      // only — and only literals NOT separated by a spread: a literal key
      // reappearing after a `...d` is the documented override idiom
      // (`{"a": 1, ...d, "a": 2}`), not a typo, so the seen-set resets
      // here.
      if (operator(el) === 'Spread') {
        entries.push(el);
        seenKeys.clear();
        continue;
      }
      if (operator(el) !== 'KeyValuePair') {
        const o = nodeOffsets(el);
        this.error(
          ['dictionary-key-value-expected'],
          o ? o[0] - this.baseOffset : start,
          o ? o[1] - this.baseOffset : end
        );
        continue;
      }
      const key = keyToString(operand(el, 1));
      const value = operand(el, 2) ?? 'Nothing';
      // A computed entry is a one-pair merge. DictionaryFrom evaluates
      // the key and checks that it is a string, just as in a comprehension.
      if (!pattern && operator(key) === 'List') {
        const from = this.localStart(el) ?? start;
        const to = this.localEnd(el) ?? end;
        const computed = operand(key, 1);
        if (
          computed === null ||
          operator(computed) === 'Spread' ||
          operands(key).length !== 1
        ) {
          this.error(
            ['computed-key-expression-expected'],
            from,
            this.localEnd(key) ?? to
          );
          continue;
        }
        const pair = this.wrap(['Tuple', computed, value], from, to);
        const list = this.wrap(['List', pair], from, to);
        const entry = this.wrap(['DictionaryFrom', list], from, to);
        entries.push(this.wrap(['Spread', entry], from, to));
        seenKeys.clear();
        continue;
      }
      const keyName = stringValue(key);
      if (keyName !== null) {
        if (seenKeys.has(keyName)) {
          const o = nodeOffsets(el);
          this.error(
            ['duplicate-dictionary-key', keyName],
            o ? o[0] - this.baseOffset : start,
            o ? o[1] - this.baseOffset : end
          );
          continue;
        }
        seenKeys.add(keyName);
      }
      const o = nodeOffsets(el);
      entries.push(
        this.wrap(
          ['KeyValuePair', key, value] as MathJsonExpression[],
          o ? o[0] - this.baseOffset : start,
          o ? o[1] - this.baseOffset : end
        )
      );
    }

    return this.wrap(
      ['Dictionary', ...entries] as MathJsonExpression[],
      start,
      end
    );
  }

  /** A dictionary written directly after an arrow needs parentheses
   * and may still use old separators. Leave pairs inside values alone. */
  private dictionaryBodyEdits(first: number): Fixit[] {
    const edits: Fixit[] = [];
    let depth = 0;
    let key = true;
    for (let i = first; i < this.pos; i++) {
      const t = this.tokens[i];
      if (t.type.startsWith('OPEN_')) depth++;
      else if (t.type.startsWith('CLOSE_')) depth--;
      else if (depth === 0) {
        if (t.type === 'COMMA') key = true;
        else if (isValueColon(t) || t.text === '...') key = false;
        else if (key && this.operatorText(t) === '->') {
          edits.push(this.dictionaryArrowEdit(t, i === first));
          if (i === first && this.tokens[i + 1]?.type === 'COMMA') {
            const comma = this.tokens[++i];
            edits.push([
              this.baseOffset + comma.start,
              this.baseOffset + comma.end,
              '',
            ]);
          } else key = false;
        }
      }
    }
    return edits;
  }

  /** A retired dictionary arrow is an error with a local migration edit.
   * A bare marker contributes no entry, so remove its comma as well. */
  private consumeDictionarySeparator(marker = false): void {
    if (!marker && isValueColon(this.current)) {
      this.consumeValueColon();
      return;
    }
    const arrow = this.advance();
    const start = this.baseOffset + arrow.start;
    const end = this.baseOffset + arrow.end;
    const fixits: Fixit[] = [this.dictionaryArrowEdit(arrow, marker)];
    if (marker && this.check('COMMA')) {
      const comma = this.advance();
      fixits.push([
        this.baseOffset + comma.start,
        this.baseOffset + comma.end,
        '',
      ]);
    }
    this.diagnostics.push({
      severity: 'error',
      message: ['legacy-dictionary-arrow'],
      range: [start, end],
      fixits,
    });
  }

  private dictionaryArrowEdit(arrow: Token, marker: boolean): Fixit {
    const start = arrow.start;
    const end = arrow.end;
    if (marker) return [this.baseOffset + start, this.baseOffset + end, ''];
    return [
      this.baseOffset + (this.source[start - 1] === ' ' ? start - 1 : start),
      this.baseOffset + end,
      /\s/.test(this.source[end]) ? ':' : ': ',
    ];
  }

  /** Consume the `:` of a named argument or dictionary value. `:` is not in
   * Epsil's operator table, so the lexer's maximal munch glues it to any
   * following operator characters (the `:-` of `f(a:-1)` is ONE token). When
   * that happened, rewrite the current token in place to drop the leading `:`,
   * leaving the remainder (`-`) to start the value expression. The rewritten
   * token's `start` advances by one so diagnostics still point at the right
   * character. Mirrors `consumeAlternativeSeparator()`, which splits a munched
   * `|` the same way. */
  private consumeValueColon(): void {
    const t = this.current;
    if (t.text === ':') {
      this.advance();
      return;
    }
    this.tokens[this.pos] = {
      ...t,
      text: t.text.slice(1),
      start: t.start + 1,
      precededByWhitespace: false,
      precededByLinebreak: false,
    };
  }

  /**
   * Parse a comma-separated list of expressions delimited by the current
   * opening bracket and `closeType`. Trailing commas are allowed. On a missing
   * or mismatched closer, a `closing-bracket-expected` diagnostic is emitted
   * and (for a mismatched closer) the stray bracket is consumed for recovery.
   *
   * `allowNamedArgs` admits the named-argument production `name: value`, and
   * is passed only by `parseCall` — a `name: value` element means a type guard
   * in pattern position and a lambda parameter annotation in a mapsto list, so
   * the production is claimed in call argument lists and nowhere else.
   *
   * `allowComprehension` admits a `for` clause after a FIRST plain element
   * (`[x^2 for x in xs]`, `{k: v for k in ks}`): the element is the body of
   * a comprehension, the clauses run to the closer, and the result is
   * returned as `comprehension` (see `parseComprehensionClauses`) with an
   * empty `values`. Passed by the list and brace literals only; a `for` after
   * a second element or a spread follows the ordinary
   * closing-bracket error path.
   */
  private parseBracketedList(
    closeType: TokenType,
    closeText: string,
    allowTypedParams = false,
    allowSpread = false,
    allowNamedArgs = false,
    dictionary = false,
    allowComprehension = false
  ): {
    values: MathJsonExpression[];
    open: Token;
    end: number;
    typed: boolean;
    comprehension?: MathJsonExpression;
  } {
    const open = this.advance(); // the opening bracket
    this.brackets.push(open);
    // Only a call argument list admits named arguments, so this records
    // the `(` of every call argument list.
    if (allowNamedArgs) this.callArgumentOpens.add(open.start);

    const values: MathJsonExpression[] = [];
    let typed = false;
    let comprehension: MathJsonExpression | undefined;
    if (!this.check(closeType)) {
      for (;;) {
        if (dictionary && this.check('EOF')) {
          this.error(
            ['dictionary-entry-expected'],
            this.current.start,
            this.current.end
          );
          break;
        }
        // Recover the retired marker in `{->}` and `{->, ...d}`.
        if (
          dictionary &&
          this.pos > 0 &&
          this.tokens[this.pos - 1] === open &&
          this.operatorText(this.current) === '->' &&
          (this.peek().type === 'COMMA' || this.peek().type === closeType)
        ) {
          this.consumeDictionarySeparator(true);
          if (this.check(closeType)) break;
          continue;
        }
        // `...expr` — a spread element. In a CALL argument list the elements
        // of the tuple `expr` splice into the call's arguments (arguments are
        // tuple-shaped; a list does not spread there). In a LIST literal any
        // collection spreads (`List`'s canonicalization splices it).
        if (
          allowSpread &&
          this.check('OPERATOR') &&
          this.current.text === '...'
        ) {
          const dots = this.advance();
          const arg = this.parseExpression(0);
          if (arg === null) {
            this.reportUnexpected(this.current);
            this.recoverInBracket();
            break;
          }
          values.push(
            this.wrap(
              ['Spread', arg] as MathJsonExpression[],
              dots.start,
              this.outerEnd(arg) ?? this.previousEnd()
            )
          );
          if (!this.match('COMMA')) break;
          if (this.check(closeType)) break; // trailing comma
          continue;
        }
        // `name: value` — a named argument (call argument lists only), carried
        // to canonicalization as `["NamedArgument", {str: name}, value]`.
        // The name is a bare (or verbatim) symbol. `:` is not in Epsil's
        // operator table, so the lexer's maximal munch glues it to a following
        // operator character: the `:-` of `f(a:-1)` is one token. An OPERATOR
        // token merely STARTING with `:` therefore also opens a named
        // argument, and `consumeValueColon()` splits the leading `:`
        // off it so the remainder (`-`) starts the value expression — valid
        // syntax must not depend on the space in `f(a: -1)`. A token starting
        // with `:=` is excluded so `f(a := 1)` keeps its assignment reading,
        // and one starting with `::` so `f(std::pi)` keeps its qualified
        // name.
        if (
          allowNamedArgs &&
          (this.check('SYMBOL') || this.check('VERBATIM_SYMBOL')) &&
          isValueColon(this.peek())
        ) {
          const nameTok = this.advance();
          this.consumeValueColon();
          const name =
            nameTok.type === 'VERBATIM_SYMBOL'
              ? (nameTok.value ?? '')
              : nameTok.text;
          const value = this.parseExpression(0);
          if (value === null) {
            this.reportUnexpected(this.current);
            this.recoverInBracket();
            break;
          }
          values.push(
            this.wrap(
              [
                'NamedArgument',
                this.wrap({ str: name }, nameTok.start, nameTok.end),
                value,
              ] as MathJsonExpression[],
              nameTok.start,
              this.outerEnd(value) ?? this.previousEnd()
            )
          );
          if (!this.match('COMMA')) break;
          if (this.check(closeType)) break; // trailing comma
          continue;
        }
        if (allowNamedArgs)
          this.callArgumentStarts.set(open.start, this.current.start);
        const spanStart = this.current.start;
        let expr: MathJsonExpression | null;
        if (
          this.inIndex() &&
          ['..', '‥'].includes(this.current.text) &&
          this.current.type === 'OPERATOR'
        ) {
          this.advance();
          const upper =
            this.check('COMMA') || this.check(closeType)
              ? null
              : this.parseExpression(0);
          const step = upper && this.strideWord() ? this.parseStride() : null;
          expr = this.indexSpan(null, upper, step, spanStart);
        } else {
          expr = this.parseExpression(0, dictionary);
          if (
            expr &&
            operator(expr) === 'Range' &&
            this.strideWord() &&
            (this.inIndex() ||
              this.brackets.some((b) => this.indexOpens.has(b)))
          ) {
            const step = this.parseStride();
            // Only the parser's a..b has an implicit step without offsets.
            // A grouped range or Range(a,b,s) is already a complete value.
            const implicit = operand(expr, 3);
            if (
              !this.inIndex() ||
              implicit === null ||
              this.localStart(implicit) !== undefined ||
              (typeof expr === 'object' &&
                this.redundantlyParenthesized.has(expr))
            )
              this.error(['span-in-expression'], spanStart, this.previousEnd());
            expr = this.indexSpan(
              operand(expr, 1),
              operand(expr, 2),
              step,
              spanStart
            );
          }
        }
        if (expr === null) {
          this.reportUnexpected(this.current);
          this.recoverInBracket();
          break;
        }
        // The entire expression after `:` belongs to the entry, including
        // loose operators such as `??`, `|>` and `=>`.
        if (
          dictionary &&
          (isValueColon(this.current) ||
            this.operatorText(this.current) === '->')
        ) {
          const colon = this.current;
          this.consumeDictionarySeparator();
          const value = this.parseExpression(0);
          if (value === null) {
            this.reportUnexpected(this.current);
            this.recoverInBracket();
            break;
          }
          expr = this.wrap(
            ['KeyValuePair', expr, value] as MathJsonExpression[],
            this.outerStart(expr) ?? colon.start,
            this.outerEnd(value) ?? this.previousEnd()
          );
        }
        // `body for binding in collection …` — a comprehension. Only a first
        // plain element can be a body; the clauses run to the closer.
        // `body parallel for …` is a parallel comprehension: `parallel` is
        // a contextual keyword here, read only when a `for` follows it.
        if (
          allowComprehension &&
          values.length === 0 &&
          this.check('SYMBOL') &&
          (this.current.text === 'for' ||
            (this.current.text === 'parallel' &&
              this.peek(1).type === 'SYMBOL' &&
              this.peek(1).text === 'for'))
        ) {
          comprehension = this.parseComprehensionClauses(expr) ?? undefined;
          // The clauses run to the closer: anything else after the last
          // clause (`[x for x in xs |> sort]` — a pipe the clause grammar
          // does not admit unparenthesized) is diagnosed here, and the rest
          // of the bracket is skipped so the stray operator does not cascade
          // into the enclosing expression.
          if (
            comprehension !== undefined &&
            !this.check(closeType) &&
            this.current.type !== 'EOF'
          )
            this.error(
              ['unexpected-symbol', this.current.text],
              this.current.start,
              this.current.end
            );
          if (comprehension === undefined || !this.check(closeType))
            this.recoverInBracket();
          break;
        }
        // A `bare-symbol : Type` element is a typed lambda parameter
        // `["Typed", sym, {str: type}]` (only valid in a `( … ) =>` mapsto
        // parameter list; the caller checks the `=>` follows).
        // Comma-delimited, so `allowWhere` stays false (the default); an
        // anonymous literal's polytype is spelled on the DECLARATION
        // (`let f: (T) -> T where T = x => x`), which does admit a clause.
        let element = expr;
        if (
          allowTypedParams &&
          symbolNameOf(expr) !== null &&
          this.check('OPERATOR') &&
          this.current.text === ':'
        ) {
          const start = this.outerStart(expr) ?? this.current.start;
          const annotation = this.parseTypeAnnotation({ declaration: true });
          if (annotation !== null) {
            element = this.wrap(
              ['Typed', expr, annotation.node] as MathJsonExpression[],
              start,
              annotation.end
            );
            typed = true;
            // `name: Type = default` — a typed parameter with a default
            // value. Carried as `["Optional", typed, default]` with the
            // default unchecked; `mapstoParams` checks it. (An untyped
            // `name = default` parses as an ordinary `=` comparison, which
            // `mapstoParams` reads back as a default.) The annotation moved
            // the cursor, so the `:` test above does not hold any more.
            if (
              this.check('OPERATOR') &&
              (this.current.text as string) === '='
            ) {
              this.advance(); // '='
              const value = this.parseExpression(0);
              if (value === null) {
                this.reportUnexpected(this.current);
                this.recoverInBracket(true);
              } else
                element = this.wrap(
                  ['Optional', element, value] as MathJsonExpression[],
                  start,
                  this.outerEnd(value) ?? this.previousEnd()
                );
            }
          } else {
            // Diagnosed; the cursor is still at the malformed type. Resync to
            // the next `,` or the closer so the rest of the list parses; the
            // element survives as the bare symbol.
            this.recoverInBracket(true);
          }
        }
        values.push(element);
        if (!this.match('COMMA')) {
          // A `;` between two elements (`[1; 2; 3]`) is a `,`: the fixit
          // replaces it, and the list goes on.
          if (this.check('SEMICOLON')) {
            const semi = this.current;
            const save = this.pos;
            this.advance();
            if (this.startsElementOnSameLine()) {
              this.diagnostics.push({
                severity: 'error',
                message: ['literal-expected', ','],
                range: [
                  this.baseOffset + semi.start,
                  this.baseOffset + semi.end,
                ],
                fixits: [
                  [
                    this.baseOffset + semi.start,
                    this.baseOffset + semi.end,
                    ',',
                  ],
                ],
              });
              continue;
            }
            this.pos = save;
            break;
          }
          // An element that starts on the same line after a complete one
          // (`[1 2, 3]`, `max(1 2)`) misses the comma between them: the
          // fixit inserts it, and the list goes on.
          if (!this.startsElementOnSameLine()) break;
          const at = this.previousEnd();
          // A comma after a keyword used as an element (`f(const x = 3)`) does
          // not correct the program. The keyword is already reported, except
          // `let`, which is a name when no other name follows it.
          const word = this.tokens[this.pos - 1];
          if (
            word.type === 'SYMBOL' &&
            word.text === 'let' &&
            this.check('SYMBOL')
          )
            this.error(['reserved-word', 'let'], word.start, word.end);
          const last = this.diagnostics.at(-1);
          if (
            last?.message[0] === 'reserved-word' &&
            last.range[1] === this.baseOffset + at
          )
            continue;
          this.diagnostics.push({
            severity: 'error',
            message: ['literal-expected', ','],
            range: [
              this.baseOffset + this.current.start,
              this.baseOffset + this.current.end,
            ],
            fixits: [[this.baseOffset + at, this.baseOffset + at, ',']],
          });
          continue;
        }
        if (this.check(closeType)) break; // trailing comma
      }
    }

    this.brackets.pop();

    let end: number;
    if (this.check(closeType)) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', closeText], open.start, open.end);
      end = this.current.start;
      // A stray closer (`[ … )` with no open `(`) is consumed so it does not
      // cascade; a closer of an enclosing construct is left to it.
      if (this.atStrayCloser()) this.advance();
    }

    return { values, open, end, typed, comprehension };
  }

  /** Report a construct of another language (`other-language-syntax`)
   * from the local `start` to `end`. */
  private reportOtherLanguage(
    key: string,
    start: number,
    end: number,
    fixits?: Fixit[]
  ): void {
    const diagnostic: ParsingDiagnostic = {
      severity: 'error',
      message: ['other-language-syntax', key],
      range: [this.baseOffset + start, this.baseOffset + end],
    };
    if (fixits !== undefined && fixits.length > 0) diagnostic.fixits = fixits;
    this.diagnostics.push(diagnostic);
  }

  /** Skip the tokens to the end of the line, and stop before a `}` so that
   * the block around keeps its closer. */
  private skipToLineEnd(): void {
    while (
      this.current.type !== 'EOF' &&
      !this.current.precededByLinebreak &&
      this.current.type !== 'CLOSE_BRACE'
    )
      this.advance();
  }

  /** Skip the lines that start with white space: the body of a Python
   * `def`. */
  private skipIndentedLines(): void {
    while (this.current.type !== 'EOF') {
      const lineStart =
        this.source.lastIndexOf('\n', this.current.start - 1) + 1;
      if (!/^[ \t]/.test(this.source.slice(lineStart, this.current.start)))
        return;
      this.advance();
      this.skipToLineEnd();
    }
  }

  /** Whether the current token is a `#` that starts a comment of another
   * language. A `#!` is a misplaced shebang, and keeps its diagnostic. */
  private atHashComment(): boolean {
    const t = this.current;
    return t.type === 'ERROR' && t.text === '#' && this.source[t.end] !== '!';
  }

  /** A `#` comment, the comment of Python and of the shell: reported with a
   * fixit to `//`, and skipped to the end of the line. */
  private parseHashComment(): MathJsonExpression {
    const hash = this.advance();
    this.skipToLineEnd();
    this.reportOtherLanguage('#', hash.start, hash.end, [
      [this.baseOffset + hash.start, this.baseOffset + hash.end, '//'],
    ]);
    return this.wrap({ sym: 'Nothing' }, hash.start, this.previousEnd());
  }

  /** After a statement, a construct of another language that ends it: `i++`,
   * `i--` (a fixit to `+= 1`, `-= 1`), or a `#` comment. Reported and
   * consumed; `false` when there is none. */
  private consumeOtherLanguageTail(): boolean {
    const t = this.current;
    if (t.precededByLinebreak) return false;
    if (this.atHashComment()) {
      this.parseHashComment();
      return true;
    }
    if (t.type === 'OPERATOR' && (t.text === '++' || t.text === '--')) {
      this.advance();
      this.reportOtherLanguage(t.text, t.start, t.end, [
        [
          this.baseOffset + t.start,
          this.baseOffset + t.end,
          t.text === '++' ? ' += 1' : ' -= 1',
        ],
      ]);
      return true;
    }
    return false;
  }

  /** Whether the `(` at the current token holds a `;` at its own level
   * before its closer: the head of a C-style `for`. */
  private parenHoldsSemicolon(): boolean {
    let depth = 0;
    for (let k = 0; ; k++) {
      const t = this.peek(k);
      if (t.type === 'EOF') return false;
      if (t.type === 'OPEN_PAREN' || t.type === 'OPEN_BRACKET') depth += 1;
      else if (t.type === 'CLOSE_PAREN' || t.type === 'CLOSE_BRACKET') {
        depth -= 1;
        if (depth === 0) return false;
      } else if (t.type === 'SEMICOLON' && depth === 1) return true;
      else if (t.type === 'OPEN_BRACE' || t.type === 'CLOSE_BRACE')
        return false;
    }
  }

  /** Skip the tokens to the closer of the `(` at the current token, and the
   * closer too. */
  private skipParenthesized(): void {
    let depth = 0;
    while (this.current.type !== 'EOF') {
      const t = this.advance();
      if (t.type === 'OPEN_PAREN' || t.type === 'OPEN_BRACKET') depth += 1;
      else if (t.type === 'CLOSE_PAREN' || t.type === 'CLOSE_BRACKET') {
        depth -= 1;
        if (depth === 0) return;
      }
    }
  }

  /** The current token starts an element, on the line of the token before
   * it: a number, a string, a name that is not a keyword, `(` or `[`. A
   * keyword (`for`, `if`, `in`) continues the construct in another way, a
   * `{` after an unclosed `(` is a block (`if (x > 0 { 1 }`), and a token
   * on another line can start a statement. */
  private startsElementOnSameLine(): boolean {
    return this.startsElement(this.current);
  }

  /** Whether `t` starts an element on the line of the token before it (see
   * {@link startsElementOnSameLine}). */
  private startsElement(t: Token): boolean {
    if (t.precededByLinebreak) return false;
    switch (t.type) {
      case 'NUMBER':
      case 'STRING':
      case 'VERBATIM_SYMBOL':
      case 'OPEN_PAREN':
      case 'OPEN_BRACKET':
        return true;
      case 'SYMBOL':
        return (
          !HARD_RESERVED_WORDS.has(t.text as string) &&
          !CONTEXTUAL_STATEMENT_WORDS.has(t.text as string)
        );
      default:
        return false;
    }
  }

  /** The current token is a closer that no open bracket expects. A construct
   * that misses its own closer consumes such a token, so that it does not
   * cascade (`{ … )`). A closer that an enclosing construct expects is left
   * to that construct: in `{ y = (1 + x }` the `}` closes the block, and the
   * missing `)` is the only error. */
  private atStrayCloser(): boolean {
    const type = this.current.type;
    if (!isCloseToken(type)) return false;
    return !this.brackets.some((open) => closerOf(open.type) === type);
  }

  /** Within a bracketed construct, skip to (but do not consume) the matching
   * closer, tracking nesting. With `stopAtElementBoundary`, a `,` or a `=>`
   * arrow at the outer nesting level also stops the skip: that is the resync
   * unit for ONE malformed element of a comma-separated list (a parameter
   * annotation, a match pattern), leaving the rest of the list to parse. */
  private recoverInBracket(stopAtElementBoundary = false): void {
    let depth = 0;
    // Both `stopAtElementBoundary` callers resync from a malformed TYPE
    // annotation, where `<`/`>` are the generic-application brackets, never
    // comparisons. Track their nesting too: without it, `Pair<integer, string`
    // resyncs at the comma INSIDE the type arguments and the caller mints a
    // bogus element (`string`) out of the type's own argument list. Only a
    // token that is a PURE RUN of `<` or `>` is a bracket (`<=`, `>=`, `=>`,
    // `->` are not); a munched `>>` closes two levels.
    let angle = 0;
    while (this.current.type !== 'EOF') {
      const t = this.current.type;
      if (t === 'OPEN_PAREN' || t === 'OPEN_BRACKET' || t === 'OPEN_BRACE') {
        depth += 1;
      } else if (
        t === 'CLOSE_PAREN' ||
        t === 'CLOSE_BRACKET' ||
        t === 'CLOSE_BRACE'
      ) {
        if (depth === 0) return;
        depth -= 1;
      } else if (
        stopAtElementBoundary &&
        depth === 0 &&
        t === 'OPERATOR' &&
        /^(<+|>+)$/.test(this.current.text)
      ) {
        const text = this.current.text;
        if (text[0] === '<') angle += text.length;
        else angle = Math.max(0, angle - text.length);
      } else if (stopAtElementBoundary && depth === 0 && angle === 0) {
        if (t === 'COMMA') return;
        if (this.atCaseArrow()) return;
      }
      this.advance();
    }
  }

  //
  // ─── Pragmas ──────────────────────────────────────────────────────────────
  //
  // Pragmas evaluate without writing to the console. `#warning` produces its
  // message as a string value; `#error` throws a `FatalParsingError`.
  //

  private parsePragma(): MathJsonExpression {
    const token = this.advance();
    const name = token.text;

    // Symbol pragmas: no argument clause.
    if (
      name === '#line' ||
      name === '#column' ||
      name === '#filename' ||
      name === '#url' ||
      name === '#date' ||
      name === '#time'
    ) {
      let value = this.evalSymbolPragma(name, token.end);
      if (
        this.pragmasAsWritten &&
        (name === '#line' ||
          name === '#column' ||
          name === '#date' ||
          name === '#time')
      ) {
        value = (typeof value === 'number'
          ? { num: value.toString(), pragma: name }
          : {
              ...(value as object),
              pragma: name,
            }) as unknown as MathJsonExpression;
      }
      return this.wrap(value, token.start, token.end);
    }

    // Function pragmas: an argument clause `( … )`.
    const { list, end } = this.parseArgumentClause();
    return this.wrap(
      this.evalFunctionPragma(name, list, token),
      token.start,
      end
    );
  }

  private evalSymbolPragma(
    name: string,
    offset: number
  ): MathJsonExpression | number | string {
    // A text value is a `{ str }` object: a bare JavaScript string in
    // MathJSON is a symbol name.
    const now = new Date();
    if (name === '#date') {
      return {
        str:
          now.getFullYear() +
          '-' +
          ('00' + (1 + now.getMonth())).slice(-2) +
          '-' +
          ('00' + now.getDate()).slice(-2),
      };
    }
    if (name === '#time') {
      return {
        str:
          ('00' + now.getHours().toString()).slice(-2) +
          ':' +
          ('00' + now.getMinutes().toString()).slice(-2) +
          ':' +
          ('00' + now.getSeconds().toString()).slice(-2),
      };
    }
    if (name === '#url') return this.url ? { str: this.url } : 'Nothing';
    if (name === '#filename') {
      if (!this.url) return 'Nothing';
      return { str: this.url.substring(this.url.lastIndexOf('/') + 1) };
    }
    if (name === '#line') {
      const origin = new Origin(this.source, this.url);
      return origin.getLinecol(offset)[0];
    }
    if (name === '#column') {
      const origin = new Origin(this.source, this.url);
      return origin.getLinecol(offset)[1];
    }
    return 'Nothing';
  }

  private evalFunctionPragma(
    name: string,
    args: MathJsonExpression,
    token: Token
  ): MathJsonExpression | string {
    if (name === '#warning') {
      const message = mapArgs<string>(args, (x) => expressionToString(x)).join(
        ' '
      );
      // Return the interpolated message as a string value.
      return { str: message };
    }

    if (name === '#error') {
      const message = mapArgs<string>(args, (x) => expressionToString(x)).join(
        ' '
      );
      throw new FatalParsingError(message);
    }

    if (name === '#env') {
      // Host-state pragma: gated off by default so an embedded notebook cannot
      // leak the host environment into a document at parse time.
      if (!this.allowHostPragmas) {
        this.error(['host-pragma-disabled', name], token.start, token.end);
        return 'Nothing';
      }
      if ('process' in globalThis && process.env) {
        return {
          str: process.env[expressionToString(operand(args, 1))] ?? '',
        };
      }
    }

    if (name === '#navigator') {
      // Host-state pragma: gated off by default (see `#env`).
      if (!this.allowHostPragmas) {
        this.error(['host-pragma-disabled', name], token.start, token.end);
        return 'Nothing';
      }
      // eslint-disable-next-line no-restricted-globals
      if ('navigator' in globalThis) {
        return {
          // eslint-disable-next-line no-restricted-globals
          str: (navigator as unknown as Record<string, string>)[
            expressionToString(operand(args, 1))
          ],
        };
      }
    }

    return 'Nothing';
  }

  /** Parse a function-call argument clause `( expr, expr, … )` into a `List`.
   * Absent a `(`, returns an empty list. */
  private parseArgumentClause(): { list: MathJsonExpression; end: number } {
    const values: MathJsonExpression[] = [];
    let end = this.current.end;

    if (!this.check('OPEN_PAREN')) return { list: ['List'], end };

    const open = this.advance(); // `(`
    this.brackets.push(open);

    if (!this.check('CLOSE_PAREN')) {
      for (;;) {
        const expr = this.parseExpression(0);
        if (expr === null) {
          this.reportUnexpected(this.current);
          this.recoverInBracket();
          break;
        }
        values.push(expr);
        if (!this.match('COMMA')) break;
      }
    }

    this.brackets.pop();

    if (this.check('CLOSE_PAREN')) {
      end = this.current.end;
      this.advance();
    } else {
      this.error(['closing-bracket-expected', ')'], open.start, open.end);
      end = this.current.start;
    }

    return { list: ['List', ...values], end };
  }
}

//
// ─── Number conversion ──────────────────────────────────────────────────────
//
// The token keeps the raw digits (with `_` separators). The parser converts to
// a MathJSON `{num}` string:
//
//   • A plain decimal integer keeps every digit (no `parseFloat`), so a
//     40-digit literal survives with full precision.
//   • Decimal fractions and exponents, and hex/binary literals, are normalized
//     by the numeric-conversion arithmetic (for example, `1.2000 → 1.2`).
//

/** The associative infix operators whose canonical form is one flat call. A
 * pattern with a chain of one of them is one call too (see `combineInfix`). */
const ASSOCIATIVE_PATTERN_OPERATORS: ReadonlySet<string> = new Set([
  'Add',
  'Multiply',
  'And',
  'Or',
]);

/** Whether `expr` is a bare number literal node (`{num}`). */
function isNumberNode(expr: MathJsonExpression): boolean {
  return (
    typeof expr === 'object' &&
    expr !== null &&
    !Array.isArray(expr) &&
    'num' in expr
  );
}

// A numeric type alone says nothing about names in a held formula.
function literalRuleTarget(node: MathJsonExpression): boolean {
  if (isNumberNode(node) || isStringNode(node)) return true;
  const ops = fnOps(node);
  return (
    (ops?.[0] === 'List' || ops?.[0] === 'Range') &&
    ops.slice(1).every(literalRuleTarget)
  );
}

/** The operands array of a function node (`{fn: […]}`), or `null` for any other
 * node. The first element is the operator head. */
function fnOps(expr: MathJsonExpression): MathJsonExpression[] | null {
  if (
    typeof expr === 'object' &&
    expr !== null &&
    !Array.isArray(expr) &&
    'fn' in expr
  )
    return (expr as { fn: MathJsonExpression[] }).fn;
  return null;
}

/** Copies of the name nodes that the declaration `expr` binds, for the
 * `Export` of the prefix form: the name of a `DefineFunction`, of a type or
 * of a protocol, or the name or the names of a destructuring pattern of a
 * `Declare` (`_` excepted). */
function declaredNames(expr: MathJsonExpression): MathJsonExpression[] {
  const ops = fnOps(expr);
  if (ops === null) return [];
  const head = symbolNameOf(ops[0]) ?? ops[0];
  // A type, a sum type and a protocol: the declared name.
  if (
    head === 'DeclareType' ||
    head === 'DeclareSumType' ||
    head === 'DeclareProtocol'
  )
    return symbolNameOf(ops[1]) === null
      ? []
      : [{ ...(ops[1] as object) } as never];
  if (head !== 'Declare' && head !== 'DefineFunction') return [];
  const names: MathJsonExpression[] = [];
  const visit = (target: MathJsonExpression | undefined) => {
    if (target === undefined) return;
    const name = symbolNameOf(target);
    if (name !== null) {
      if (name !== '_') names.push({ ...(target as object) } as never);
      return;
    }
    const inner = fnOps(target);
    if (inner !== null && (symbolNameOf(inner[0]) ?? inner[0]) === 'Tuple')
      inner.slice(1).forEach(visit);
  };
  visit(ops[1]);
  return names;
}

/** A default value written in a parameter list, before it is checked: the
 * index of its parameter, the parsed default expression, and whether the
 * parameter is a `bind` parameter of a `hold` definition. */
type PendingParameterDefault = {
  index: number;
  value: MathJsonExpression;
  bound?: boolean;
};

/**
 * The MathJSON default of a parameter, from the parsed default expression
 * `node`, or the reason it is not a valid default. `names` holds the names
 * the parameter list binds. See `applyParameterDefaults()` for the rules.
 */
function lowerParameterDefault(
  node: MathJsonExpression,
  names: ReadonlySet<string>
): { value: MathJsonExpression } | { reason: string } {
  const name = symbolNameOf(node);
  if (name !== null) {
    // Only the exact names are refused here. The parser does not know the
    // scopes, so it cannot tell whether a lowercase `nothing` or `missing`
    // is the library constant or a user binding of that name (`let missing
    // = 7`, or a backticked name). After name resolution, the engine refuses
    // the library constants as defaults (`expected-a-literal-default` on
    // the parameter), so they are still refused, with the engine's code.
    if (name === 'Nothing' || name === 'Missing')
      return {
        reason: `\`${name}\` is not a default value; write a constant such as \`0\` or \`[]\`, or define a second function without this parameter`,
      };
    if (names.has(name))
      return { reason: 'a default value cannot name a parameter' };
    // A symbol default must be constant: a library constant (`Integers`,
    // `Pi`), a symbol declared constant (a `const`), or a symbol that the
    // parameter type lists (`mode: symbol<Auto> | symbol<Manual> = Auto`).
    // The engine checks it when the function is defined
    // (`isConstantSymbolDefault()`), because the check reads the scopes and
    // the parameter type.
    return { value: node };
  }
  // `NaN` has no sign: `-NaN` and `- NaN` are `NaN`.
  const isNaN = (n: MathJsonExpression): boolean =>
    isNumberNode(n) && /^-?NaN$/.test((n as { num: string }).num);
  if (isNaN(node))
    return {
      value: { num: 'NaN', sourceOffsets: nodeOffsets(node) },
    } as { value: MathJsonExpression };
  if (isNumberNode(node)) return { value: node };
  // The parser reads a minus sign written right before a number (`-2`) as
  // part of the number literal, handled above. A default that still arrives
  // as `Negate` of a number is folded to a signed number here, so that every
  // spelling of a negative number gives the same default. A sign separated
  // from its number by a space (`k = - 2`) does not reach this function: it
  // is a parse error before the default is read.
  const ops = fnOps(node);
  if (ops !== null && ops[0] === 'Negate' && ops.length === 2) {
    if (isNaN(ops[1]))
      return {
        value: { num: 'NaN', sourceOffsets: nodeOffsets(node) },
      } as { value: MathJsonExpression };
    const folded = foldSignedNumber(ops[1], true);
    if (folded !== null)
      return {
        value: {
          ...folded,
          sourceOffsets: nodeOffsets(node),
        } as MathJsonExpression,
      };
  }
  // A plain string literal. An interpolated string is a `String` call.
  if (isStringObject(node)) return { value: node };
  if (ops !== null && ops.length === 1) {
    if (ops[0] === 'List') return { value: node };
    // `{}` is the empty dictionary.
    if (ops[0] === 'Dictionary')
      return {
        value: {
          fn: ['Dictionary'],
          sourceOffsets: nodeOffsets(node),
        } as MathJsonExpression,
      };
  }
  return {
    reason:
      'a default value is a number, a string, a boolean, a symbol, `[]` or `{}`',
  };
}

/** A parameter with its own type annotation removed: the symbol of a
 * `["Typed", sym, type]` parameter, kept inside the `Optional` wrapper of a
 * parameter with a default value. Used where a quantified signature carries
 * the parameter type instead. */
function eraseParameterAnnotation(p: MathJsonExpression): MathJsonExpression {
  const ops = fnOps(p);
  if (ops !== null && ops[0] === 'Optional' && ops[1] !== undefined)
    return {
      ...(p as object),
      fn: ['Optional', eraseParameterAnnotation(ops[1]), ...ops.slice(2)],
    } as MathJsonExpression;
  return operand(p, 1) ?? p;
}

/** The bound name of a lambda parameter node: a bare symbol, or the symbol
 * inside a `["Typed", sym, type]` annotation or an `["Optional", param,
 * default]` wrapper. */
function paramNameOf(p: MathJsonExpression): string | null {
  const direct = symbolNameOf(p) ?? (typeof p === 'string' ? p : null);
  if (direct !== null) return direct;
  const ops = fnOps(p);
  if (ops !== null && ops[0] === 'Optional' && ops[1] !== undefined)
    return paramNameOf(ops[1]);
  if (ops !== null && ops[0] === 'Typed' && ops[1] !== undefined) {
    const inner = ops[1];
    return symbolNameOf(inner) ?? (typeof inner === 'string' ? inner : null);
  }
  return null;
}

/** Offset of a parameter name inside a literal signature's source text (a
 * name token followed by `:`), searching from `from`; `-1` when not found. */
function findParamName(text: string, name: string, from: number): number {
  let i = text.indexOf(name, from);
  while (i >= 0) {
    const before = i === 0 ? '(' : text[i - 1];
    let j = i + name.length;
    while (j < text.length && /\s/.test(text[j])) j += 1;
    if (/[(,\s]/.test(before) && text[j] === ':') return i;
    i = text.indexOf(name, i + 1);
  }
  return -1;
}

/** The name of a bare-symbol node (`{sym}`), or `null` for any other node. Used
 * to decide a call head vs. an `Apply`. */
function symbolNameOf(expr: MathJsonExpression): string | null {
  if (
    typeof expr === 'object' &&
    expr !== null &&
    !Array.isArray(expr) &&
    'sym' in expr
  )
    return (expr as { sym: string }).sym;
  return null;
}

/**
 * The list and the positions of an element target: the symbol node `xs` and
 * `[i]` for `xs[i]`, `m` and `[j, i]` for `m[j, i]` and for the nested
 * `m[j][i]`. Gives `null` when the target is not an `At` chain rooted at a
 * bare symbol.
 */
function elementTargetParts(
  expr: MathJsonExpression
): { list: MathJsonExpression; positions: MathJsonExpression[] } | null {
  const ops = fnOps(expr);
  if (ops === null || ops[0] !== 'At' || ops.length < 3) return null;
  const base = ops[1];
  const inner =
    symbolNameOf(base) !== null
      ? { list: base, positions: [] }
      : elementTargetParts(base);
  if (inner === null) return null;
  return {
    list: inner.list,
    positions: [...inner.positions, ...ops.slice(2)],
  };
}

/**
 * The base and the positions, in order, of an indexed target whose base is
 * any expression: `m[j][i]` and `m[j, i]` give `m` and `[j, i]`, and
 * `p.pixels[i]` gives `Field(p, "pixels")` and `[i]`. `null` when `expr` is
 * not an `At` with a position, or when an `At` of its chain has none
 * (`a[][i]`).
 */
function indexTargetParts(
  expr: MathJsonExpression
): { base: MathJsonExpression; positions: MathJsonExpression[] } | null {
  const ops = fnOps(expr);
  if (ops === null || ops[0] !== 'At' || ops.length < 3) return null;
  // An inner `At` with no position (`a[][i]`) is not a base.
  const inner =
    fnOps(ops[1])?.[0] === 'At'
      ? indexTargetParts(ops[1])
      : { base: ops[1], positions: [] };
  if (inner === null) return null;
  return {
    base: inner.base,
    positions: [...inner.positions, ...ops.slice(2)],
  };
}

/** Whether a node is a string literal (`{str: …}`). */
function isStringNode(expr: MathJsonExpression): boolean {
  return (
    typeof expr === 'object' &&
    expr !== null &&
    !Array.isArray(expr) &&
    'str' in expr
  );
}

/** Whether a token ends a math-style definition head: `f(x) = body` and
 * `f(x) := body` define `f` identically. */
function isDefinitionEquals(t: Token): boolean {
  return t.type === 'OPERATOR' && (t.text === '=' || t.text === ':=');
}

/**
 * Whether a node can be the left side of an assignment: a bare symbol, or a
 * `Field`/`At` chain rooted at one (`p.x`, `xs[1]`, `m.a[2].b`).
 *
 * This is the test that makes a bare `=` positional — with a binding target on
 * the left of a statement it assigns, otherwise it compares. `Field`/`At` are
 * included deliberately, and for two different reasons now: a `Field` chain
 * rooted at an OBJECT is a real property store (`p.name = v`,
 * `xs[1].name = v`), and everything else — a record, a tuple, an `At` target —
 * reports `immutable-value-assignment` at evaluation. Reading either as a
 * comparison instead would trade a store, or a real diagnostic, for a silent
 * `False`.
 */
function isBindingTarget(expr: MathJsonExpression): boolean {
  return bindingTargetRoot(expr) !== null;
}

/**
 * Whether a node is shaped exactly like a destructuring pattern: a `Tuple` of
 * at least two elements, each a bare symbol (`_` included), a cell or a field
 * (`a[i]`, `p.x`) or a nested such `Tuple`. This is the target that a
 * destructuring assignment accepts, recognized here on an ORDINARY
 * parenthesized tuple expression — the pattern is not a binding target, so a
 * bare `=` against one resolves to a comparison and the intended write
 * silently vanishes.
 *
 * Deliberately narrow: a computed component (`(x + 1, y) = …`) is a plausible
 * tuple equation, not a mistyped destructuring, and stays silent.
 */
function isDestructuringPatternShape(expr: MathJsonExpression): boolean {
  const ops = fnOps(expr);
  if (ops === null || ops[0] !== 'Tuple' || ops.length < 3) return false;
  return ops
    .slice(1)
    .every((el) => isBindingTarget(el) || isDestructuringPatternShape(el));
}

/** The bare symbol a binding target is rooted at (`p` for `p.a[2].b`), or
 * `null` when the node is not a binding target at all. The literal-word checks
 * use the root's source span, since the whole path's span (`true.x`) is never
 * a literal word. */
function bindingTargetRoot(
  expr: MathJsonExpression
): MathJsonExpression | null {
  if (symbolNameOf(expr) !== null) return expr;
  const ops = fnOps(expr);
  if (ops === null || ops.length < 2) return null;
  // A QUALIFIED protocol property (`p.(P.name)`, protocols design P6) carries
  // its receiver third. It is a binding-target SHAPE, so a bare `=` against one
  // reads as the assignment it looks like — a property STORE through the named
  // protocol's `set` accessor — rather than silently becoming a comparison
  // whose result is discarded.
  if (ops[0] === 'ProtocolProperty')
    return ops.length >= 4 ? bindingTargetRoot(ops[3]) : null;
  if (ops[0] !== 'Field' && ops[0] !== 'At') return null;
  return bindingTargetRoot(ops[1]);
}

/** Whether a pattern leaf is a literal that matches structurally (a number, a
 * string, or a boolean-literal symbol `True`/`False`). Used by pin lowering to
 * decide between a bare literal and a `["Pin", …]` node. */
function isLiteralNode(expr: MathJsonExpression): boolean {
  if (isNumberNode(expr)) return true;
  if (typeof expr === 'object' && expr !== null && 'str' in expr) return true;
  if (typeof expr === 'string' && /^'[\s\S]*'$/.test(expr)) return true;
  const s = symbolNameOf(expr) ?? (typeof expr === 'string' ? expr : null);
  return s === 'True' || s === 'False';
}

/** Whether a lowered parameter node is a **literal parameter** — the
 * `["Typed", "literalParam_<n>", {str: "<value>"}]` form `parseLiteralParam`
 * builds for `function f(0) { … }`. Literal parameters are multi-clause
 * territory, so a type-parameter clause alongside one is rejected (G2). */
/**
 * The text of the doc comments attached to `tok` (the trivia the lexer
 * recorded immediately before it — `///` lines and `/** … *\/` blocks), with
 * the comment markers and the common leading ` * ` of a block's inner lines
 * stripped, paragraphs joined by newlines. `undefined` when there is none.
 * The result is markdown, surfaced as the definition's `description`.
 */
function docCommentText(tok: Token | undefined): string | undefined {
  const comments = tok?.docComments;
  if (comments === undefined || comments.length === 0) return undefined;
  const lines: string[] = [];
  for (const c of comments) {
    const text = c.text;
    if (text.startsWith('///')) {
      lines.push(text.slice(3).replace(/^ /, '').trimEnd());
    } else {
      // `/** … */`
      const inner = text.replace(/^\/\*\*/, '').replace(/\*\/$/, '');
      for (const raw of inner.split(/\r?\n/)) {
        // Strip the conventional ` * ` gutter of an inner line, and the
        // single space after `/**` on the first.
        const line = raw.replace(/^\s*(\*(?!\/) ?| )?/, '').trimEnd();
        lines.push(line);
      }
    }
  }
  // Trim leading/trailing blank lines.
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.length === 0 ? undefined : lines.join('\n');
}

function isLiteralParamNode(p: MathJsonExpression): boolean {
  if (operator(p) !== 'Typed') return false;
  const name = symbol(operand(p, 1));
  return name !== null && isLiteralParamName(name);
}

/** The operator head of a function node (`{fn: [head, …]}`), or `null`. */
function operatorOf(expr: MathJsonExpression): string | null {
  const ops = fnOps(expr);
  if (ops === null) return null;
  return typeof ops[0] === 'string' ? ops[0] : (symbolNameOf(ops[0]) ?? null);
}

/**
 * The machine value of a **range-pattern bound**: a numeric literal node, with
 * `Infinity`/`-Infinity` allowed and `NaN` rejected. Returns `undefined` for
 * anything that is not a usable literal bound (a binding, a computed
 * expression, a pin, a string, `NaN`), which is what the `range-pattern-bounds`
 * diagnostic keys on. The Epsil lexer normalizes every numeric literal to a
 * plain decimal/exponent spelling, so `Number()` round-trips them all.
 */
function rangeBoundValue(expr: MathJsonExpression): number | undefined {
  if (!isNumberNode(expr)) return undefined;
  const raw = (expr as { num: string | number }).num;
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
  return Number.isNaN(value) ? undefined : value;
}

/** Whether a pattern is irrefutable on its own: a lone binding (`_name`) or the
 * anonymous wildcard (`_`). A non-final irrefutable case (with no guard) makes
 * later cases dead. Rests and typed bindings are handled via guards, so only a
 * bare single-symbol wildcard/binding qualifies. */
function isIrrefutablePattern(pattern: MathJsonExpression): boolean {
  const s = symbolNameOf(pattern);
  if (s === null) return false;
  if (s === '_') return true; // anonymous wildcard
  if (s.startsWith('___')) return false; // a rest is only meaningful in a list
  return s.startsWith('_'); // a binding `_name`
}

/** The written binding name of an irrefutable pattern (`_Pi` → `Pi`, `_` →
 * `_`), for the irrefutable-case fix-it message. */
function bindingName(pattern: MathJsonExpression): string {
  const s = symbolNameOf(pattern);
  if (s === null) return '';
  if (s === '_') return '_';
  return s.replace(/^_+/, '');
}

/** Whether a pattern contains a *named* wildcard binding (`_name` / `___name`),
 * anywhere but inside a `Pin` (whose operand is an ordinary value expression).
 * Anonymous wildcards (`_` / `___`) do not bind. Used to reject bindings inside
 * or-alternatives. */
function patternHasBinding(pattern: MathJsonExpression): boolean {
  const s = symbolNameOf(pattern);
  if (s !== null) {
    const m = s.match(/^_+/);
    return m !== null && s.length > m[0].length;
  }
  const ops = fnOps(pattern);
  if (ops === null) return false;
  if (ops[0] === 'Pin') return false; // the pinned expr is an ordinary value
  return ops.slice(1).some(patternHasBinding);
}

/** Un-patternize a dictionary key node: a bare-binding key `_foo` reverts to
 * the written symbol `foo` (dictionary keys are literal, not bindings). */
function unpatternizeKey(key: MathJsonExpression): MathJsonExpression {
  const s = symbolNameOf(key);
  if (s !== null && s.startsWith('_') && s !== '_') {
    const name = s.replace(/^_+/, '');
    const offsets = nodeOffsets(key);
    return offsets ? { sym: name, sourceOffsets: offsets } : { sym: name };
  }
  return key;
}

/** Maximal munch joins `:` to a prefix operator in `a:-1`. Assignment and
 * qualified names keep their own tokens. */
function isValueColon(token: Token): boolean {
  return (
    token.type === 'OPERATOR' &&
    token.text.startsWith(':') &&
    !token.text.startsWith(':=') &&
    !token.text.startsWith('::')
  );
}

/** A dictionary key: an unquoted symbol key (`one`) becomes a string
 * (`{str:'one'}`); a string key is kept; anything else is passed through. */
function keyToString(key: MathJsonExpression | null): MathJsonExpression {
  if (key === null) return { str: '' };
  const sym = symbolNameOf(key);
  if (sym !== null) {
    const offsets = nodeOffsets(key);
    return offsets ? { str: sym, sourceOffsets: offsets } : { str: sym };
  }
  return key;
}

/** The words that head a statement and are never an expression. */
const STATEMENT_ONLY_HEADS = new Set(['let', 'const', 'while', 'for']);

/** The words that head a statement and never start a dictionary or set
 * element: a brace that starts with one is a block written without `do`. */
const BLOCK_ONLY_HEADS = new Set([
  'let',
  'const',
  'function',
  'if',
  'while',
  'for',
  'match',
  'break',
  'continue',
]);

/** The closer of an opening bracket token, or `undefined` for another token. */
function closerOf(type: TokenType): TokenType | undefined {
  if (type === 'OPEN_PAREN') return 'CLOSE_PAREN';
  if (type === 'OPEN_BRACKET') return 'CLOSE_BRACKET';
  if (type === 'OPEN_BRACE') return 'CLOSE_BRACE';
  return undefined;
}

/** Whether a token type closes a bracketed construct. */
function isCloseToken(type: TokenType): boolean {
  return (
    type === 'CLOSE_PAREN' || type === 'CLOSE_BRACKET' || type === 'CLOSE_BRACE'
  );
}

/** The absolute `sourceOffsets` of a node, if it carries them. */
function nodeOffsets(expr: MathJsonExpression): [number, number] | undefined {
  if (typeof expr === 'object' && expr !== null && 'sourceOffsets' in expr)
    return (expr as { sourceOffsets?: [number, number] }).sourceOffsets;
  return undefined;
}

/** If `expr` is a bare number literal (`{num}`), return it with `negative`/
 * positive sign folded in; otherwise `null` (the caller wraps in `Negate`).
 * The value of a pragma keeps its key `pragma`. */
function foldSignedNumber(
  expr: MathJsonExpression,
  negative: boolean
): { num: string } | null {
  if (typeof expr !== 'object' || expr === null || Array.isArray(expr))
    return null;
  if (!('num' in expr)) return null;
  const num = applySign((expr as { num: string }).num, negative);
  // The parser option `pragmasAsWritten`.
  if ('pragma' in expr)
    return { num, pragma: (expr as { pragma?: unknown }).pragma } as {
      num: string;
    };
  return { num };
}

/** Apply a leading sign to a MathJSON `num` payload string. Preserves full
 * precision (no `parseFloat`) and collapses `-0` to `0`. */
function applySign(s: string, negative: boolean): string {
  if (!negative) return s.startsWith('+') ? s.slice(1) : s;
  if (s.startsWith('-')) return s.slice(1);
  const body = s.startsWith('+') ? s.slice(1) : s;
  if (/^0+(\.0*)?$/.test(body)) return body; // -0 → 0
  return '-' + body;
}

function numberPayload(text: string, negative: boolean): string {
  const t = text.replace(/_/g, '');

  // A hexadecimal or binary INTEGER (no fraction, no exponent) is converted
  // exactly: a machine float holds only 53 bits, so `0xFFFFFFFFFFFFFFFF`
  // through `hexValue` would come out as 18446744073709552000.
  if (/^0[bB][01]+$/.test(t) || /^0[xX][0-9a-fA-F]+$/.test(t)) {
    const v = BigInt(t);
    if (negative) return v === 0n ? '0' : '-' + v.toString();
    return v.toString();
  }
  // A binary or hexadecimal literal with a fraction part (`0x1.8p1`) is a
  // float, as a decimal one is.
  if (/^0[bB]/.test(t)) {
    let v = binaryValue(t);
    if (negative) v = -v;
    return hasFractionDigits(t, true)
      ? asFloatText(v.toString())
      : v.toString();
  }
  if (/^0[xX]/.test(t)) {
    let v = hexValue(t);
    if (negative) v = -v;
    return hasFractionDigits(t, true)
      ? asFloatText(v.toString())
      : v.toString();
  }

  // Decimal.
  if (/^[0-9]+$/.test(t)) {
    // A plain integer: preserve every digit.
    if (negative) return /^0+$/.test(t) ? '0' : '-' + t;
    return t;
  }

  // A decimal a machine float holds exactly — at most 15 significant digits
  // and a finite magnitude — takes the float's shortest spelling, which is
  // the normalized form (`1.2000` → `1.2`, `1.5e3` → `1500`). Any other
  // decimal keeps its own digits: `12345678901234567890.5` would otherwise
  // round to `12345678901234570000`, and `1e400` to `Infinity`. The `{num}`
  // payload is an exact decimal string, so every digit written survives.
  //
  // The float is `Number()` of the exact decimal text, which rounds the
  // decimal correctly. `decimalValue` sums the fraction digits one by one
  // (`0.1·7 + 0.01·5`), rounding at each step, and gave `0.75` as
  // `0.7500000000000001` and `0.3` as `0.30000000000000004`. It is kept for
  // the spellings `exactDecimalText` does not cover (a binary exponent).
  //
  // A literal with a fraction part is a float on every route (the 0.139.0
  // exactness rule: the LaTeX `1.0` is the float `1`). The normalized text
  // must therefore keep a decimal point when the literal had one: `1.0`
  // normalized to `1`, and `1.5e3` to `1500`, which box as EXACT integers.
  const hasFraction = hasFractionDigits(t, false);
  const exact = exactDecimalText(t);
  if (exact !== null) {
    const v = Number(exact.text);
    // The literal's own digits are kept when a double cannot hold them: more
    // than 15 significant digits, an overflow (`1e400`), an underflow to 0 of
    // a nonzero literal (`1e-400` gave the exact `0`), and a subnormal
    // (`5e-324`, which a double holds with too few digits).
    const underflow =
      (v === 0 && exact.digits > 0) ||
      (v !== 0 && Math.abs(v) < Number.MIN_VALUE * 2 ** 52);
    const normalized =
      !Number.isFinite(v) || exact.digits > 15 || underflow
        ? exact.text
        : Math.abs(v).toString();
    return (
      (negative ? '-' : '') +
      (hasFraction ? asFloatText(normalized) : normalized.replace('e+', 'e'))
    );
  }
  let v = decimalValue(t);
  if (negative) v = -v;
  const normalized = v.toString();
  return hasFraction ? asFloatText(normalized) : normalized.replace('e+', 'e');
}

/**
 * Whether a numeric literal (digit separators removed) has a fraction part:
 * a decimal point followed by at least one digit. A trailing point with no
 * digit (`2.`) is not a fraction part: `2.` is the exact `2`, as `1500.` is
 * in LaTeX (and `2.k` reads `2` then `.k`). Fullwidth points and digits
 * count, and `hex` admits the hexadecimal digits.
 */
function hasFractionDigits(t: string, hex: boolean): boolean {
  return hex
    ? /[.．][0-9a-fA-F０-９Ａ-Ｆａ-ｆ]/.test(t)
    : /[.．][0-9０-９]/.test(t);
}

/**
 * The normalized text of a literal written with a fraction part, marked as a
 * float: a decimal point in the mantissa (`1` → `1.0`, `1e21` → `1.0e21`,
 * `1e400` → `1.0e400`), and no `+` in the exponent (`1.5e+30` → `1.5e30`,
 * the spelling `exactDecimalText` uses). A number whose text has neither a
 * point nor an exponent boxes as an exact integer.
 */
function asFloatText(text: string): string {
  const [mantissa, exponent] = text.replace('e+', 'e').split(/e/i);
  const floatMantissa = /[.]/.test(mantissa) ? mantissa : `${mantissa}.0`;
  return exponent === undefined
    ? floatMantissa
    : `${floatMantissa}e${exponent}`;
}

/**
 * The exact decimal a literal spells, as a normalized `{num}` payload —
 * `0001.2000e+5` → `1.2e5` — with its count of significant digits. `null` for
 * a spelling this normalization does not cover: a binary (`p`) exponent on a
 * decimal literal, which stays on the float path.
 */
function exactDecimalText(t: string): { text: string; digits: number } | null {
  // Fullwidth digits are valid in a literal; map them to ASCII.
  const ascii = [...t]
    .map((ch) => {
      const d = DIGITS.get(ch.codePointAt(0)!);
      return d === undefined ? ch : String(d);
    })
    .join('');
  const m = /^([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?$/.exec(ascii);
  if (m === null) return null;
  const int = (m[1] ?? '').replace(/^0+(?=[0-9])/, '') || '0';
  const frac = (m[2] ?? '').replace(/0+$/, '');
  const significant = (int === '0' ? '' : int) + frac;
  const digits = significant.replace(/^0+/, '').length;
  let text = frac === '' ? int : `${int}.${frac}`;
  if (m[3] !== undefined) {
    const exponent = Number.parseInt(m[3], 10);
    if (exponent !== 0) text += `e${exponent}`;
  }
  return { text, digits };
}

function decimalValue(t: string): number {
  let i = 0;
  let value = 0;
  while (i < t.length) {
    const d = DIGITS.get(t.codePointAt(i)!);
    if (d === undefined) break;
    value = value * 10 + d;
    i += 1;
  }
  if (t.codePointAt(i) === 0x2e) {
    i += 1;
    let frac = 0.1;
    let fracPart = 0;
    while (i < t.length) {
      const d = DIGITS.get(t.codePointAt(i)!);
      if (d === undefined) break;
      fracPart += frac * d;
      frac = frac / 10;
      i += 1;
    }
    value += fracPart;
  }
  return applyExponent(value, t, i);
}

function binaryValue(t: string): number {
  let i = 2; // skip `0b`
  let value = 0;
  while (i < t.length) {
    const c = HEX_DIGITS.get(t.codePointAt(i)!);
    if (c === 0) value = value << 1;
    else if (c === 1) value = (value << 1) + 1;
    else break;
    i += 1;
  }
  if (t.codePointAt(i) === 0x2e) {
    i += 1;
    let frac = 0.5;
    let fracPart = 0;
    while (i < t.length) {
      const c = HEX_DIGITS.get(t.codePointAt(i)!);
      if (c === 0) frac = frac / 2;
      else if (c === 1) {
        fracPart += frac;
        frac = frac / 2;
      } else break;
      i += 1;
    }
    value += fracPart;
  }
  return applyExponent(value, t, i);
}

function hexValue(t: string): number {
  let i = 2; // skip `0x`
  let value = 0;
  while (i < t.length) {
    const c = HEX_DIGITS.get(t.codePointAt(i)!);
    if (c === undefined) break;
    value = value * 16 + c;
    i += 1;
  }
  if (t.codePointAt(i) === 0x2e) {
    i += 1;
    let frac = 0.0625; // 1/16
    let fracPart = 0;
    while (i < t.length) {
      const c = HEX_DIGITS.get(t.codePointAt(i)!);
      if (c === undefined) break;
      fracPart += frac * c;
      frac = frac / 16;
      i += 1;
    }
    value += fracPart;
  }
  return applyExponent(value, t, i);
}

/** Apply an optional exponent at position `i`. Decimal/binary allow `e`/`p`;
 * hex allows only `p` (its `e`/`E` are already consumed as digits). */
function applyExponent(value: number, t: string, i: number): number {
  const e = scanExponent(t, i, false);
  if (e !== null)
    return Number.parseFloat(value.toString() + 'e' + e.toString());
  const p = scanExponent(t, i, true);
  if (p !== null) return value * Math.pow(2, p);
  return value;
}

function scanExponent(t: string, i: number, isP: boolean): number | null {
  const c = t.codePointAt(i);
  if (c === undefined) return null;
  if (isP) {
    if (c !== 0x70 && c !== 0x50) return null; // p / P
  } else {
    if (c !== 0x65 && c !== 0x45) return null; // e / E
  }
  i += 1;

  let sign = 1;
  if (t.codePointAt(i) === 0x2d) {
    sign = -1;
    i += 1;
  } else if (t.codePointAt(i) === 0x2b) {
    i += 1;
  }

  let value = 0;
  let any = false;
  while (i < t.length) {
    const d = DIGITS.get(t.codePointAt(i)!);
    if (d === undefined) break;
    value = value * 10 + d;
    any = true;
    i += 1;
  }
  if (!any) return null;
  return sign * value;
}

//
// ─── Helpers ────────────────────────────────────────────────────────────────
//

/** The operands of a function node (operator first), or `undefined` when
 * the node is not a function node. */
function nodeArgs(node: MathJsonExpression): MathJsonExpression[] | undefined {
  if (Array.isArray(node)) return node as MathJsonExpression[];
  if (typeof node === 'object' && node !== null && 'fn' in node)
    return node.fn as MathJsonExpression[];
  return undefined;
}

/** Add to `out` every name a lambda parameter node binds: a bare symbol, the
 * symbol inside a `Typed` annotation or a rest parameter's `Spread`, and
 * each leaf of a destructuring `Tuple` pattern. */
function collectParamNames(p: MathJsonExpression, out: Set<string>): void {
  const s = symbol(p);
  if (s !== null) {
    out.add(s);
    return;
  }
  const args = nodeArgs(p);
  if (args === undefined) return;
  const head = symbol(args[0]);
  // The default value of an `Optional` parameter (operand 2) binds nothing.
  if (head === 'Typed' || head === 'Spread' || head === 'Optional') {
    if (args[1] !== undefined) collectParamNames(args[1], out);
  } else if (head === 'Tuple') {
    for (let i = 1; i < args.length; i++) collectParamNames(args[i], out);
  }
}

function restoreBoundSlots(node: MathJsonExpression): void {
  const args = nodeArgs(node);
  if (!args) return;
  for (let i = 1; i < args.length; i++) {
    if (args[0] === 'At' && i > 1) args[i] = selectorBody(args[i]) ?? args[i];
    restoreBoundSlots(args[i]);
  }
}

/** Whether a node mentions a FREE shorthand-lambda placeholder — the bare
 * `_` or a positional `_1`…`_9` — as an operand or as the operator of a
 * call (`_(4)`). `accept` filters the operands. With `accept`, the operator of
 * a call is not read, because it is a name and not a node.
 * A nested `Function` literal is read as `freeAnonymousSlots` in
 * `boxed-expression/function-literal.ts` reads it:
 * - a literal with no parameter list takes every placeholder in its body as
 *   its own parameter, so the walk does not enter it, and
 *   `1 + (ys |> _ * 2)` as a pipe stage is not an implicit lambda;
 * - a literal with a parameter list binds only the names it declares, so
 *   the walk enters its body and ignores those names. The `_` in
 *   `10 + ((y => y * _)(3))` is free there and is the pipe topic.
 * A loop binds the symbol index of each `Element` clause in the condition
 * of the clause, the later clauses and the body, and a destructuring index
 * is not read: `[0 for _ in 1..2]` mentions no placeholder. */
export function mentionsWildcard(
  node: MathJsonExpression,
  bound?: ReadonlySet<string>,
  accept?: (slot: MathJsonExpression) => boolean
): boolean {
  const isFreeSlot = (s: string) =>
    (s === '_' ||
      (s.length === 2 && s[0] === '_' && s[1] >= '1' && s[1] <= '9')) &&
    !bound?.has(s);
  const s = symbol(node);
  if (s !== null)
    return isFreeSlot(s) && (accept === undefined || accept(node));
  const args = nodeArgs(node);
  if (args === undefined) return false;
  if (symbol(args[0]) === 'Function') {
    if (args.length < 3) return false;
    const names = new Set(bound);
    for (let i = 2; i < args.length; i++) collectParamNames(args[i], names);
    return mentionsWildcard(args[1], names, accept);
  }
  const head = symbol(args[0]);
  if (accept === undefined && head !== null && isFreeSlot(head)) return true;
  // A pipe stage inside a selector owns its call placeholders.
  if (head === 'Pipe' && accept)
    return mentionsWildcard(args[1], bound, accept);
  if (
    head === 'Loop' ||
    head === 'Comprehension' ||
    head === 'ParallelLoop' ||
    head === 'ParallelComprehension'
  ) {
    let names = bound;
    for (let i = 2; i < args.length; i++) {
      const clause = nodeArgs(args[i]);
      if (clause === undefined || symbol(clause[0]) !== 'Element') {
        if (mentionsWildcard(args[i], names, accept)) return true;
        continue;
      }
      if (clause[2] !== undefined && mentionsWildcard(clause[2], names, accept))
        return true;
      const index = clause[1];
      const s = index === undefined ? null : symbol(index);
      if (s !== null) names = new Set([...(names ?? []), s]);
      else if (
        index !== undefined &&
        operator(index) !== 'Tuple' &&
        mentionsWildcard(index, names, accept)
      )
        return true;
      for (let j = 3; j < clause.length; j++)
        if (mentionsWildcard(clause[j], names, accept)) return true;
    }
    return args[1] !== undefined && mentionsWildcard(args[1], names, accept);
  }
  for (let i = 1; i < args.length; i++)
    if (mentionsWildcard(args[i], bound, accept)) return true;
  return false;
}

/** The `Function` node of a literal written with a parameter list,
 * `params` being the lowered parameters. A literal with an empty parameter
 * list (`function f() { … }`, `() => …`, `f() := …`) whose body mentions a
 * free placeholder gets the signature string `"() -> unknown"` as its
 * parameter operand. Without a parameter operand, the engine reads the free
 * placeholders of the body as the parameters, as in the shorthand
 * `["Function", ["Add", "_", 1]]`: the `_` of the callback in
 * `function f() { map(_ + 1, [1, 2]) }` made `f` a function of one
 * argument, and `f()` gave a function, not `[2, 3]`. The signature string
 * states that the literal has no parameter, and an `unknown` result adds no
 * ascription. */
function functionLiteralNode(
  body: MathJsonExpression,
  params: MathJsonExpression[]
): MathJsonExpression[] {
  if (params.length === 0 && mentionsWildcard(body))
    return ['Function', body, { str: NO_PARAMETER_SIGNATURE }];
  return ['Function', body, ...params];
}

/** Render an argument expression as plain text for pragma messages. */
function expressionToString(
  expr: MathJsonExpression | undefined | null
): string {
  if (expr === undefined || expr === null) return '';
  const s = stringValue(expr);
  if (s !== null) return s;
  if (typeof expr === 'number') return expr.toString();
  if (typeof expr === 'object' && 'num' in expr) return expr.num as string;
  return expr.toString();
}
